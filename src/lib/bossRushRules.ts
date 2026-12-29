// Boss Rush: an item hunt (lib/itemHunt, rule 'rush') scored as
//
//     kills x kcPoints  +  the points of each listed drop  +  Clan Synergy  -  deaths x deathPoints
//
// at the targets the host picked: any boss, raid mode (Entry Mode included) or monster, hiscores or
// not (Tormented Demons, Demonic gorillas). Picking one fills the drop list with its notable drops
// (api/admin/weekly/rush-drops); the host gives each its points. Nothing scores by itself.
//
//   KILLS, by default, only the ones the Anvil plugin reports: its kill facts (POST
//   /api/plugin/facts), the same per-kill reports a bingo kill tile counts by, from the kill-count
//   line or the loot each kill drops. A kill with the plugin off was never reported, so switching it
//   off to hide deaths also hides the kills. A host can open it to everyone instead (kcSource
//   'any'): kills gained on the hiscores count too at the targets the hiscores keep.
//   DROPS are the plugin's loot reports, or a manual proof staff approve, as in every item hunt.
//   DEATHS are the plugin's death reports at a target, or inside a target raid. Can be switched off.
//   CLAN SYNERGY: a kill at a group target landing together with other entrants' (rushSynergy).
//   LOOT VALUE (optional, `loot`): the gp of what the targets dropped, one point per `gpPerPoint`.
//   'all' every drop whole, 'floor' only the stacks worth at least `floorGp`, 'uniques' the listed
//   drops (the rows) at their price. Priced at the market as it stood when the rush began.
//
// PURE and standalone (no imports): lib/itemHunt ranks with it, the form edits it, the tests read it.

export interface RushSynergy {
  on: boolean;
  /** 'flat': `points` for a kill done together, however many joined. 'perMate': `points` per other entrant in it, `max` at most. */
  mode: 'flat' | 'perMate';
  points: number;
  max: number;
}

/**
 * How loot scores. 'all': every drop at its whole value. 'floor': each stack worth at least `floorGp`
 * (a pile of runes is not loot). 'uniques': only the rows (the bosses' collection log drops), each at
 * its price or the gp the host gave it (pets, untradeables).
 */
export type RushLootMode = 'all' | 'floor' | 'uniques';

export interface RushLoot {
  on: boolean;
  mode: RushLootMode;
  /** 'floor': a stack worth less than this scores nothing. */
  floorGp: number;
  /** Loot gp per point. */
  gpPerPoint: number;
  /**
   * A drop worth this much or more asks the plugin for a screenshot, and with staff confirming drops
   * waits for staff before it scores.
   */
  reviewGp: number;
}

export interface RushRules {
  /** What each kill is worth. */
  kcPoints: number;
  /** 'plugin': only kills the plugin reported. 'any': hiscores gains count too, where the hiscores keep them. */
  kcSource: 'plugin' | 'any';
  /** Deaths at a target take points off. */
  deaths: boolean;
  /** What each death takes off. */
  deathPoints: number;
  /** A score never goes below 0. */
  floorZero: boolean;
  synergy: RushSynergy;
  /** Loot value scoring; off unless the host turns it on. */
  loot: RushLoot;
  /** What counts: the names the game reports kills by ("Tormented Demon", "Theatre of Blood: Entry Mode"). */
  targets: string[];
  /**
   * Kills carried over when a running rush went from every kill to plugin only, by normalised name:
   * what the hiscores had counted beyond the plugin's own up to then. Kept on top of the plugin's
   * kills from there on, so the switch takes nobody's score away. Set by the site, never posted.
   */
  carry?: Record<string, number>;
  /** When that switch happened, ISO. */
  carriedAt?: string;
}

export const MAX_RUSH_POINTS = 1000;
export const MAX_SYNERGY = 100;
export const MAX_RUSH_TARGETS = 20;
/** The most staff can add or take off an entrant at once. */
export const MAX_RUSH_ADJUST = 100_000;

