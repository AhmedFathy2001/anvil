// /stats about ANYONE: the half of the command that needs no clan.
//
// A character's stats are already public at /p/<rsn>, so /stats works on any name and anywhere: a DM
// with the bot, a DM between friends, a server Anvil was never added to. Three things live here:
//
//   - who a name IS when no clan's roster holds it. lib/apexProfiles apexCharacter is the one rule for
//     what a stranger may see, and it is used as it stands, so the command can never show a
//     character the site would not.
//   - who the ASKER is with no clan to look them up in (their own characters, primary first).
//   - the answer for a name Anvil doesn't track: levels and boss kills from the official hiscores
//     (lib/publicHiscoresCard: cached, and on one global budget).
//
// PRIVACY: a hidden character (a banned owner, a deleted account, a roster name nobody has claimed)
// takes the untracked path with the same words as a name Anvil has never seen. Nothing here may say
// which of the two it was.

import { and, asc, desc, eq, isNotNull, like, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, users } from '@/db/schema';
import { apexCharacter } from '@/lib/apexProfiles';
import { isPlausibleRsn, normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { ownerNotBanned } from '@/lib/bannedPeople';
import type { ClanContext } from '@/lib/discordContext';
import { EMBED_COLOR, LIMIT, clamp, statField, type DiscordEmbed } from '@/lib/discordEmbeds';
import { fmt, type DiscordDict } from '@/lib/discordI18n';
import { notErasedStandIn } from '@/lib/erasedCharacters';
import type { PlayerCard } from '@/lib/playerCardShape';
import { publicHiscoresCard, type PublicHiscoresCardResult } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';
import { configuredOrigin } from '@/lib/request-origin';

/** Who answers when no clan does: Anvil itself. `clanId` 0 is nobody's, so a stray clan read is empty. */
export function anvilContext(): ClanContext {
  return { clanId: 0, name: 'Anvil', origin: configuredOrigin(), guildId: '', language: null, anvil: true };
}

export interface PublicPlayer {
  accountId: number;
  rsn: string;
}

/** A character anyone may see, by name. Null when hidden or unknown; the two are not told apart. */
export async function resolvePublicPlayer(rsn: string): Promise<PublicPlayer | null> {
  const c = await apexCharacter(rsn);
  return c ? { accountId: c.accountId, rsn: c.rsn } : null;
}

/** The asker's own characters across every clan, primary first. Empty when they never signed in. */
export async function ownCharacters(discordId: string): Promise<PublicPlayer[]> {
  const user = await db.query.users.findFirst({ where: eq(users.discordId, discordId), columns: { playerId: true } });
  if (user?.playerId == null) return [];
  // clan-scope: global -- a person's own characters, which belong to them and not to a clan.
  return db
    .select({ accountId: accounts.id, rsn: accounts.rsn })
    .from(accounts)
    .where(and(eq(accounts.playerId, user.playerId), isNotNull(accounts.claimedAt), ownerNotBanned))
    .orderBy(desc(accounts.isPrimary), asc(accounts.rsnNormalized));
}

/** Names for the type-ahead: the site's own player search rule (api/players/search), best-known first. */
export async function searchPublicPlayers(query: string, limit = 25): Promise<{ rsn: string }[]> {
  const term = normalizeRsn(query).replace(/[\\%_]/g, '');
  // One letter matches most of the platform.
  if (term.length < 2) return [];
  // clan-scope: global -- looking a character up by name spans clans.
  return db
    .select({ rsn: accounts.rsn })
    .from(accounts)
    .where(and(ownerNotBanned, notErasedStandIn, isNotNull(accounts.claimedAt), like(accounts.rsnNormalized, `${term}%`)))
    .orderBy(desc(sql`coalesce(${accounts.statsOverallXp}, 0)`), asc(accounts.rsnNormalized))
    .limit(limit);
}

// ── A name Anvil doesn't track ────────────────────────────────────────────────────────────────────

/** What only the plugin can know, so the hiscores have no answer for it. */
const PLUGIN_ONLY = new Set(['clog', 'pbs', 'luck']);
const TOP_BOSSES = 10;
/** One person's share of the global hiscores budget. */
const LOOKUPS_PER_MINUTE = 15;

const n = (v: number) => v.toLocaleString('en-US');
const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export type LookupResult = { embeds: DiscordEmbed[]; shareable: true } | { text: string };

export async function untrackedStats(
  ask: { t: DiscordDict; sub: string | null; name: string; discordId: string | null },
  lookup: (rsn: string) => Promise<PublicHiscoresCardResult> = publicHiscoresCard,
): Promise<LookupResult> {
  const { t, sub } = ask;
  const rsn = sanitizeRsn(ask.name);
  // Not echoed: what was typed isn't a name, so it could be anything.
  if (!normalizeRsn(rsn) || !isPlausibleRsn(rsn)) return { text: t.stats.badName };
  if (sub && PLUGIN_ONLY.has(sub)) return { text: fmt(t.stats.pluginOnly, { who: rsn }) };

  if (ask.discordId) {
    const mine = await rateLimitByKey('discord-stats-lookup', ask.discordId, { limit: LOOKUPS_PER_MINUTE, windowMs: 60_000 });
    if (!mine.ok) return { text: t.stats.lookupBusy };
  }
  const found = await lookup(rsn);
  if (found.kind === 'unranked') return { text: fmt(t.stats.notOnHiscores, { who: rsn }) };
  if (found.kind === 'busy') return { text: t.stats.lookupBusy };
  return { embeds: [hiscoresEmbed(t, sub, found.card)], shareable: true };
}

/** The levels grid, three to a row, for a code block: Discord draws it monospace, so columns line up. */
export function levelGrid(skills: readonly { key: string; level: number }[]): string[] {
  const nameW = Math.max(0, ...skills.map((s) => s.key.length));
  const cells = skills.map((s) => `${titleCase(s.key).padEnd(nameW)} ${String(s.level).padStart(2)}`);
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += 3) rows.push(cells.slice(i, i + 3).join('   '));
  return rows;
}

