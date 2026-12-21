// Watch, the Browse tab (/live): the pure rules. What activity a live stream or a clip is filed under,
// a clip's badge, how trending clips rank, the filters, the "From people you follow" list, and the title a
// stream with none shows. No database, no `@/` imports, so tests read it bare. The page (app/live) and
// lib/watchBrowse read the rows; who may see each one is decided there, before anything here sees it.

export const ACTIVITY_CATS = [
  { id: 'raids', label: 'Raids' },
  { id: 'bosses', label: 'Bosses' },
  { id: 'pvp', label: 'PvP' },
  { id: 'skilling', label: 'Skilling' },
  { id: 'minigames', label: 'Minigames' },
] as const;
export type ActivityCat = (typeof ACTIVITY_CATS)[number]['id'];
export const isActivityCat = (v: unknown): v is ActivityCat => ACTIVITY_CATS.some((c) => c.id === v);
export const activityLabel = (c: ActivityCat): string => ACTIVITY_CATS.find((x) => x.id === c)!.label;

// First match wins, in this order: a raid lobby is Raids, the Wilderness is PvP before any boss in it.
const CAT_WORDS: [ActivityCat, RegExp][] = [
  ['raids', /\b(tombs of amascut|toa|theatre of blood|tob|chambers of xeric|cox|ver sinhaza|mount quidamortem|raids?)\b/i],
  ['pvp', /\b(wilderness|wildy|pvp|clan wars|last man standing|lms|bounty hunter|revenant|ferox)\b/i],
  [
    'skilling',
    /\b(wintertodt|tempoross|zalcano|guardians of the rift|fishing trawler|motherlode|blast furnace|hallowed sepulchre|rooftop|agility|fishing|mining|woodcutting|farming|herbiboar|hunter|runecraft\w*|altar|forestry|sailing)\b/i,
  ],
  [
    'minigames',
    /\b(inferno|fight caves|colosseum|fortis|gauntlet|pest control|barbarian assault|soul wars|castle wars|nightmare zone|minigame|mage training arena|pyramid plunder|giants' foundry|mixology)\b/i,
  ],
  [
    'bosses',
    /\b(vorkath|ungael|zulrah|zul-andra|nex|barrows|mokhaiotl|doom|vardorvis|duke sucellus|leviathan|whisperer|muspah|nightmare|cerberus|hydra|kraken|abyssal sire|corporeal|graardor|zilyana|kree'arra|k'ril|god wars|kalphite|dagannoth|sarachnis|araxxor|hueycoatl|royal titans|scurrius|giant mole|grotesque guardians|skotizo|hespori|jad|zuk|callisto|vet'ion|venenatis|scorpia|artio|calvar'ion|spindel|chaos elemental|moons of peril|amoxliatl|yama|boss(es)?)\b/i,
  ],
];

/** The activity a place name is filed under (a live card's area, Browse by activity); null when it isn't one we know. */
export function activityCategory(name: string | null | undefined): ActivityCat | null {
  if (!name) return null;
  for (const [cat, re] of CAT_WORDS) if (re.test(name)) return cat;
  return null;
}

/** The activity a clip is filed under, by the kind of its first moment (lib/clipRules CLIP_KINDS). */
export function clipCategory(kind: string | null | undefined): ActivityCat | null {
  switch (kind) {
    case 'raid':
    case 'chest':
      return 'raids';
    case 'pk':
    case 'lootkey':
      return 'pvp';
    case 'pet':
    case 'drop':
    case 'kill':
    case 'pb':
    case 'ca':
      return 'bosses';
    case 'level':
      return 'skilling';
    default:
      return null;
  }
}

/** A clip card's corner badge: what the moment was, in the colours the moment timeline uses. */
export function clipBadge(kind: string | null | undefined): {
  label: string;
  color: string;
} {
  switch (kind) {
    case 'pet':
      return { label: 'Pet', color: '#e0aa1e' };
    case 'pb':
      return { label: 'PB', color: '#7ec8ff' };
    case 'drop':
      return { label: 'Drop', color: '#3ecf62' };
    case 'pk':
    case 'lootkey':
      return { label: 'PK', color: '#cf4a3e' };
    case 'raid':
    case 'chest':
      return { label: 'Raid', color: '#c79bff' };
    case 'kill':
      return { label: 'Kill', color: '#e8dcc4' };
    case 'death':
      return { label: 'Death', color: '#ee8075' };
    case 'level':
      return { label: 'Level', color: '#3ecf62' };
    case 'ca':
      return { label: 'Task', color: '#e8dcc4' };
    case 'clog':
      return { label: 'Log', color: '#e0aa1e' };
    case 'diary':
    case 'quest':
      return { label: kind === 'diary' ? 'Diary' : 'Quest', color: '#7ec8ff' };
    default:
      return { label: 'Clip', color: '#e0aa1e' };
  }
}

/** The title a stream shows when the streamer gave it none (the studio's default title, mocked as "<name> live on Anvil"). */
export function streamTitle(title: string | null | undefined, rsn: string): string {
  const t = title?.trim();
  return t ? t : `${rsn} live on Anvil`;
}

// ── Trending clips ──────────────────────────────────────────────────────────────────────────────

export const TREND_WINDOWS = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'all', label: 'All time' },
] as const;
export type TrendWindow = (typeof TREND_WINDOWS)[number]['id'];