export const DEFAULT_SYNERGY: RushSynergy = { on: true, mode: 'flat', points: 1, max: 3 };
export const DEFAULT_LOOT: RushLoot = { on: false, mode: 'all', floorGp: 50_000, gpPerPoint: 100_000, reviewGp: 20_000_000 };
export const DEFAULT_RUSH: RushRules = { kcPoints: 1, kcSource: 'plugin', deaths: true, deathPoints: 1, floorZero: true, synergy: DEFAULT_SYNERGY, loot: DEFAULT_LOOT, targets: [] };

/** The usual ways to score a rush, each a starting point: every setting can still be changed after. */
export const RUSH_KINDS: readonly { key: string; label: string; blurb: string; rules: Partial<RushRules> }[] = [
  { key: 'points', label: 'Kills, drops and deaths', blurb: 'A point a kill, points for the drops you price, and deaths cost.', rules: { kcPoints: 1, deaths: true, deathPoints: 1, kcSource: 'plugin', loot: DEFAULT_LOOT } },
  { key: 'kills', label: 'Kills only', blurb: 'Most kills wins. Off the hiscores too, so nobody needs the plugin.', rules: { kcPoints: 1, deaths: false, kcSource: 'any', synergy: { ...DEFAULT_SYNERGY, on: false }, loot: DEFAULT_LOOT } },
  { key: 'loot', label: 'Loot race', blurb: 'The most gp in drops wins. Kills and deaths score nothing.', rules: { kcPoints: 0, deaths: false, kcSource: 'plugin', synergy: { ...DEFAULT_SYNERGY, on: false }, loot: { ...DEFAULT_LOOT, on: true } } },
];

/** The kind these rules still are, by what decides it: a changed number stays the same kind. */
export function rushKindOf(r: RushRules): string | null {
  if (r.loot.on) return r.kcPoints === 0 && !r.deaths && !r.synergy.on ? 'loot' : null;
  if (r.kcPoints === 0) return null;
  return r.deaths ? 'points' : r.kcSource === 'any' && !r.synergy.on ? 'kills' : null;
}

export const MAX_LOOT_FLOOR = 100_000_000;
export const MAX_GP_PER_POINT = 100_000_000;
/** One drop's gp is never taken above this: far past any real haul, well short of a lie that wins. */
export const MAX_HAUL_GP = 2_000_000_000;
/** One item's quantity in a drop is never taken above this (a stack of runes is far under). */
export const MAX_HAUL_QTY = 100_000;

/**
 * The target that stands for every boss and raid (rushTargetList): not the skilling ones
 * (Wintertodt, Tempoross) and not Entry Mode raids.
 */
export const ANY_BOSS = 'Any boss';
export const isAnyBoss = (t: string) => t.trim().toLowerCase() === ANY_BOSS.toLowerCase();

const int = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback;

/** The targets as posted: names, trimmed, each once (by its lower case), at most MAX_RUSH_TARGETS. */
export function targetsFromInput(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    if (typeof t !== 'string') continue;
    const name = t.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
    if (out.length >= MAX_RUSH_TARGETS) break;
  }
  return out;
}

/**
 * The rules as posted or stored; anything missing is the default. `stored` reads back the carry a
 * switch to plugin only saved (lib/itemHuntDb rushCarry); a post never sets it.
 */
export function rushFromInput(raw: unknown, opts: { stored?: boolean } = {}): RushRules {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    kcPoints: int(body.kcPoints, 0, MAX_RUSH_POINTS, DEFAULT_RUSH.kcPoints),
    kcSource: body.kcSource === 'any' ? 'any' : 'plugin',
    deaths: body.deaths !== false,
    deathPoints: int(body.deathPoints, 0, MAX_RUSH_POINTS, DEFAULT_RUSH.deathPoints),
    floorZero: body.floorZero !== false,
    synergy: synergyFromInput(body.synergy),
    loot: lootFromInput(body.loot),
    targets: targetsFromInput(body.targets),
    ...(opts.stored ? carryFromInput(body.carry, body.carriedAt) : {}),
  };
}

