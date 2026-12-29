// Webhooks Discord says are gone: deleted in the server, or their token was reset.
//
// Nothing posts through one again, and nobody was told. A clan's drops just stopped, and the plugin
// kept resending each one for a day because the refusal looked temporary. So the first refusal is
// remembered (one row in `rate_limits`, through claimWindow), and the clan's dashboard says which
// channel needs a new webhook.
//
// Keyed by webhookIdentity (id + a hash of the token): a replaced webhook is a different identity, so
// the card clears itself, and someone pasting another clan's id with a made-up token flags nobody else.

import { and, eq, gt, isNotNull, like } from 'drizzle-orm';

import { db } from '@/db';
import { rateLimits, settings } from '@/db/schema';
import { claimWindow } from '@/lib/crossProcess';
import { webhookUsesIn } from '@/lib/sharedWebhookRules';
import { ALL_SETTING_FIELDS } from '@/lib/webhookFields';
import { webhookIdentity } from '@/lib/webhookPool';

const SCOPE = 'dead-webhook';
/** A deleted webhook never comes back; this only bounds how long one nobody posts to is remembered. */
const REMEMBER_MS = 30 * 24 * 60 * 60_000;

/** Discord's own codes for it: Unknown Webhook, Invalid Webhook Token. Any other 401/404 proves nothing. */
export async function saysWebhookGone(res: Response): Promise<boolean> {
  if (res.status !== 404 && res.status !== 401) return false;
  const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
  return body?.code === 10015 || body?.code === 50027;
}

/**
 * Will sending the same post again get the same answer? A deleted webhook, a refused token or a body
 * Discord won't take: yes. A rate limit, a timeout or Discord being down: no, it is worth a retry.
 */
export function refusedForGood(status: number): boolean {
  return status === 400 || status === 401 || status === 404 || status === 413;
}

export async function noteDeadWebhook(url: string): Promise<void> {
  await claimWindow(SCOPE, webhookIdentity(url), REMEMBER_MS);
}

/** The channels of this clan's Discord settings that still point at a deleted webhook, as the settings page names them. */
export async function clanDeadWebhookChannels(clanId: number): Promise<string[]> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(and(eq(settings.clanId, clanId), isNotNull(settings.value), like(settings.value, '%/webhooks/%')));
  const uses = rows.flatMap((r) => webhookUsesIn(r.value, clanId, r.key));
  if (uses.length === 0) return [];
  const prefix = `claim:${SCOPE}:`;
  const dead = new Set(
    (
      await db
        .select({ key: rateLimits.key })
        .from(rateLimits)
        .where(and(like(rateLimits.key, `${prefix}%`), gt(rateLimits.expiresAt, new Date().toISOString())))
    ).map((r) => r.key.slice(prefix.length)),
  );
  const label = new Map<string, string>(ALL_SETTING_FIELDS.map((f) => [f.key, f.label]));
  // Only channels the settings page has a field for: anything else is not the admin's to replace.
  return [...new Set(uses.filter((u) => dead.has(u.identity) && label.has(u.where)).map((u) => label.get(u.where)!))];
}
