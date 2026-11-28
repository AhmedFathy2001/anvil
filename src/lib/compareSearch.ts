import type { PlayerComparison, Leader } from '@/lib/compare';
import type { PlayerCard } from '@/lib/playerCardShape';
import type { PbEntry } from '@/lib/pbGroups';

// Pure: the one list /compare's search box filters. Every skill, boss, log page, best time and log
// item either player has becomes a hit with both sides' values, so "cox" finds the raid's page, its
// kill count and its times together. The page builds it on the server (icons, item names) and hands
// it to the client box, which only filters and draws.

export type HitKind = 'page' | 'pb' | 'boss' | 'skill' | 'item';

/** A page slot. Its sprite is drawn from `id` on the client: a url per slot was most of the payload. */
export interface HitSlot {
  id: number;
  name: string;
  who: 'both' | 'a' | 'b' | 'none';
}

export interface CompareHit {
  kind: HitKind;
  key: string;
  name: string;
  /** A short second line: "Chambers of Xeric" under an item, "team of 3" under a time. */
  sub: string | null;
  icon: string | null;
  /** What each side shows, already formatted. */
  a: string;
  b: string;
  /** Bar lengths, 0 to 100 each. */
  barA: number;
  barB: number;
  leader: Leader | null;
  /** Lower-cased words the box matches: the name, its page, its aliases. */
  words: string;
  /** A log page's slots, for the open row. */
  slots?: HitSlot[];
  /** A best time's team sizes, for the open row. */
  sizes?: { team: string; a: string; b: string }[];
}

/** Common short names players type: "cox" finds Chambers of Xeric everywhere it appears. */
const ALIASES: [RegExp, string][] = [
  [/chambers of xeric/i, 'cox raids olm'],
  [/theatre of blood/i, 'tob raids verzik'],
  [/tombs of amascut/i, 'toa raids wardens'],
  [/tzkal-zuk|inferno/i, 'inferno zuk'],
  [/tztok-jad|fight caves/i, 'jad caves'],
  [/corrupted gauntlet/i, 'cg gauntlet'],
  [/the gauntlet/i, 'gauntlet'],
  [/general graardor|kree'arra|commander zilyana|k'ril/i, 'gwd god wars'],
  [/vardorvis|duke sucellus|the leviathan|the whisperer/i, 'dt2 desert treasure'],
  [/twisted bow/i, 'tbow'],
  [/dragon hunter crossbow/i, 'dhcb'],
  [/dragon hunter lance/i, 'dhl'],
  [/osmumten/i, 'fang'],
  [/tumeken/i, 'shadow'],
  [/scythe of vitur/i, 'scythe'],
  [/sanguinesti/i, 'sang'],
  [/abyssal whip/i, 'whip'],
  [/toxic blowpipe/i, 'blowpipe bp'],
];

export function wordsFor(...parts: (string | null | undefined)[]): string {
  const text = parts.filter(Boolean).join(' ');
  const extra = ALIASES.filter(([re]) => re.test(text)).map(([, w]) => w);
  return [text, ...extra].join(' ').toLowerCase();
}

/** "1:02:03.40" / "21:58" / "58.20" → seconds; null when it isn't a time. */
export function pbSeconds(time: string | null | undefined): number | null {
  if (!time) return null;
  const parts = time.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((t, n) => t * 60 + n, 0);
}

function leaderOf(a: number | null, b: number | null, lowWins = false): Leader | null {
  if (a == null && b == null) return null;
  if (a == null) return 'b';
  if (b == null) return 'a';
  if (a === b) return 'tie';
  return (lowWins ? a < b : a > b) ? 'a' : 'b';
}

const fmt = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('en-US'));
const logBar = (n: number | null) => (n && n > 0 ? Math.min(100, (Math.log10(n + 1) / Math.log10(2001)) * 100) : 0);

export interface SearchIcons {
  skill: (key: string) => string | null;
  boss: (key: string) => string | null;
  item: (id: number) => string;
}

export interface SearchInput {
  a: PlayerCard;
  b: PlayerCard;
  cmp: PlayerComparison;
  ownedA: Set<number>;
  ownedB: Set<number>;
  /** Every log page's items, by page name. */
  pageItems: (page: string) => { id: number; name: string }[];
  skillLabel: (key: string) => string;
  icons: SearchIcons;
}

