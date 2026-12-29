/**
 * The tile editor's competitive box (components/tile-creator/CompeteFields), the pure part: what a
 * tile's content is (for lib/competeScore factorsFor), rates in the units a host thinks in, the
 * quick-start templates, and the two sample runs the "Try it" preview scores. No database.
 */
import { COMPETE_LABEL, type CompeteMeasure } from '@/lib/competeRules';
import { PRESETS, type RunFacts, type ScoreRule, type Tie, TIES, factorsFor, scoreRuleSentence } from '@/lib/competeScore';
import { type GearRules, gearRulesSentence } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';
import { clockWords, isRunId, raidOffers, type RaidPick, type TileConditions } from '@/lib/tileConditions';
import type { RaidId } from '@/lib/tileCreatorConfig';

export type CompeteKind = 'kill' | 'timed' | 'raid';

export interface CompeteContent {
  raid?: RaidId | null;
  group?: boolean;
  challenge?: boolean;
}

/** A timed activity's raid, from its name ("Theatre of Blood: Hard Mode" = ToB, challenge). */
export function activityRaid(activity: string | null | undefined): CompeteContent {
  const a = (activity ?? '').toLowerCase();
  if (a.includes('chambers of xeric')) return { raid: 'cox', challenge: a.includes('challenge') };
  if (a.includes('theatre of blood')) return { raid: 'tob', challenge: a.includes('hard') };
  if (a.includes('tombs of amascut')) return { raid: 'toa', challenge: false };
  if (a.includes('fractured archive')) return { raid: 'tfa', challenge: false };
  return { raid: null, challenge: false };
}

/**
 * What the tile is fought in: a raid tile's first pick (challenge when any pick is CoX CM or ToB HM),
 * a timed tile's activity, and a kill tile is taken as a group fight (team gear and size make sense).
 */
export function contentFor(kind: CompeteKind, conditions: TileConditions | null | undefined, timedActivity?: string | null): CompeteContent {
  if (kind === 'raid') {
    const picks = conditions?.raids ?? [];
    return { raid: picks[0]?.raid ?? null, group: !picks.every((p) => isRunId(p.raid)), challenge: picks.some((p) => raidOffers(p.raid, p.modes ?? []).challenge) };
  }
  if (kind === 'timed') {
    const c = activityRaid(timedActivity);
    return { ...c, group: !!c.raid };
  }
  return { raid: null, group: true, challenge: false };
}

/**
 * The box's "Reads as" sentence: who wins and the limits ("Fastest wins. Limits: no food."). The tile
 * creator's confirm step says the same words.
 */
export function competeReadsAs(compete: CompeteMeasure | null, scoring: ScoreRule | null | undefined, gear: GearRules | null | undefined, content: CompeteContent): string {
  const lead = compete === 'score' ? `Lowest score wins: ${scoreRuleSentence(fitRule(scoring ?? {}, factorsFor(content)))}` : compete ? `${COMPETE_LABEL[compete]} wins` : 'First to finish';
  const limits = gearRulesSentence(gear, formatGp);
  return `${lead}${limits ? `. Limits: ${limits}.` : '.'}`;
}

// ─── Rates in human units ───────────────────────────────────────────────────────────────────

/** "1:30" = 90, "1:02:03" = 3723, "45" or "45s" = 45, "0.5" = 0.5; blank = 0; anything else null. */
export function parseDuration(text: string): number | null {
  const t = text.trim().replace(/s$/i, '').trim();
  if (t === '') return 0;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const m = /^(?:(\d+):)?(\d+):(\d{1,2})$/.exec(t);
  if (!m) return null;
  const [, h, mm, ss] = m;
  if (Number(ss) >= 60) return null;
  return Number(h ?? 0) * 3600 + Number(mm) * 60 + Number(ss);
}

type RateKey = 'gear' | 'team' | 'heal' | 'pots' | 'deaths' | 'level' | 'scale' | 'size' | 'under';

/** The stored rate (seconds per unit; gear per 1m gp) as the box shows it: gear as time per 100m. */
export function rateToInput(key: RateKey, stored: number | undefined): string {
  if (!stored) return '';
  if (key === 'gear' || key === 'team') return clockWords(Math.round(stored * 100));
  if (key === 'under') return String(stored);
  return stored >= 60 && Number.isInteger(stored) ? clockWords(stored) : String(stored);
}

/** What the host typed, as the stored rate; null when it can't be read. Gear: per 100m to per 1m. */
export function inputToRate(key: RateKey, text: string): number | null {
  const s = parseDuration(text);
  if (s == null) return null;
  return key === 'gear' || key === 'team' ? s / 100 : s;
}

/** The weighed factors kept to those that fit the content (a preset's deaths on a non-raid tile go). */
export function fitRule(rule: ScoreRule, factors: (keyof ScoreRule)[]): ScoreRule {
  const out: ScoreRule = { ...rule };
  for (const k of ['gear', 'team', 'heal', 'pots', 'deaths', 'level', 'scale', 'size', 'under'] as const) if (!factors.includes(k)) delete out[k];
  if (!out.level) delete out.levelFrom;
  if (!out.size) delete out.sizeFrom;
  if (out.ties && !factors.includes('deaths')) out.ties = out.ties.filter((t) => t !== 'deaths');
  return out;
}

/** The tie-break order with "first" last, always there. */
export function tieOrder(ties: Tie[] | undefined): Tie[] {
  const mid = (ties ?? ['gear']).filter((t) => t !== 'first');
  return [...new Set(mid), 'first'];
}

