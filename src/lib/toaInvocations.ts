/**
 * Tombs of Amascut invocation rules on a tile (lib/tileConditions `toaInvos`), judged on the site from
 * what the plugin read off the party's Invocations tab.
 *
 * The plugin sends, on a ToA clear and on kills and loot inside ToA, the encounter's
 *  - `i`:  the invocation names it last saw switched on (exact in-game names), absent = never seen;
 *  - `il`: the raid level the board showed at that read;
 *  - `l0`: the raid level when the raid was entered.
 * The fact's own `lvl` is the level at the chest or kill: a missed timer invocation lowers it below l0.
 *
 * A read is CONFIRMED only when il === l0: the set seen adds up to the level the raid actually started
 * at. Otherwise the leader changed something after the last look (or nobody looked), and the run is
 * "not confirmed": refused unless the tile allows it. The names and levels below are the wiki's table.
 *
 * Pure: no database, so the tile editor, the facts judging and the tests import it freely.
 */

export interface Invocation {
  name: string;
  /** What it adds to the raid level. */
  level: number;
  group: string;
}

/** Groups in the order the game's Invocations tab lists them; `one` = only one of the group can be on. */
export const INVOCATION_GROUPS: { name: string; one?: boolean; items: [string, number][] }[] = [
  { name: 'Attempts', one: true, items: [['Try Again', 5], ['Persistence', 10], ['Softcore Run', 15], ['Hardcore Run', 25]] },
  { name: 'Time limit', one: true, items: [['Walk for It', 10], ['Jog for It', 15], ['Run for It', 20], ['Sprint for It', 25]] },
  { name: 'Helpful spirit', one: true, items: [['Need Some Help?', 15], ['Need Less Help?', 25], ['No Help Needed', 40]] },
  { name: 'Paths', items: [['Walk the Path', 50]] },
  { name: 'Path level', one: true, items: [['Pathseeker', 15], ['Pathfinder', 40], ['Pathmaster', 50]] },
  { name: 'Prayer', items: [['Quiet Prayers', 20], ['Deadly Prayers', 20]] },
  { name: 'Restoration', items: [['On a Diet', 15], ['Dehydration', 30], ['Overly Draining', 15]] },
  { name: 'Kephri', items: [['Lively Larvae', 5], ['More Overlords', 15], ['Blowing Mud', 10], ['Medic!', 15], ['Aerial Assault', 10]] },
  { name: 'Zebak', items: [['Not Just a Head', 15], ['Arterial Spray', 10], ['Blood Thinners', 5], ['Upset Stomach', 15]] },
  { name: 'Akkha', items: [['Double Trouble', 20], ['Keep Back', 10], ['Stay Vigilant', 15], ['Feeling Special?', 20]] },
  { name: 'Ba-Ba', items: [['Mind the Gap!', 10], ['Gotta Have Faith', 10], ['Jungle Japes', 5], ['Shaking Things Up', 10], ['Boulderdash', 10]] },
  { name: 'The Wardens', items: [['Ancient Haste', 10], ['Acceleration', 10], ['Penetration', 10], ['Overclocked', 10], ['Overclocked 2', 10], ['Insanity', 50]] },
];

export const INVOCATIONS: Invocation[] = INVOCATION_GROUPS.flatMap((g) => g.items.map(([name, level]) => ({ name, level, group: g.name })));
const BY_KEY = new Map(INVOCATIONS.map((i) => [i.name.toLowerCase(), i]));

/** The timer invocations: a missed one lowers the raid level, which is how a failed timer shows. */
export const TIMER_INVOCATIONS = ['Walk for It', 'Jog for It', 'Run for It', 'Sprint for It'];

/** The exact in-game name for a name in any case, or null when it isn't an invocation. */
export function invocationName(raw: string): string | null {
  return BY_KEY.get(raw.trim().toLowerCase())?.name ?? null;
}

/** A tile's invocation rule. `unconfirmed: 'allow'` counts a run whose read isn't confirmed (default: refused). */
export interface InvocationRule {
  need?: string[];
  avoid?: string[];
  unconfirmed?: 'allow';
}

/**
 * What the plugin read (the encounter's i / il / l0), and from a current plugin also when (lib/toaPartyReads):
 *  - `ia`: seconds between the last look at the tab and entering the raid; present only with a read;
 *  - `e0`: the entry time, unix seconds; every current plugin sends it, an older one never does;
 *  - `pt`: the in-game names seen in the raid instance (the party), up to 8, maybe the player too.
 */
export interface InvocationRead {
  i?: string[];
  il?: number;
  l0?: number;
  ia?: number;
  e0?: number;
  pt?: string[];
}

export function hasInvocationRule(r: InvocationRule | null | undefined): r is InvocationRule {
  return !!r && !!(r.need?.length || r.avoid?.length);
}

/** Keep only known names (in their exact spelling); null when nothing is asked. */
export function normalizeInvocationRule(raw: unknown): InvocationRule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const names = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map(invocationName).filter((x): x is string => !!x))] : [];
  const need = names(r.need);
  const avoid = names(r.avoid).filter((n) => !need.includes(n));
  if (!need.length && !avoid.length) return null;
  return { ...(need.length ? { need } : {}), ...(avoid.length ? { avoid } : {}), ...(r.unconfirmed === 'allow' ? { unconfirmed: 'allow' as const } : {}) };
}