function carryFromInput(raw: unknown, at: unknown): Pick<RushRules, 'carry' | 'carriedAt'> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  // A plain object (it goes to the settings page as is), built from entries so a name like
  // "constructor" or "__proto__" is just an own key; readers check Object.hasOwn (lib/itemHuntDb).
  const carry: Record<string, number> = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .slice(0, 2000)
      .filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0)
      .map(([k, v]) => [k.slice(0, 40), Math.min(1_000_000, Math.round(v))]),
  );
  return { carry, ...(typeof at === 'string' && at ? { carriedAt: at.slice(0, 40) } : {}) };
}

function lootFromInput(raw: unknown): RushLoot {
  const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_LOOT;
  return {
    on: l.on === true,
    mode: l.mode === 'floor' || l.mode === 'uniques' ? l.mode : 'all',
    floorGp: int(l.floorGp, 1, MAX_LOOT_FLOOR, d.floorGp),
    gpPerPoint: int(l.gpPerPoint, 1, MAX_GP_PER_POINT, d.gpPerPoint),
    reviewGp: int(l.reviewGp, 100_000, MAX_HAUL_GP, d.reviewGp),
  };
}

function synergyFromInput(raw: unknown): RushSynergy {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SYNERGY;
  // Stored before the flat mode existed: { perMate, max }.
  const legacy = s.mode === undefined && s.perMate !== undefined;
  return {
    on: s.on !== false,
    mode: s.mode === 'perMate' || legacy ? 'perMate' : 'flat',
    points: int(s.points ?? s.perMate, 0, MAX_SYNERGY, d.points),
    max: int(s.max, 0, MAX_SYNERGY, d.max),
  };
}

export interface RushTally {
  kc: number;
  deaths: number;
  /** Points from drops. */
  bonus: number;
  /** Clan Synergy points. */
  synergy: number;
  /** Points staff added or took off by hand. */
  adjust: number;
  total: number;
  /** What the kills are worth (kc x kcPoints). */
  kcPts: number;
  /** What the counted deaths took off (deaths x deathPoints). */
  deathPts: number;
  /** How many drops make up `bonus` (the ones worth points). */
  drops: number;
  /** Points the "never below 0" floor kept: deaths at 0 cost nothing. */
  floor: number;
  /** Plugin kills held back: more than the hiscores show yet (rushHiscoresCheck). */
  held?: number;
  /** Loot value scoring: the gp counted and the points it made. */
  lootGp?: number;
  lootPts?: number;
}

/** A target where the plugin's kills run ahead of the hiscores: what each says. */
export interface RushHeldRow {
  target: string;
  plugin: number;
  hiscores: number;
}

/**
 * "Plugin only" kills checked against the hiscores, target by target. `current` must be the hiscores'
 * own reading (never blended with the plugin's live push, which the same client controls). A kill the
 * hiscores do not show yet is held, not scored, until they catch up (they read every ~15 minutes);
 * what is still ahead when the rush ends never scores. A target the hiscores cannot vouch for here
 * (no start reading, no reading yet, or the player not listed there) holds everything: unverifiable,
 * shown to staff, never assumed. Targets the hiscores do not keep at all (Tormented Demons, an Entry
 * Mode) count as reported; their proof is the plugin's kill screenshots.
 */