/** The first day each window counts views from: today, the last 7 days. */
export const TREND_DAYS: Record<Exclude<TrendWindow, 'all'>, number> = {
  today: 0,
  week: 6,
};

export interface TrendCandidate {
  id: number;
  /** When it was made (epoch ms). */
  atMs: number;
  /** Views in each window (lib/contentViews). */
  views: Record<TrendWindow, number>;
}

/**
 * A window's trending clips: most viewed in the window first, ties (and clips nobody has viewed in it
 * yet) newest first, so the row is never empty while views are few. Clips older than the window only
 * come in after every clip made inside it, unless their views in the window put them ahead.
 */
export function rankTrending<T extends TrendCandidate>(cands: readonly T[], window: TrendWindow, now: number, limit: number): T[] {
  const from = window === 'all' ? -Infinity : now - (TREND_DAYS[window] + 1) * 86_400_000;
  return [...cands].sort((a, b) => b.views[window] - a.views[window] || Number(b.atMs >= from) - Number(a.atMs >= from) || b.atMs - a.atMs || b.id - a.id).slice(0, limit);
}

// ── Filters ─────────────────────────────────────────────────────────────────────────────────────

export type BrowseShow = 'everyone' | 'following' | 'clan';
export const readBrowseShow = (v: unknown): BrowseShow => (v === 'following' || v === 'clan' ? v : 'everyone');

export interface Filterable {
  following: boolean;
  /** In one of the viewer's clans (a clan-only stream, or a clip shared with their clan). */
  myClan: boolean;
  cat: ActivityCat | null;
  /** Names and titles the search reads. */
  words: readonly (string | null | undefined)[];
}

/** Whether a card shows under these filters. */
export function browseShown(c: Filterable, f: { show: BrowseShow; cat: ActivityCat | null; q: string }): boolean {
  if (f.show === 'following' && !c.following) return false;
  if (f.show === 'clan' && !c.myClan) return false;
  if (f.cat && c.cat !== f.cat) return false;
  const needle = f.q.trim().toLowerCase();
  return !needle || c.words.some((w) => !!w && w.toLowerCase().includes(needle));
}

// ── From people you follow ──────────────────────────────────────────────────────────────────────

export interface FollowedItem {
  kind: 'live' | 'clip' | 'replay';
  /** The streamer (users.id): one line per person, their liveliest. */
  userId: number;
  atMs: number;
  viewers?: number;
}

/** The side list: one line per person you follow, live ones first (most watched first), then their newest clip or replay. */
export function followedFeed<T extends FollowedItem>(items: readonly T[], limit: number): T[] {
  const rank = (i: T) => (i.kind === 'live' ? 0 : 1);
  const sorted = [...items].sort((a, b) => rank(a) - rank(b) || (b.viewers ?? 0) - (a.viewers ?? 0) || b.atMs - a.atMs);
  const seen = new Set<number>();
  const out: T[] = [];
  for (const i of sorted) {
    if (seen.has(i.userId)) continue;
    seen.add(i.userId);
    out.push(i);
    if (out.length >= limit) break;
  }
  return out;
}

/** The big card: the most watched stream on show, followed streamers' ahead of others' when equal. */
export function pickFeatured<T extends { viewers: number; following: boolean; startedAtMs: number }>(cards: readonly T[]): T | null {
  let best: T | null = null;
  for (const c of cards) {
    if (!best || c.viewers > best.viewers || (c.viewers === best.viewers && (Number(c.following) > Number(best.following) || (c.following === best.following && c.startedAtMs > best.startedAtMs))))
      best = c;
  }
  return best;
}

/** Initials for an avatar with no picture: "Iron Tavi" is IT, "Mossvale" MO. */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