function hiscoresEmbed(t: DiscordDict, sub: string | null, card: PlayerCard): DiscordEmbed {
  const origin = configuredOrigin();
  const at = card.statsAt ? Math.floor(Date.parse(card.statsAt) / 1000) : null;
  const source = `-# ${t.stats.fromHiscores}${at ? ` ${fmt(t.common.synced, { when: `<t:${at}:R>` })}` : ''}`;
  const levels = [statField(t.stats.combat, card.combatLevel ?? '—'), statField(t.stats.total, card.totalLevel)];
  const hours = [
    ...(card.ehp != null ? [statField('Hours played', card.ehp.toFixed(1))] : []),
    ...(card.ehb != null ? [statField('Hours bossed', card.ehb.toFixed(1))] : []),
  ];

  let title = t.stats.profileTitle;
  let body: string[] = [];
  let fields = [...levels, ...(card.overallXp != null ? [statField('XP', n(card.overallXp))] : []), ...hours];
  if (sub === 'levels') {
    title = t.stats.levelsTitle;
    fields = levels;
    body = ['```', ...levelGrid(card.skills.filter((s) => s.key !== 'overall')), '```'];
  } else if (sub === 'efficiency') {
    title = t.stats.efficiencyTitle;
    fields = hours;
  } else if (card.bosses.length) {
    body = [t.stats.bossesHeading, ...card.bosses.slice(0, TOP_BOSSES).map((b) => `• ${b.label}: **${n(b.kc)}**`)];
    if (card.bosses.length > TOP_BOSSES) body.push(`-# ${fmt(t.common.more, { n: card.bosses.length - TOP_BOSSES })}`);
  }
  return {
    title: clamp(fmt(title, { who: card.rsn }), LIMIT.title),
    description: clamp([...body, ...(body.length ? [''] : []), source].join('\n'), LIMIT.description),
    color: EMBED_COLOR.blue,
    author: { name: 'Anvil', ...(origin ? { url: origin, icon_url: `${origin}/icon-192.png` } : {}) },
    fields,
  };
}