export function rushHiscoresCheck(
  byTarget: Record<string, number> | null | undefined,
  keyOf: (target: string) => string | null,
  baseline: Record<string, number> | null | undefined,
  current: Record<string, number> | null | undefined,
): { scored: number; held: number; rows: RushHeldRow[] } {
  let scored = 0;
  let held = 0;
  const rows: RushHeldRow[] = [];
  for (const [target, n] of Object.entries(byTarget ?? {})) {
    if (typeof n !== 'number' || n <= 0) continue;
    const key = keyOf(target);
    if (!key) {
      scored += n;
      continue;
    }
    const start = baseline?.[key];
    const now = current?.[key];
    const gained = typeof start === 'number' && typeof now === 'number' && now > 0 ? Math.max(0, now - Math.max(0, start)) : 0;
    const ok = Math.min(n, gained);
    scored += ok;
    if (n > ok) {
      held += n - ok;
      rows.push({ target, plugin: n, hiscores: gained });
    }
  }
  return { scored, held, rows };
}

export function rushTotal(rules: RushRules, kc: number, deaths: number, bonus: number, synergy = 0, adjust = 0, events?: RushEvent[], drops = 0, lootGp = 0): RushTally {
  const counted = rules.deaths ? deaths : 0;
  const team = rules.synergy.on ? synergy : 0;
  const lootOn = rules.loot?.on === true;
  const lootPts = lootOn ? lootPoints(rules.loot, lootGp) : 0;
  const raw = kc * rules.kcPoints + bonus + team + lootPts + adjust - counted * rules.deathPoints;
  // "Never below 0" is played in order when the times are known: a death at 0 costs nothing, and the
  // next kill counts in full. Staff adjustments land last.
  const total = !rules.floorZero ? raw : events ? Math.max(0, rushInOrder(events.filter((e) => rules.deaths || e.kind !== 'death')) + adjust) : Math.max(0, raw);
  const tally: RushTally = { kc, deaths: counted, bonus, synergy: team, adjust, total, kcPts: kc * rules.kcPoints, deathPts: counted * rules.deathPoints, drops, floor: Math.max(0, total - raw) };
  return lootOn ? { ...tally, lootGp: Math.max(0, lootGp), lootPts } : tally;
}

// ── Loot value ────────────────────────────────────────────────────────────────────────────────

/** Points for this much loot: whole points only, one per `gpPerPoint`. */
export function lootPoints(loot: Pick<RushLoot, 'gpPerPoint'>, gp: number): number {
  return gp > 0 ? Math.floor(gp / Math.max(1, loot.gpPerPoint)) : 0;
}

/** One drop as stored: what the client priced it at, and its items [id, quantity] when it sent them. */
export interface RushHaul {
  gp: number;
  items?: [number, number][] | null;
}

/**
 * What one drop is worth to the rush, in gp. With its items, each is priced here (`price`, the market
 * when the rush began; an item with no price is worth nothing), so every entrant is judged on the same
 * numbers; 'floor' keeps only the stacks worth at least `floorGp`. Without them (an older plugin) only
 * 'all' can use the client's own total; 'floor' cannot see the stacks, so it counts nothing.
 * 'uniques' scores the rows instead (rushRowGp), never a drop's whole loot.
 */
export function rushHaulGp(loot: RushLoot, haul: RushHaul, price: (id: number) => number | undefined): number {
  if (!loot.on || loot.mode === 'uniques') return 0;
  const items = haul.items ?? null;
  let gp = 0;
  if (items && items.length > 0) {
    for (const [id, qty] of items) {
      const each = price(id) ?? 0;
      const stack = each > 0 && qty > 0 ? each * Math.min(qty, MAX_HAUL_QTY) : 0;
      if (loot.mode === 'floor' && stack < loot.floorGp) continue;
      gp += stack;
    }
  } else if (loot.mode === 'all') {
    gp = Number.isFinite(haul.gp) ? haul.gp : 0;
  }
  return Math.min(MAX_HAUL_GP, Math.max(0, Math.round(gp)));
}

/** 'uniques': one listed drop's gp: the host's own figure for the row, else its price times the quantity. */
export function rushRowGp(rowGp: number | undefined, price: number | undefined, quantity: number): number {
  const each = rowGp != null ? Math.max(0, rowGp) : price && price > 0 ? price : 0;
  return Math.min(MAX_HAUL_GP, each * Math.min(MAX_HAUL_QTY, Math.max(1, quantity)));
}

