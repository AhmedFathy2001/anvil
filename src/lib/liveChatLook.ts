// How a name looks in a stream's chat (components/live/LiveRail): the pure rules. No database, no `@/`
// imports, so tests read it bare.
//
// NAMES. Everyone keeps one colour, picked from a warm set by their login id, so a thread stays
// readable and nobody's colour changes between visits. The set leaves out red (it means live and
// danger here) and the host's gold. A supporter's name wears their own supporter colours instead (the
// perk they already have, lib/supporterStyle); that is drawn by components/SupporterName.
//
// MARKS. At most two before a name: a role tag (Host, Mod) and the game's own icon for their rank in
// the streamer's clan. One after it: the supporter tier.

/** The warm set. Each reads at 4.5:1 or better on the rail (#100d0c) and on the card (#1c1714); a test holds them to it. */
export const NAME_COLOURS = ['#e3b38a', '#d7c3a0', '#a8d6a0', '#9fc6e8', '#c9a7e0', '#e8a3b4', '#8fd3c7', '#e6c27a', '#b8c98a', '#a9b8f0', '#f0b48c', '#d3b4d9'] as const;

/** One login's name colour: the same every time, spread evenly over the set. Null (a removed or system line) is the plain ink. */
export function nameColour(userId: number | null): string {
  if (userId == null || !Number.isInteger(userId)) return '#f0e7d6';
  // A small integer hash (Knuth's multiplicative), so neighbouring ids land apart.
  const h = Math.imul(userId >>> 0, 2654435761) >>> 0;
  return NAME_COLOURS[h % NAME_COLOURS.length];
}

/** The rank titles OSRS ships with, as the wiki names their icons ("Clan icon - Deputy owner.png"). */
const RANK_ICONS = [
  'Owner',
  'Deputy owner',
  'Administrator',
  'General',
  'Captain',
  'Lieutenant',
  'Sergeant',
  'Corporal',
  'Recruit',
  'Guest',
  'Coordinator',
  'Organiser',
  'Overseer',
  'Commander',
  'Colonel',
  'Brigadier',
  'Admiral',
  'Marshal',
  'Champion',
  'Bronze star',
  'Silver star',
  'Gold star',
  'Dragon',
  'Gnome child',
] as const;
const RANK_BY_KEY = new Map<string, string>(RANK_ICONS.map((t) => [t.toLowerCase(), t]));

/**
 * The icon for an in-game rank title (a wiki file under /img/wiki/), or null. A clan may rename its
 * ranks, and the site doesn't know which icon a renamed rank wears, so only the game's own titles get one.
 */
export function rankIconFile(rank: string | null | undefined): string | null {
  const t = RANK_BY_KEY.get((rank ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' '));
  return t ? `Clan_icon_-_${t.replace(/ /g, '_')}.png` : null;
}

export type TierMark = 'supporter' | 'champion' | 'patron';

/** The mark after a supporter's name: a hollow diamond, a filled one, a crown. Never a star (the game's Captain rank icon is one). */
export const TIER_MARK_LABELS: Record<TierMark, string> = { supporter: 'Anvil Supporter', champion: 'Anvil Champion', patron: 'Anvil Patron' };

export interface ChatLook {
  /** The name's colour when it isn't a supporter's (theirs is drawn from their tier and style). */
  colour: string;
  /** Their rank in the streamer's clan, as an icon file; only for that clan's members. */
  rankIcon: string | null;
  rankTitle: string | null;
  tier: TierMark | null;
}

/** The look of one line's name. */
export function chatLook(userId: number | null, rank: string | null, tier: TierMark | null): ChatLook {
  const rankIcon = rankIconFile(rank);
  return { colour: nameColour(userId), rankIcon, rankTitle: rankIcon ? (rank ?? '').trim() : null, tier };
}

/** WCAG contrast of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** "@name" mentions in a line, matched against the viewer's own name (case and spaces loose). */
export function mentionsName(body: string, name: string | null | undefined): boolean {
  if (!name) return false;
  const want = name.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (!want) return false;
  for (const m of body.matchAll(/@([\p{L}\p{N}][\p{L}\p{N} _-]{0,15})/gu)) {
    const got = m[1].toLowerCase().replace(/[\s_-]+/g, ' ').trim();
    if (got === want || got.startsWith(`${want} `)) return true;
  }
  return false;
}

/** A line split into plain text and @mentions, for drawing. */
export function splitMentions(body: string): { text: string; mention: boolean }[] {
  const out: { text: string; mention: boolean }[] = [];
  let at = 0;
  for (const m of body.matchAll(/@[\p{L}\p{N}][\p{L}\p{N}_-]{0,15}/gu)) {
    if (m.index! > at) out.push({ text: body.slice(at, m.index), mention: false });
    out.push({ text: m[0], mention: true });
    at = m.index! + m[0].length;
  }
  if (at < body.length) out.push({ text: body.slice(at), mention: false });
  return out;
}
