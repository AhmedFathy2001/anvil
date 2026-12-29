import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { users } from '@/db/schema';
import { discordRest, sharedBotToken } from '@/lib/discord-roles';
import { discordDisplayName, storeDiscordIdentity, type DiscordIdentity } from '@/lib/discordNameSync';
import { log } from '@/lib/logger';

// Names and avatars are stored as Discord had them at a person's last login. Someone who renames
// themselves or changes their picture there and doesn't sign in again would keep the old name here,
// and an avatar link that 404s. Once a day a batch of logins (oldest check first) is asked of
// Discord through the bot (GET /users/:id, any user the bot can see by id) and stored.

/** How many logins one run checks, and how often each comes round again. */
const BATCH = 1000;
const RECHECK_MS = 20 * 60 * 60 * 1000;
/** Slow on purpose: the bot's live features share this token's rate limit. */
const GAP_MS = 1000;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 'unknown' = no usable answer for this one, keep what we have. 'stop' = end the run. */
async function currentIdentity(discordId: string, token: string): Promise<DiscordIdentity | 'unknown' | 'stop'> {
  try {
    const res = await discordRest(token, `/users/${encodeURIComponent(discordId)}`, { signal: AbortSignal.timeout(30_000) });
    // Still limited after discordRest waited it out, or a dead token: more calls only make it worse.
    if (res.status === 429 || res.status === 401) return 'stop';
    if (!res.ok) return 'unknown';
    const data = (await res.json()) as { username?: string; global_name?: string | null; avatar?: string | null };
    // A deleted Discord account answers as deleted_user_<hex>: the name we knew them by is better.
    if (!data.username || /^deleted_user_/i.test(data.username)) return 'unknown';
    return { username: data.username, globalName: data.global_name ?? null, avatar: data.avatar ?? null };
  } catch {
    return 'unknown';
  }
}

export async function refreshDiscordIdentities(
  opts: { now?: number; token?: string | null; gapMs?: number } = {},
): Promise<{ checked: number; renamed: number }> {
  const { now = Date.now(), token = sharedBotToken(), gapMs = GAP_MS } = opts;
  const out = { checked: 0, renamed: 0 };
  if (!token) return out;
  const due = new Date(now - RECHECK_MS).toISOString();
  // clan-scope: global -- a person's own Discord identity, not any clan's data.
  const rows = await db
    .select({ id: users.id, discordId: users.discordId })
    .from(users)
    .where(and(isNotNull(users.discordId), or(isNull(users.discordAvatarCheckedAt), lt(users.discordAvatarCheckedAt, due))))
    .orderBy(sql`${users.discordAvatarCheckedAt} asc nulls first`)
    .limit(BATCH);
  for (const r of rows) {
    if (!r.discordId) continue;
    const identity = await currentIdentity(r.discordId, token);
    if (identity === 'stop') {
      log.warn('discord-identities.stopped', out);
      return out;
    }
    out.checked++;
    if (identity !== 'unknown' && (await storeDiscordIdentity(r.id, identity)).renamed) out.renamed++;
    await db.update(users).set({ discordAvatarCheckedAt: new Date().toISOString() }).where(eq(users.id, r.id));
    await delay(gapMs);
  }
  log.info('discord-identities.refreshed', out);
  return out;
}

/** Ask Discord about one login now, for staff looking at the person. Null = no usable answer. */
export async function refreshOneDiscordIdentity(userId: number, token: string | null = sharedBotToken()): Promise<{ name: string; renamed: boolean } | null> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { discordId: true } });
  if (!token || !user?.discordId) return null;
  const identity = await currentIdentity(user.discordId, token);
  if (typeof identity === 'string') return null;
  const { renamed } = await storeDiscordIdentity(userId, identity);
  await db.update(users).set({ discordAvatarCheckedAt: new Date().toISOString() }).where(eq(users.id, userId));
  return { name: discordDisplayName(identity), renamed };
}