/**
 * The loot as scoring moments: each drop adds the whole points its gp completes, counted on the running
 * total, so 60k + 60k at 100k a point is one point on the second drop, never none.
 */
export function lootEvents(loot: Pick<RushLoot, 'gpPerPoint'>, hauls: readonly [number, number][]): RushEvent[] {
  let sum = 0;
  const out: RushEvent[] = [];
  for (const [at, gp] of [...hauls].sort((a, b) => a[0] - b[0])) {
    if (!(gp > 0)) continue;
    const before = lootPoints(loot, sum);
    sum += gp;
    const pts = lootPoints(loot, sum) - before;
    if (pts > 0) out.push({ at, pts, kind: 'loot' });
  }
  return out;
}

/** One scoring moment of a rush, signed: a kill, a drop, Clan Synergy, a death. */
export interface RushEvent {
  at: number;
  pts: number;
  kind: 'kill' | 'drop' | 'synergy' | 'death' | 'loot';
}

/** The score played forward in time, never below 0 at any step; at one moment, gains before losses. */
export function rushInOrder(events: RushEvent[]): number {
  let total = 0;
  for (const e of [...events].sort((a, b) => a.at - b.at || b.pts - a.pts)) total = Math.max(0, total + e.pts);
  return total;
}

const synergyLive = (s: RushSynergy) => s.on && s.points > 0 && (s.mode === 'flat' || s.max > 0);

// ── Clan Synergy ──────────────────────────────────────────────────────────────────────────────

/**
 * Two entrants' plugins reporting a kill of the same group target this close together killed it
 * together: the kill lands for the whole party on one tick, and the reports go out within seconds.
 */
export const SYNERGY_WINDOW_MS = 20_000;
/** Group kills kept per entrant. */
export const MAX_GROUP_KILLS = 3000;

/**
 * Clan Synergy points per entrant (by the key given), from each entrant's kills at the group
 * targets ([target, atMs], the caller records only those).
 *
 * One target's kills are grouped: each group starts at its earliest kill and takes the others within
 * SYNERGY_WINDOW_MS of it, one per entrant. A group of n >= 2 gives each of them `points` ('flat'),
 * or min(max, (n - 1) x points) ('perMate').
 */
/** One kill clanmates finished together: the target, when the first of them finished, and who. */
export interface TogetherRun {
  target: string;
  at: number;
  who: string[];
}

/**
 * The kills entrants finished together: the same target within SYNERGY_WINDOW_MS of the first of
 * them, two or more people. Oldest first. What Clan Synergy pays for, and what the feed shows.
 */
