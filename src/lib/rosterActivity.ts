// When each roster member last played, for clan cleanups. Pure: no database, no clock of its own.
//
// Two times per member, from the stamps the roster already carries:
//   last on plugin = live_stats_at, the newest plugin push;
//   last played    = the newest of the plugin push and the hiscores moving (stats_changed_at, and
//                    unseen_play_at, gains the plugin did not push). Play the plugin missed counts.
// A PERSON can hold several characters on one roster (a main and its alts). Both times are the newest
// across every character that person holds on THIS clan's roster, with the character it came from,
// so an alt that is played every day keeps the main off the cleanup list. A character nobody has
// claimed is its own person.
//
// "Never seen" is not "inactive": an unranked or banned account, or one that changed name, leaves no hiscores trace without the plugin.

import { toCsv } from './csv';

const DAY_MS = 86_400_000;

export type ActivitySource = 'plugin' | 'hiscores';

/** The stamps one roster row carries (the roster API's shape). */
export interface ActivityRow {
  id: number;
  rsn: string;
  playerId?: number | null;
  leftAt?: string | null;
  joinedAt?: string | null;
  liveStatsAt?: string | null;
  statsChangedAt?: string | null;
  unseenPlayAt?: string | null;
}

export interface Seen {
  /** Epoch ms, or null when never seen. */
  at: number | null;
  /** The character it came from (may be another of the person's characters). */
  rsn: string | null;
  source: ActivitySource | null;
}

export interface MemberActivity {
  lastPlayed: Seen;
  lastPlugin: Seen;
}

const NEVER: Seen = { at: null, rsn: null, source: null };

/**
 * A stored time as epoch ms. Stamps come in two shapes: JS ISO ('…T…Z') and the database's own
 * 'YYYY-MM-DD HH:MM:SS', which is UTC but carries no zone, so it is read as UTC rather than local.
 */
export function stampMs(at: string | null | undefined): number | null {
  if (!at) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(at) ? `${at.replace(' ', 'T')}Z` : at);
  return Number.isFinite(t) ? t : null;
}
const ms = stampMs;

/**
 * When they joined: the earlier of the in-game join date (from the roster sync) and when Anvil first
 * saw the seat. Null when neither is stored.
 */
export function joinedMs(joinedAt: string | null | undefined, ingameJoinedOn: string | null | undefined): number | null {
  const t = [ms(joinedAt), ms(ingameJoinedOn)].filter((v): v is number => v != null);
  return t.length ? Math.min(...t) : null;
}

/** One character's own times. */
export function rowActivity(r: ActivityRow): MemberActivity {
  const plugin = ms(r.liveStatsAt);
  const hs = [ms(r.statsChangedAt), ms(r.unseenPlayAt)].filter((v): v is number => v != null);
  const hiscores = hs.length ? Math.max(...hs) : null;
  const lastPlugin: Seen = plugin != null ? { at: plugin, rsn: r.rsn, source: 'plugin' } : NEVER;
  let lastPlayed: Seen = NEVER;
  // A tie goes to the plugin: it is the more exact of the two.
  if (plugin != null && (hiscores == null || plugin >= hiscores)) lastPlayed = lastPlugin;
  else if (hiscores != null) lastPlayed = { at: hiscores, rsn: r.rsn, source: 'hiscores' };
  return { lastPlayed, lastPlugin };
}

const newer = (a: Seen, b: Seen): Seen => (b.at != null && (a.at == null || b.at > a.at) ? b : a);

/**
 * Per row id, the newest times across the person's characters on this roster. Departed seats do not
 * lend their play to anyone (a departed row still gets its own times).
 */
export function memberActivity(rows: ActivityRow[]): Map<number, MemberActivity> {
  const own = new Map(rows.map((r) => [r.id, rowActivity(r)]));
  const byPerson = new Map<number, MemberActivity>();
  for (const r of rows) {
    if (r.playerId == null || r.leftAt) continue;
    const a = own.get(r.id)!;
    const cur = byPerson.get(r.playerId);
    byPerson.set(r.playerId, cur ? { lastPlayed: newer(cur.lastPlayed, a.lastPlayed), lastPlugin: newer(cur.lastPlugin, a.lastPlugin) } : a);
  }
  const out = new Map<number, MemberActivity>();
  for (const r of rows) {
    const person = r.playerId != null && !r.leftAt ? byPerson.get(r.playerId) : undefined;
    out.set(r.id, person ?? own.get(r.id)!);
  }
  return out;
}

/** Whole days since `at`, never negative. Null when never seen. */
export function daysSince(at: number | null, now: number): number | null {
  if (at == null) return null;
  return Math.max(0, Math.floor((now - at) / DAY_MS));
}