export function buildCompareHits(input: SearchInput): CompareHit[] {
  const { a, b, cmp, ownedA, ownedB, icons } = input;
  const hits: CompareHit[] = [];

  for (const s of cmp.skills) {
    const label = input.skillLabel(s.key);
    hits.push({
      kind: 'skill',
      key: `skill:${s.key}`,
      name: label,
      sub: s.xpA != null || s.xpB != null ? `${fmt(s.xpA)} vs ${fmt(s.xpB)} xp` : null,
      icon: icons.skill(s.key),
      a: s.levelA != null ? String(s.levelA) : '—',
      b: s.levelB != null ? String(s.levelB) : '—',
      barA: s.levelA ? (s.levelA / 99) * 100 : 0,
      barB: s.levelB ? (s.levelB / 99) * 100 : 0,
      leader: s.leader,
      words: wordsFor(label, 'skill level xp'),
    });
  }

  for (const x of cmp.bosses) {
    hits.push({
      kind: 'boss',
      key: `boss:${x.key}`,
      name: x.label,
      sub: 'kill count',
      icon: icons.boss(x.key),
      a: fmt(x.kcA),
      b: fmt(x.kcB),
      barA: logBar(x.kcA),
      barB: logBar(x.kcB),
      leader: x.leader,
      words: wordsFor(x.label, 'kc kills boss'),
    });
  }

  // Every page either has started, not only the ones that differ: "cox" should find a page they tie on.
  const pagesA = new Map(a.clogPages.map((p) => [p.name, p]));
  const pagesB = new Map(b.clogPages.map((p) => [p.name, p]));
  const pageNames = [...new Set([...pagesA.keys(), ...pagesB.keys()])];
  const itemPage = new Map<number, string>();
  for (const name of pageNames) {
    const pa = pagesA.get(name);
    const pb = pagesB.get(name);
    const total = pa?.total ?? pb?.total ?? 0;
    const items = input.pageItems(name);
    for (const it of items) if (!itemPage.has(it.id)) itemPage.set(it.id, name);
    const got = (p: typeof pa) => p?.obtained ?? 0;
    if (total <= 0 || got(pa) + got(pb) === 0) continue;
    hits.push({
      kind: 'page',
      key: `page:${name}`,
      name,
      sub: 'collection log',
      icon: (pa ?? pb)?.iconItemId != null ? icons.item((pa ?? pb)!.iconItemId!) : null,
      a: `${got(pa)}/${total}`,
      b: `${got(pb)}/${total}`,
      barA: (got(pa) / total) * 100,
      barB: (got(pb) / total) * 100,
      leader: leaderOf(got(pa), got(pb)),
      words: wordsFor(name, 'log page collection'),
      slots: items.map((it) => {
        const hasA = ownedA.has(it.id);
        const hasB = ownedB.has(it.id);
        return { id: it.id, name: it.name, who: hasA && hasB ? 'both' : hasA ? 'a' : hasB ? 'b' : 'none' };
      }),
    });
  }

  const timesA = new Map(a.times.map((t) => [t.name, t]));
  const timesB = new Map(b.times.map((t) => [t.name, t]));
  for (const name of new Set([...timesA.keys(), ...timesB.keys()])) {
    const ta = timesA.get(name);
    const tb = timesB.get(name);
    const sa = pbSeconds(ta?.best);
    const sb = pbSeconds(tb?.best);
    const fastest = Math.min(...[sa, sb].filter((n): n is number => n != null && n > 0));
    const entry = (ta ?? tb) as PbEntry;
    const teams = [...new Set([...(ta?.variants ?? []), ...(tb?.variants ?? [])].map((v) => v.team))];
    hits.push({
      kind: 'pb',
      key: `pb:${name}`,
      name,
      sub: 'best time',
      icon: icons.boss(entry.icon),
      a: ta?.best ?? '—',
      b: tb?.best ?? '—',
      // The faster time fills its bar; the slower one is as long as it is close.
      barA: sa ? (fastest / sa) * 100 : 0,
      barB: sb ? (fastest / sb) * 100 : 0,
      leader: leaderOf(sa, sb, true),
      words: wordsFor(name, entry.base, 'pb best time personal'),
      sizes: teams.length
        ? teams.map((team) => ({
            team: team === '' ? 'Any size' : /^\d/.test(team) ? `${team} man` : team,
            a: ta?.variants.find((v) => v.team === team)?.time ?? '—',
            b: tb?.variants.find((v) => v.team === team)?.time ?? '—',
          }))
        : undefined,
    });
  }

  for (const id of new Set([...ownedA, ...ownedB])) {
    const page = itemPage.get(id);
    const item = page ? input.pageItems(page).find((i) => i.id === id) : undefined;
    if (!page || !item) continue;
    const hasA = ownedA.has(id);
    const hasB = ownedB.has(id);
    hits.push({
      kind: 'item',
      key: `item:${id}`,
      name: item.name,
      sub: page,
      icon: icons.item(id),
      a: hasA ? 'Has it' : '—',
      b: hasB ? 'Has it' : '—',
      barA: hasA ? 100 : 0,
      barB: hasB ? 100 : 0,
      leader: hasA && hasB ? 'tie' : hasA ? 'a' : 'b',
      words: wordsFor(item.name, page, 'item drop'),
    });
  }

  return hits;
}

/** Every word typed must appear; the order the kinds come back in is the order they read best. */
export function filterHits(hits: CompareHit[], query: string, kind: HitKind | 'all' = 'all'): CompareHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const order: HitKind[] = ['page', 'pb', 'boss', 'skill', 'item'];
  return hits
    .filter((h) => (kind === 'all' || h.kind === kind) && words.every((w) => h.words.includes(w)))
    .sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || x.name.localeCompare(y.name));
}