export function togetherRuns(kills: Map<string, [string, number][]>): TogetherRun[] {
  const byTarget = new Map<string, { target: string; who: string; at: number }[]>();
  for (const [who, list] of kills) {
    for (const [target, at] of oneRaidEach(list)) {
      if (typeof target !== 'string' || !Number.isFinite(at)) continue;
      const key = target.toLowerCase();
      const arr = byTarget.get(key) ?? [];
      arr.push({ target, who, at });
      byTarget.set(key, arr);
    }
  }
  const out: TogetherRun[] = [];
  for (const finishes of byTarget.values()) {
    finishes.sort((a, b) => a.at - b.at);
    let i = 0;
    while (i < finishes.length) {
      const start = finishes[i].at;
      const group: string[] = [];
      let j = i;
      while (j < finishes.length && finishes[j].at - start <= SYNERGY_WINDOW_MS) {
        if (!group.includes(finishes[j].who)) group.push(finishes[j].who);
        j++;
      }
      if (group.length >= 2) out.push({ target: finishes[i].target, at: start, who: group });
      i = j;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * One raid reaches the site twice: its completion line names the mode ("Tombs of Amascut: Expert
 * Mode") and its chest's loot, half a minute later, only the raid ("Tombs of Amascut"). No raid is
 * done in under this, so a second kill in the same raid this soon after the first is that same run.
 */
export const RAID_ONE_RUN_MS = 3 * 60_000;

/** The raid a target belongs to, whatever its mode (Entry Mode included), or null. */
const raidBase = (target: string) => raidOfTarget(target)?.replace(/-entry$/, '') ?? null;

/** Is this kill the same raid run as one already in the list (the first report stands)? */
export function isRaidRepeat(list: readonly [string, number][], target: string, at: number): boolean {
  const raid = raidBase(target);
  if (raid == null) return false;
  return list.some(([t, when]) => typeof t === 'string' && Number.isFinite(when) && Math.abs(at - when) <= RAID_ONE_RUN_MS && raidBase(t) === raid);
}

/** One entrant's group kills with each raid run once, oldest first: the first report of a run is kept. */
export function oneRaidEach(list: readonly [string, number][]): [string, number][] {
  const out: [string, number][] = [];
  for (const k of [...list].filter(([t, at]) => typeof t === 'string' && Number.isFinite(at)).sort((a, b) => a[1] - b[1])) {
    if (!isRaidRepeat(out, k[0], k[1])) out.push(k);
  }
  return out;
}

export function rushSynergy(rules: Pick<RushRules, 'synergy'>, kills: Map<string, [string, number][]>): Map<string, number> {
  const out = new Map<string, number>();
  const s = rules.synergy;
  if (!synergyLive(s)) return out;
  for (const run of togetherRuns(kills)) {
    const each = s.mode === 'flat' ? s.points : Math.min(s.max, (run.who.length - 1) * s.points);
    for (const who of run.who) out.set(who, (out.get(who) ?? 0) + each);
  }
  return out;
}

const pts = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`;

function synergyWords(s: RushSynergy): string {
  return s.mode === 'flat' ? `+${pts(s.points)} a kill done together` : `+${pts(s.points)} per clanmate with you, up to +${s.max} a kill`;
}

/** "1 kill = 1 pt, each death -1, plugin kills only": the rules on one line. */
export function rushRulesWords(rules: RushRules): string {
  const parts = [`1 kill = ${pts(rules.kcPoints)}`];
  parts.push(rules.deaths && rules.deathPoints > 0 ? `each death -${rules.deathPoints}` : 'deaths cost nothing');
  parts.push(rules.kcSource === 'plugin' ? 'plugin kills only' : 'every kill counts');
  if (synergyLive(rules.synergy)) parts.push(`Clan Synergy ${synergyWords(rules.synergy)}`);
  if (rules.loot?.on) parts.push(lootRuleWords(rules.loot));
  return parts.join(', ');
}

/** A gp figure the short way: 950, 12.5k, 1.2m, 3.4b. */
export function gpShort(gp: number): string {
  const a = Math.abs(gp);
  const f = (n: number, u: string) => `${Number(n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0))}${u}`;
  return a >= 1e9 ? f(gp / 1e9, 'b') : a >= 1e6 ? f(gp / 1e6, 'm') : a >= 1e3 ? f(gp / 1e3, 'k') : String(Math.round(gp));
}

/** "1 pt per 100k loot (stacks of 50k or more)": the loot rule on one line. */
export function lootRuleWords(loot: RushLoot): string {
  const what = loot.mode === 'uniques' ? 'unique drops' : 'loot';
  const head = `1 pt per ${gpShort(loot.gpPerPoint)} of ${what}`;
  return loot.mode === 'floor' ? `${head} (stacks of ${gpShort(loot.floorGp)} or more)` : head;
}

// ── Raids, mode by mode ──────────────────────────────────────────────────────────────────────

/**
 * Every raid mode as the game names it in its completion line (the name a kill fact carries), with
 * the raid it is in (the plugin's death raid tag). Entry Mode is its own target: the hiscores do not
 * keep it, so only the plugin can count it.
 */
export const RUSH_RAID_TARGETS: readonly { name: string; raid: 'cox' | 'tob' | 'tob-entry' | 'toa' | 'toa-entry'; group: true }[] = [
  { name: 'Chambers of Xeric', raid: 'cox', group: true },
  { name: 'Chambers of Xeric Challenge Mode', raid: 'cox', group: true },
  { name: 'Theatre of Blood: Entry Mode', raid: 'tob-entry', group: true },
  { name: 'Theatre of Blood', raid: 'tob', group: true },
  { name: 'Theatre of Blood: Hard Mode', raid: 'tob', group: true },
  { name: 'Tombs of Amascut: Entry Mode', raid: 'toa-entry', group: true },
  { name: 'Tombs of Amascut', raid: 'toa', group: true },
  { name: 'Tombs of Amascut: Expert Mode', raid: 'toa', group: true },
];

/** The short names the standings use for the raid modes ("CoX: CM", "ToA: Expert"). */
const RAID_SHORT: Record<string, string> = {
  'chambers of xeric': 'CoX',
  'chambers of xeric challenge mode': 'CoX: CM',
  'theatre of blood entry mode': 'ToB: Entry',
  'theatre of blood': 'ToB',
  'theatre of blood hard mode': 'ToB: HM',
  'tombs of amascut entry mode': 'ToA: Entry',
  'tombs of amascut': 'ToA',
  'tombs of amascut expert mode': 'ToA: Expert',
};

/** A target as a short label: a raid mode by its short name, anything else as it is. */
export function rushTargetShort(target: string): string {
  return RAID_SHORT[plain(target)] ?? target.trim();
}

/**
 * The targets as one short line, each once: "CoX, CoX: CM, ToB, ToA and 3 more". Names are added
 * while the line stays within `maxChars` (the share card has one line for it); the rest are counted.
 */
export function rushTargetsLine(targets: readonly string[], maxChars = 44): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const t of targets) {
    const s = rushTargetShort(t);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    names.push(s);
  }
  for (let n = names.length; n > 0; n--) {
    const rest = names.length - n;
    const head = names.slice(0, n).join(', ');
    const line = rest > 0 ? `${head} and ${rest} more` : head;
    if (line.length <= maxChars || n === 1) return line;
  }
  return '';
}

/**
 * Where Clan Synergy counts besides the raids: the bosses people fight in a group, by hiscores key.
 * Never one that can only be fought alone (Phosani's Nightmare, Vorkath, Zulrah, the Inferno…): two
 * clanmates finishing one at the same moment were not together.
 */
export const GROUP_BOSS_KEYS: ReadonlySet<string> = new Set([
  'chambersOfXeric', 'chambersOfXericChallengeMode', 'theatreOfBlood', 'theatreOfBloodHardMode', 'tombsOfAmascut', 'tombsOfAmascutExpertMode',
  'generalGraardor', 'commanderZilyana', 'kreeArra', 'krilTsutsaroth', 'nex',
  'nightmare', 'corporealBeast', 'dagannothPrime', 'dagannothRex', 'dagannothSupreme', 'kalphiteQueen',
  'hueycoatl', 'royalTitans', 'yama', 'callisto', 'venenatis', 'vetion', 'scurrius',
]);

/** Does Clan Synergy count at this target? Every raid mode, and the group bosses (`bossKey`: its hiscores key, if any). */
export function isGroupTarget(target: string, bossKey: string | null): boolean {
  return raidOfTarget(target) != null || (bossKey != null && GROUP_BOSS_KEYS.has(bossKey));
}

/** The hiscores' short labels for the raid modes (lib/constants BOSSES): a rush made before targets were named carries these. */
const RAID_LABELS: Record<string, string> = { 'cox cm': 'cox', 'tob hm': 'tob', 'toa expert': 'toa' };
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The raid a target is a mode of, or null. */
export function raidOfTarget(target: string): string | null {
  const t = plain(target);
  return RUSH_RAID_TARGETS.find((r) => plain(r.name) === t)?.raid ?? RAID_LABELS[t] ?? null;
}

/**
 * Does a drop from this raid mode score in a rush over these targets? An Entry Mode chest only when
 * that raid's Entry Mode is a target: Entry ToB's vials of blood do not count in a normal ToB rush.
 * Anything else (another mode, no raid, an older client that did not say) is up to the drop's row.
 */
export function rushTakesRaidMode(targets: readonly string[], raid: string | null | undefined, mode: string | null | undefined): boolean {
  if (mode !== 'entry' || !raid) return true;
  return targets.some((t) => raidOfTarget(t) === `${raid}-entry`);
}

/** Two death reports this close together are the same death sent twice. */
export const RUSH_SAME_DEATH_MS = 20_000;

/** One rule as the side panel shows it: what, what it is worth, and a few words more when they help. */
export interface RushRuleRow {
  k: string;
  v: string;
  note?: string;
}

/**
 * The rules as the side panel spells them out: one short row each, so nobody has to open the site to
 * know what scores. Kills, deaths, Clan Synergy, drops, whose kills, the floor.
 */
export function rushRuleLines(rules: RushRules): RushRuleRow[] {
  const s = rules.synergy;
  const rows: RushRuleRow[] = [{ k: 'Kill', v: `+${pts(rules.kcPoints)}` }];
  rows.push(rules.deaths && rules.deathPoints > 0 ? { k: 'Death', v: `-${pts(rules.deathPoints)}`, note: 'Puzzles and mechanics count too.' } : { k: 'Death', v: 'free' });
  if (synergyLive(s)) {
    rows.push({
      k: 'Together',
      v: s.mode === 'flat' ? `+${pts(s.points)}` : `+${pts(s.points)} a mate`,
      note: `Killing with other entrants${s.mode === 'perMate' ? `, up to +${s.max}` : ''}. Raids and group bosses, everyone on the plugin.`,
    });
  }
  rows.push({ k: 'Drops', v: 'listed below' });
  if (rules.loot?.on) {
    const l = rules.loot;
    rows.push({
      k: 'Loot',
      v: `+1 per ${gpShort(l.gpPerPoint)}`,
      note:
        l.mode === 'uniques'
          ? 'The listed drops at their price, as the rush began.'
          : l.mode === 'floor'
            ? `Stacks worth ${gpShort(l.floorGp)} or more, priced as the rush began. Plugin on.`
            : 'Every drop at its price, as the rush began. Plugin on.',
    });
  }
  rows.push(rules.kcSource === 'plugin' ? { k: 'Kills', v: 'plugin only', note: rules.carriedAt ? 'Plugin off, or another client: they do not count. Kills before the switch to plugin only are kept.' : 'Plugin off, or another client: they do not count.' } : { k: 'Kills', v: 'all count', note: 'Hiscores too.' });
  if (rules.floorZero) rows.push({ k: 'Score', v: 'never below 0' });
  return rows;
}

/** "1/50", "1/25,000" */
export function rarityWords(n: number): string {
  return `1/${Math.round(n).toLocaleString('en-US')}`;
}

/** Kills the hiscores cannot vouch for: a screenshot of the 1st at a target and of every this-many-th after. */
export const RUSH_KILL_PROOF_EVERY = 25;

/** The kill number in (before, after] that wants a screenshot (1, 25, 50…), the latest if several; else null. */
export function rushKillProofAt(before: number, after: number): number | null {
  if (after <= before) return null;
  const step = Math.floor(after / RUSH_KILL_PROOF_EVERY) * RUSH_KILL_PROOF_EVERY;
  if (step > before && step > 0) return step;
  return before < 1 && after >= 1 ? 1 : null;
}