/** "today", "yesterday", "43 days ago". Exact days, not rounded to months. */
export function agoLabel(days: number): string {
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

// ── Inactivity chips ────────────────────────────────────────────────────────────────────────────
// "No activity in N days" is cumulative: 60 days quiet is also 30 days quiet. The chips filter on
// last played. `?inactive=<key>` in the URL picks one.

export const INACTIVITY_KEYS = ['any', 'active', '7', '14', '30', '60', '90', 'never'] as const;
export type InactivityKey = (typeof INACTIVITY_KEYS)[number];

export const INACTIVITY_LABEL: Record<InactivityKey, string> = {
  any: 'Anyone',
  active: 'Active',
  '7': '7+ days',
  '14': '14+ days',
  '30': '30+ days',
  '60': '60+ days',
  '90': '90+ days',
  never: 'Never seen',
};

/** Played within this many days counts as Active. */
export const ACTIVE_DAYS = 7;

export function parseInactivity(v: string | null | undefined): InactivityKey {
  return (INACTIVITY_KEYS as readonly string[]).includes(v ?? '') ? (v as InactivityKey) : 'any';
}

export function matchesInactivity(days: number | null, key: InactivityKey): boolean {
  if (key === 'any') return true;
  if (key === 'never') return days === null;
  if (days === null) return false;
  if (key === 'active') return days < ACTIVE_DAYS;
  return days >= Number(key);
}

export function inactivityCounts(days: (number | null)[]): Record<InactivityKey, number> {
  const out = Object.fromEntries(INACTIVITY_KEYS.map((k) => [k, 0])) as Record<InactivityKey, number>;
  for (const d of days) for (const k of INACTIVITY_KEYS) if (matchesInactivity(d, k)) out[k]++;
  return out;
}

/**
 * Sort key for a time, oldest first when ascending. Never seen sorts before the oldest real time, so
 * the cleanup view (ascending) leads with the people nothing is known about, then the longest quiet.
 */
export function seenSortKey(at: number | null): number {
  return at ?? -Infinity;
}

// ── Export ──────────────────────────────────────────────────────────────────────────────────────

export interface ExportRow {
  rsn: string;
  rank?: string | null;
  role?: string | null;
  /** Epoch ms (joinedMs). */
  joined?: number | null;
  activity: MemberActivity;
}

/** The names, one per line, as staff paste them into the clan setup. */
export function namesText(rows: { rsn: string }[]): string {
  return rows.map((r) => r.rsn).join('\n');
}

const isoDay = (at: number | null) => (at == null ? 'never' : new Date(at).toISOString().slice(0, 10));
const daysCell = (at: number | null, now: number) => {
  const d = daysSince(at, now);
  return d == null ? '' : d;
};

export const EXPORT_HEAD = [
  'rsn',
  'rank',
  'role',
  'last_played',
  'days_since_played',
  'played_source',
  'played_character',
  'last_on_plugin',
  'days_since_plugin',
  'plugin_character',
  'joined',
  'days_since_joined',
];

export function activityCsv(rows: ExportRow[], now: number): string {
  return toCsv(
    EXPORT_HEAD,
    rows.map((r) => {
      const { lastPlayed: p, lastPlugin: g } = r.activity;
      const joined = r.joined ?? null;
      return [
        r.rsn,
        r.rank ?? '',
        r.role ?? '',
        isoDay(p.at),
        daysCell(p.at, now),
        p.source ?? '',
        p.rsn ?? '',
        isoDay(g.at),
        daysCell(g.at, now),
        g.rsn ?? '',
        joined == null ? '' : isoDay(joined),
        daysCell(joined, now),
      ];
    }),
  );
}

/** Discord's message limit, with room to spare. */
const DISCORD_MAX = 1900;

/**
 * The list as Discord messages for a staff channel: a bold title, then one line per member
 * ("Zezima, Captain, 43 days"), split so no message passes Discord's limit. Plain text, no mentions.
 */
export function discordText(title: string, rows: ExportRow[], now: number): string[] {
  const lines = rows.map((r) => {
    const d = daysSince(r.activity.lastPlayed.at, now);
    const when = d == null ? 'never seen' : d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'}`;
    // An @ or a markdown character in a name must not ping or format anything.
    const name = r.rsn.replace(/[@*_`~|>\\]/g, (c) => `\\${c}`);
    return `${name}${r.rank ? `, ${r.rank}` : ''}, ${when}`;
  });
  const out: string[] = [];
  let cur = `**${title} (${rows.length})**`;
  for (const l of lines) {
    if (cur.length + 1 + l.length > DISCORD_MAX) {
      out.push(cur);
      cur = l;
    } else cur += `\n${l}`;
  }
  out.push(cur);
  return out;
}

/** The export's rows as spreadsheet cells: dates as real dates, days as numbers. */
export function exportCells(rows: ExportRow[], now: number): (string | number | Date | null)[][] {
  const date = (at: number | null) => (at == null ? null : new Date(at));
  return rows.map((r) => {
    const { lastPlayed: p, lastPlugin: g } = r.activity;
    const joined = r.joined ?? null;
    return [
      r.rsn,
      r.rank ?? null,
      r.role ?? null,
      date(p.at),
      daysSince(p.at, now),
      p.source ?? null,
      p.rsn ?? null,
      date(g.at),
      daysSince(g.at, now),
      g.rsn ?? null,
      date(joined),
      daysSince(joined, now),
    ];
  });
}