/** Why a rule can't be met (two of a one-only group, or a name both needed and avoided), or null. */
export function invocationRuleError(rule: InvocationRule | null | undefined): string | null {
  if (!rule) return null;
  const both = (rule.need ?? []).find((n) => (rule.avoid ?? []).includes(n));
  if (both) return `${both} can't be both a must have and a must avoid.`;
  for (const g of INVOCATION_GROUPS) {
    if (!g.one) continue;
    const picked = (rule.need ?? []).filter((n) => g.items.some(([x]) => x === n));
    if (picked.length > 1) return `${picked[0]} and ${picked[1]} can't both be on: only one ${g.name.toLowerCase()} invocation can be.`;
  }
  return null;
}

/** The read from a fact's raw `enc`; null when it carries none of the fields. Never throws. */
export function parseInvocationRead(raw: unknown): InvocationRead | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const lvl = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000 ? (v as number) : undefined);
  const i = Array.isArray(r.i) ? r.i.filter((x): x is string => typeof x === 'string' && x.length <= 64).slice(0, 80) : undefined;
  const il = lvl(r.il);
  const l0 = lvl(r.l0);
  if (i == null && il == null && l0 == null) return null;
  // When the read was made (lib/toaPartyReads): a day at most before entering, a sane unix time.
  const ia = Number.isInteger(r.ia) && (r.ia as number) >= 0 && (r.ia as number) <= 86_400 ? (r.ia as number) : undefined;
  const e0 = Number.isInteger(r.e0) && (r.e0 as number) >= 1_500_000_000 && (r.e0 as number) <= 4_000_000_000 ? (r.e0 as number) : undefined;
  const pt = Array.isArray(r.pt) ? r.pt.filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 32).slice(0, 8) : undefined;
  return {
    ...(i ? { i } : {}),
    ...(il != null ? { il } : {}),
    ...(l0 != null ? { l0 } : {}),
    ...(ia != null ? { ia } : {}),
    ...(e0 != null ? { e0 } : {}),
    ...(pt ? { pt } : {}),
  };
}

/** The raid level a set of names adds up to, or null when a name isn't in the table (it can't be checked). */
export function invocationsLevel(names: string[]): number | null {
  let sum = 0;
  for (const n of names) {
    const inv = BY_KEY.get(n.trim().toLowerCase());
    if (!inv) return null;
    sum += inv.level;
  }
  return sum;
}

/** Is the read confirmed, and if not, why (plain words, after "Invocations not confirmed: "). */
export function invocationConfirmation(read: InvocationRead | null | undefined): { ok: true } | { ok: false; why: string } {
  if (!read?.i) return { ok: false, why: "nobody with the plugin had the party's Invocations tab open" };
  if (read.l0 == null) return { ok: false, why: "the raid's starting level wasn't seen" };
  if (read.il == null) return { ok: false, why: "the board's raid level wasn't seen" };
  if (read.il !== read.l0) return { ok: false, why: `the last set seen adds up to ${read.il}, the raid started at ${read.l0}` };
  const sum = invocationsLevel(read.i);
  if (sum != null && sum !== read.il) return { ok: false, why: `the invocations seen add up to ${sum}, the board showed ${read.il}` };
  return { ok: true };
}

/**
 * One run against a tile's rule. `lvl` is the fact's level at the chest or kill (absent = not seen).
 * Every broken rule is said; a refusal's words are ready for a "Not counted: <tile>: <why>." line.
 */
export function judgeInvocations(rule: InvocationRule | null | undefined, read: InvocationRead | null | undefined, lvl: number | null | undefined): { ok: true } | { ok: false; why: string } {
  if (!hasInvocationRule(rule)) return { ok: true };
  const allow = rule.unconfirmed === 'allow';
  const confirmed = invocationConfirmation(read);
  if (!confirmed.ok && !allow) return { ok: false, why: `Invocations not confirmed: ${confirmed.why}` };
  // Allowed unconfirmed: the last set seen is trusted; no set at all has nothing to judge.
  if (!read?.i) return { ok: true };
  const on = new Set(read.i.map((n) => n.trim().toLowerCase()));
  const why: string[] = [];
  for (const n of rule.need ?? []) if (!on.has(n.toLowerCase())) why.push(`${n} was not on`);
  for (const n of rule.avoid ?? []) if (on.has(n.toLowerCase())) why.push(`${n} was on`);
  const timer = (rule.need ?? []).some((n) => TIMER_INVOCATIONS.includes(n));
  if (timer && why.length === 0) {
    if (lvl != null && read.l0 != null) {
      if (lvl < read.l0) why.push(`the timer failed: the raid ended at ${lvl} instead of ${read.l0}`);
    } else if (!allow) {
      why.push("the raid level wasn't seen, so the timer couldn't be checked");
    }
  }
  return why.length ? { ok: false, why: why.join(', ') } : { ok: true };
}

/** The rule as a short phrase ("with Walk the Path, Insanity; without Overly Draining"), or ''. */
export function invocationRuleSentence(rule: InvocationRule | null | undefined): string {
  if (!hasInvocationRule(rule)) return '';
  const parts: string[] = [];
  if (rule.need?.length) parts.push(`with ${rule.need.join(', ')}`);
  if (rule.avoid?.length) parts.push(`without ${rule.avoid.join(', ')}`);
  return `ToA invocations ${parts.join('; ')}`;
}

/** The hint the editor shows under the picker. */
export const INVOCATIONS_BEST_EFFORT =
  "Someone in the party with the plugin needs the Invocations tab open in the 2 minutes before entering the raid, or the run is 'not confirmed'.";