/** Every tie-break a tile can use, the host's on ones first in their order, then the rest (off). */
export function tieChoices(ties: Tie[] | undefined, withDeaths: boolean): { tie: Tie; on: boolean }[] {
  const on = tieOrder(ties).filter((t) => t !== 'first' && (withDeaths || t !== 'deaths'));
  const off = TIES.filter((t) => t !== 'first' && !on.includes(t) && (withDeaths || t !== 'deaths'));
  return [...on.map((tie) => ({ tie, on: true })), ...off.map((tie) => ({ tie, on: false }))];
}

/** Which preset a rule is, or 'custom'. */
export function presetOf(rule: ScoreRule | null | undefined, factors: (keyof ScoreRule)[]): string {
  if (!rule) return 'custom';
  const key = (r: ScoreRule) => JSON.stringify(Object.entries(fitRule(r, factors)).filter(([, v]) => v != null).sort(([a], [b]) => a.localeCompare(b)));
  return Object.keys(PRESETS).find((p) => key(PRESETS[p].rule) === key(rule)) ?? 'custom';
}

// ─── Try it ──────────────────────────────────────────────────────────────────────────────────

/**
 * Two runs that show the rule's trade: an expensive fast one and a cheap slow one, each with what the
 * rule weighs (more supplies and a death on the cheap run, the raid level and party where they count).
 */
export function sampleRuns(rule: ScoreRule, content: CompeteContent): { label: string; facts: RunFacts }[] {
  const from = rule.levelFrom ?? 300;
  const sizeFrom = rule.sizeFrom ?? 4;
  const target = content.challenge ? (content.raid === 'tob' ? 1800 : 2700) : null;
  const a: RunFacts = { sec: target ? target - 300 : 1200, gp: 500e6, teamGp: 1.5e9, heal: 2, pots: 4, deaths: 0, lvl: from + 100, party: sizeFrom, scale: sizeFrom, target };
  const b: RunFacts = { sec: target ? target - 60 : 1500, gp: 10e6, teamGp: 30e6, heal: 8, pots: 10, deaths: 1, lvl: from, party: Math.max(1, sizeFrom - 1), scale: sizeFrom + 1, target };
  const words = (f: RunFacts) => {
    const bits: string[] = [];
    if (rule.time !== false) bits.push(clockWords(f.sec ?? 0));
    if (rule.gear || !rule.team) bits.push(`${gpShort(f.gp ?? 0)} gear`);
    if (rule.team) bits.push(`${gpShort(f.teamGp ?? 0)} team gear`);
    if (rule.heal) bits.push(`${f.heal} bites or sips`);
    if (rule.pots) bits.push(`${f.pots} doses`);
    if (rule.deaths) bits.push(`${f.deaths} ${f.deaths === 1 ? 'death' : 'deaths'}`);
    if (rule.level) bits.push(`level ${f.lvl}`);
    if (rule.scale) bits.push(`scaled ${f.party}+${(f.scale ?? 0) - (f.party ?? 0)}`);
    if (rule.size && !rule.scale) bits.push(`${f.party} ${f.party === 1 ? 'player' : 'players'}`);
    return bits.join(', ');
  };
  return [
    { label: words(a), facts: a },
    { label: words(b), facts: b },
  ];
}

function gpShort(gp: number): string {
  const m = gp / 1e6;
  return m >= 1000 ? `${m / 1000}b` : `${m}m`;
}

// ─── Quick start ─────────────────────────────────────────────────────────────────────────────

export interface CompeteTemplate {
  key: string;
  label: string;
  kind: CompeteKind;
  measure: CompeteMeasure;
  scoring?: ScoreRule;
  gear: GearRules;
  /** A raid tile's pick, set with the template. */
  pick?: RaidPick;
  /** What the host still sets by hand (a kill tile's boss, a timed tile's activity). */
  note?: string;
}

export const TEMPLATES: CompeteTemplate[] = [
  { key: 'toa-solo-cheapest', label: 'Solo ToA 300, cheapest gear', kind: 'raid', measure: 'cheapest', gear: {}, pick: { raid: 'toa', toa: { min: 300, entry: false }, party: { op: 'eq', n: 1 } } },
  { key: 'toa-budget', label: 'Speed on a budget: ToA 500, 4-man', kind: 'raid', measure: 'score', scoring: PRESETS.budget.rule, gear: {}, pick: { raid: 'toa', toa: { min: 500, entry: false }, party: { op: 'eq', n: 4 } } },
  { key: 'phosani-nofood', label: 'No-food Phosani, most kills', kind: 'kill', measure: 'most', gear: { noFood: true }, note: 'Now pick Phosani’s Nightmare as the boss above.' },
  { key: 'tob-hm-solo', label: 'Solo ToB HM, fastest', kind: 'raid', measure: 'fastest', gear: {}, pick: { raid: 'tob', modes: ['hard'], party: { op: 'eq', n: 1 } } },
  { key: 'inferno-untradeable', label: 'Untradeable Inferno, fastest', kind: 'timed', measure: 'fastest', gear: { untradeable: true }, note: 'Now pick the Inferno as the activity above.' },
  { key: 'cox-cm-trio', label: 'Scaled CoX CM trio, cheapest team gear', kind: 'raid', measure: 'teamgear', gear: { minExtraScale: 2 }, pick: { raid: 'cox', modes: ['cm'], party: { op: 'eq', n: 3 } } },
  { key: 'tfa-bork-xarth', label: 'TFA with Bork and Xarth, fastest', kind: 'raid', measure: 'fastest', gear: { rooms: { need: ['tfa:bork', 'tfa:xarth'] } }, pick: { raid: 'tfa', modes: ['normal'] } },
];

export function templatesFor(kind: CompeteKind): CompeteTemplate[] {
  return TEMPLATES.filter((t) => t.kind === kind);
}
