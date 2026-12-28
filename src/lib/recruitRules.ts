// Recruiting, the pure half: what a clan says about who it takes, the mix of account types in it,
// whether a character fits, and the /clans filters. No database, so /clans, the staff list, the
// plugin's Look up and the tests all read the same rules (lib/recruit is the database half).
//
// THE MIX IS AGGREGATE ONLY: counts per account type, never a name. A character whose type the
// plugin has never reported is left out of the mix and counted as unknown ("from 41 of 48 members").

import { BOSSES, SKILLS, SKILL_LABELS } from './constants.ts';

/** What a clan is about (clans.focus). An array: most clans are two or three of these. */
export type ClanFocus = 'pvm' | 'raids' | 'skilling' | 'pvp' | 'clues' | 'social' | 'ironman';
export const CLAN_FOCUS: readonly ClanFocus[] = ['pvm', 'raids', 'skilling', 'pvp', 'clues', 'social', 'ironman'];
export const FOCUS_LABEL: Record<ClanFocus, string> = {
  pvm: 'PvM',
  raids: 'Raids',
  skilling: 'Skilling',
  pvp: 'PvP',
  clues: 'Clues',
  social: 'Social',
  ironman: 'Ironman',
};

export function asFocus(raw: unknown): ClanFocus[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is ClanFocus => typeof x === 'string' && (CLAN_FOCUS as readonly string[]).includes(x));
}

/** When a clan mostly plays. */
export type PlayTime = 'mornings' | 'evenings' | 'weekends';
export const PLAY_TIMES: readonly PlayTime[] = ['mornings', 'evenings', 'weekends'];
export const PLAY_TIME_LABEL: Record<PlayTime, string> = { mornings: 'Mornings', evenings: 'Evenings', weekends: 'Weekends' };

export interface KcRequirement {
  /** A boss key from lib/constants BOSSES. */
  boss: string;
  min: number;
}
export interface SkillRequirement {
  /** A skill key ("attack"), never "overall" (that is minTotal). */
  skill: string;
  min: number;
}

/** clan_details.requirements. Everything optional; blank means nothing is asked. */
export interface ClanRequirements {
  minTotal?: number;
  minEhp?: number;
  region?: string;
  timezone?: string;
  plays?: PlayTime[];
  kc?: KcRequirement[];
  skills?: SkillRequirement[];
}

export const MAX_KC_REQS = 5;
export const MAX_SKILL_REQS = 5;
export const MAX_QUESTIONS = 5;
export const MAX_QUESTION_LEN = 140;
export const MAX_ANSWER_LEN = 600;

const SKILL_KEYS: readonly string[] = SKILLS.filter((k) => k !== 'overall');
const BOSS_KEYS = new Set(BOSSES.map((b) => b.key));

export const SKILL_OPTIONS: readonly string[] = SKILL_KEYS;
export const skillLabel = (k: string) => SKILL_LABELS[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
export const bossLabel = (k: string) => BOSSES.find((b) => b.key === k)?.label ?? k;

const posInt = (v: unknown, max = 1e9) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, Math.floor(v)) : undefined;

/** Whatever came in (the database, a PATCH body), as requirements this file understands. */
export function cleanRequirements(raw: unknown): ClanRequirements {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: ClanRequirements = {};
  const t = posInt(r.minTotal, 2400);
  if (t != null) out.minTotal = t;
  const e = posInt(r.minEhp, 100_000);
  if (e != null) out.minEhp = e;
  if (typeof r.region === 'string' && r.region.trim()) out.region = r.region.trim().slice(0, 40);
  if (typeof r.timezone === 'string' && r.timezone.trim()) out.timezone = r.timezone.trim().slice(0, 40);
  if (Array.isArray(r.plays)) {
    const plays = PLAY_TIMES.filter((p) => (r.plays as unknown[]).includes(p));
    if (plays.length) out.plays = plays;
  }
  if (Array.isArray(r.kc)) {
    const seen = new Set<string>();
    const kc: KcRequirement[] = [];
    for (const x of r.kc as unknown[]) {
      const o = (x ?? {}) as Record<string, unknown>;
      const min = posInt(o.min, 100_000);
      if (typeof o.boss !== 'string' || !BOSS_KEYS.has(o.boss) || min == null || seen.has(o.boss)) continue;
      seen.add(o.boss);
      kc.push({ boss: o.boss, min });
    }
    if (kc.length) out.kc = kc.slice(0, MAX_KC_REQS);
  }
  if (Array.isArray(r.skills)) {
    const seen = new Set<string>();
    const skills: SkillRequirement[] = [];
    for (const x of r.skills as unknown[]) {
      const o = (x ?? {}) as Record<string, unknown>;
      const min = posInt(o.min, 99);
      if (typeof o.skill !== 'string' || !SKILL_KEYS.includes(o.skill) || min == null || seen.has(o.skill)) continue;
      seen.add(o.skill);
      skills.push({ skill: o.skill, min });
    }
    if (skills.length) out.skills = skills.slice(0, MAX_SKILL_REQS);
  }
  return out;
}

// ── Account types ──────────────────────────────────────────────────────────────────────────────

/** The five a clan can welcome. The three group modes are one: "group irons". */
export type WelcomeType = 'mains' | 'ironman' | 'hardcore' | 'ultimate' | 'group';
export const WELCOME_TYPES: readonly WelcomeType[] = ['mains', 'ironman', 'hardcore', 'ultimate', 'group'];

/** "Mains" / "Irons": a chip, and what the mix legend says ("62% mains"). */
export const WELCOME_LABEL: Record<WelcomeType, string> = {
  mains: 'Mains',
  ironman: 'Irons',
  hardcore: 'Hardcores',
  ultimate: 'Ultimates',
  group: 'Group irons',
};
/** One character's type, singular: "Main", "Ironman". */
export const TYPE_SINGULAR: Record<WelcomeType, string> = {
  mains: 'Main',
  ironman: 'Ironman',
  hardcore: 'Hardcore',
  ultimate: 'Ultimate',
  group: 'Group iron',
};
/** The mix bar's colours, the same on the site and in the plugin. */
export const TYPE_COLOR: Record<WelcomeType, `#${string}`> = {
  mains: '#e0aa1e',
  ironman: '#9aa4ad',
  hardcore: '#cf4a3e',
  ultimate: '#e8e8e8',
  group: '#3e9a6a',
};

/** A character's reported mode (accounts.account_type) as one of the five; null while unknown. */
export function welcomeTypeOf(accountType: string | null | undefined): WelcomeType | null {
  switch (accountType) {
    case 'normal':
      return 'mains';
    case 'ironman':
      return 'ironman';
    case 'hardcore':
      return 'hardcore';
    case 'ultimate':
      return 'ultimate';
    case 'group':
    case 'hardcore_group':
    case 'unranked_group':
      return 'group';
    default:
      return null;
  }
}

export function cleanWelcomeTypes(raw: unknown): WelcomeType[] {
  if (!Array.isArray(raw)) return [];
  return WELCOME_TYPES.filter((t) => (raw as unknown[]).includes(t));
}

export function cleanQuestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((q): q is string => typeof q === 'string')
    .map((q) => q.replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION_LEN))
    .filter(Boolean)
    .slice(0, MAX_QUESTIONS);
}

/** Does the clan take this type? Empty list = every type. */
export function welcomes(welcome: readonly WelcomeType[], t: WelcomeType): boolean {
  return welcome.length === 0 || welcome.includes(t);
}

/**
 * Why a clan refuses this character's type, or null when it may ask. An unknown type (the plugin has
 * not said) is let through: staff see the check as unknown and decide.
 */
export function typeRefusal(welcome: readonly WelcomeType[], accountType: string | null | undefined): string | null {
  if (welcome.length === 0) return null;
  const t = welcomeTypeOf(accountType);
  if (!t || welcome.includes(t)) return null;
  return `This clan isn't taking ${TYPE_SINGULAR[t].toLowerCase()} accounts right now.`;
}

export interface MixPart {
  type: WelcomeType;
  count: number;
  /** Whole percent of the KNOWN members; the parts add to 100. */
  pct: number;
}
export interface AccountMix {
  parts: MixPart[];
  /** Members whose type is known, and every member. */
  known: number;
  total: number;
}

/**
 * The account-type mix of a clan, from its members' reported modes (null = unknown, left out).
 * Largest parts first. Percentages use largest remainders so they add to exactly 100.
 */
export function accountMix(types: readonly (string | null | undefined)[]): AccountMix {
  const counts = new Map<WelcomeType, number>();
  for (const raw of types) {
    const t = welcomeTypeOf(raw);
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return mixFromCounts(counts, types.length);
}

/** The same from counts already grouped (a SQL group by), keyed by raw account_type. */
export function mixFromRawCounts(rows: readonly { accountType: string | null; n: number }[]): AccountMix {
  const counts = new Map<WelcomeType, number>();
  let total = 0;
  for (const r of rows) {
    total += r.n;
    const t = welcomeTypeOf(r.accountType);
    if (t) counts.set(t, (counts.get(t) ?? 0) + r.n);
  }
  return mixFromCounts(counts, total);
}

function mixFromCounts(counts: Map<WelcomeType, number>, total: number): AccountMix {
  const known = [...counts.values()].reduce((a, b) => a + b, 0);
  if (known === 0) return { parts: [], known: 0, total };
  const raw = [...counts.entries()].map(([type, count]) => ({ type, count, exact: (count * 100) / known }));
  const parts = raw.map((r) => ({ type: r.type, count: r.count, pct: Math.floor(r.exact) }));
  let left = 100 - parts.reduce((a, p) => a + p.pct, 0);
  const byRemainder = raw
    .map((r, i) => ({ i, rem: r.exact - Math.floor(r.exact) }))
    .sort((a, b) => b.rem - a.rem || raw[b.i].count - raw[a.i].count);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    parts[i].pct += 1;
    left -= 1;
  }
  parts.sort((a, b) => b.count - a.count || WELCOME_TYPES.indexOf(a.type) - WELCOME_TYPES.indexOf(b.type));
  return { parts, known, total };
}

/** "62% mains, 25% irons, 8% group irons" (the parts given, largest first). */
export function mixLine(mix: AccountMix, max = 4): string {
  return mix.parts
    .slice(0, max)
    .map((p) => `${p.pct}% ${WELCOME_LABEL[p.type].toLowerCase()}`)
    .join(', ');
}

/** "from 41 of 48 members". */
export function mixKnownLine(mix: AccountMix): string {
  return `from ${mix.known.toLocaleString('en-US')} of ${mix.total.toLocaleString('en-US')} member${mix.total === 1 ? '' : 's'}`;
}

/**
 * The mix as `n` equal cells, each one type's colour (the plugin's segment bar). Cells are handed
 * out by largest remainder; any type with members keeps at least one cell when there is room.
 */
export function mixCells(mix: AccountMix, n = 10): WelcomeType[] {
  if (!mix.parts.length) return [];
  const want = mix.parts.map((p) => ({ type: p.type, exact: (p.pct * n) / 100 }));
  const cells = want.map((w) => ({ type: w.type, k: Math.floor(w.exact), rem: w.exact - Math.floor(w.exact) }));
  let left = n - cells.reduce((a, c) => a + c.k, 0);
  for (const c of [...cells].sort((a, b) => b.rem - a.rem)) {
    if (left <= 0) break;
    c.k += 1;
    left -= 1;
  }
  // A small part rounded to nothing takes a cell from the biggest, while there is room.
  for (const c of cells) {
    if (c.k > 0) continue;
    const big = cells.reduce((a, b) => (b.k > a.k ? b : a));
    if (big.k > 1) {
      big.k -= 1;
      c.k = 1;
    }
  }
  return cells.flatMap((c) => Array.from({ length: c.k }, () => c.type));
}

// ── Does a character fit ───────────────────────────────────────────────────────────────────────

/** What Anvil knows about one character, for the checks. */
export interface FitCharacter {
  accountType: string | null;
  totalLevel: number;
  /** Efficient hours played, or null when unknown. */
  ehp: number | null;
  /** Skill levels by key. */
  skills: Record<string, number>;
  /** Kill counts by boss key. */
  kc: Record<string, number>;
  /** Whether Anvil has any stats for it at all. */
  hasStats: boolean;
}

export interface FitLine {
  /** true met, false not met, null Anvil can't tell (no stats, type unknown). */
  ok: boolean | null;
  text: string;
}
export interface Fit {
  lines: FitLine[];
  /** Every line met (an unknown is not met). True when the clan asks for nothing. */
  meets: boolean;
}

const n = (v: number) => v.toLocaleString('en-US');

/** Checks a character against a clan's welcome types and requirements, one line each. */
export function checkFit(c: FitCharacter, welcome: readonly WelcomeType[], req: ClanRequirements): Fit {
  const lines: FitLine[] = [];
  if (welcome.length > 0) {
    const t = welcomeTypeOf(c.accountType);
    if (!t) lines.push({ ok: null, text: 'Account type not known yet' });
    else lines.push({ ok: welcome.includes(t), text: welcome.includes(t) ? `${WELCOME_LABEL[t]} welcome` : `${WELCOME_LABEL[t]} not taken` });
  }
  if (req.minTotal) {
    lines.push(
      !c.hasStats
        ? { ok: null, text: `No stats yet (needs ${n(req.minTotal)} total)` }
        : { ok: c.totalLevel >= req.minTotal, text: `${n(c.totalLevel)} total (needs ${n(req.minTotal)})` },
    );
  }
  if (req.minEhp) {
    lines.push(
      c.ehp == null || !c.hasStats
        ? { ok: null, text: `No stats yet (needs ${n(req.minEhp)} hours)` }
        : { ok: c.ehp >= req.minEhp, text: `${n(Math.floor(c.ehp))} hours played (needs ${n(req.minEhp)})` },
    );
  }
  for (const s of req.skills ?? []) {
    const lvl = c.skills[s.skill] ?? 0;
    lines.push(
      !c.hasStats
        ? { ok: null, text: `No stats yet (needs ${s.min} ${skillLabel(s.skill)})` }
        : { ok: lvl >= s.min, text: `${lvl} ${skillLabel(s.skill)} (needs ${s.min})` },
    );
  }
  for (const k of req.kc ?? []) {
    const kc = c.kc[k.boss] ?? 0;
    lines.push(
      !c.hasStats
        ? { ok: null, text: `No stats yet (needs ${n(k.min)} ${bossLabel(k.boss)})` }
        : { ok: kc >= k.min, text: `${n(kc)} ${bossLabel(k.boss)} (needs ${n(k.min)})` },
    );
  }
  return { lines, meets: lines.every((l) => l.ok === true) };
}

/** The clan's ask in one short line: "1,750 total, 50 Chambers of Xeric kills", "Mains only", or null. */
export function requirementLine(welcome: readonly WelcomeType[], req: ClanRequirements): string | null {
  const bits: string[] = [];
  if (welcome.length === 1) bits.push(`${WELCOME_LABEL[welcome[0]]} only`);
  if (req.minTotal) bits.push(`${n(req.minTotal)} total`);
  if (req.minEhp) bits.push(`${n(req.minEhp)} hours played`);
  for (const s of req.skills ?? []) bits.push(`${s.min} ${skillLabel(s.skill)}`);
  for (const k of req.kc ?? []) bits.push(`${n(k.min)} ${bossLabel(k.boss)} kills`);
  return bits.length ? bits.join(', ') : null;
}

// ── /clans filters ─────────────────────────────────────────────────────────────────────────────

export type RecruitingFilter = 'taking' | 'invite' | 'any';

export interface ClanFilters {
  /** Clans that welcome this type; null = any. */
  type: WelcomeType | null;
  recruiting: RecruitingFilter;
  /** Clans that play at this time; null = any. A clan that never said is not excluded. */
  plays: PlayTime | null;
  /** Clans tagged with every one of these. */
  content: ClanFocus[];
  /** Only clans the viewer's character meets. */
  meets: boolean;
}

export const NO_FILTERS: ClanFilters = { type: null, recruiting: 'any', plays: null, content: [], meets: false };

export interface FilterableClan {
  recruiting: boolean;
  welcomeTypes: readonly WelcomeType[];
  plays: readonly PlayTime[];
  focus: readonly ClanFocus[];
  /** The viewer's fit, or null when there is no character to check. */
  fit: Fit | null;
}

export function matchesFilters(c: FilterableClan, f: ClanFilters): boolean {
  if (f.type && !welcomes(c.welcomeTypes, f.type)) return false;
  if (f.recruiting === 'taking' && !c.recruiting) return false;
  if (f.recruiting === 'invite' && c.recruiting) return false;
  if (f.plays && c.plays.length > 0 && !c.plays.includes(f.plays)) return false;
  if (f.content.length && !f.content.every((x) => c.focus.includes(x))) return false;
  if (f.meets && !(c.fit?.meets ?? false)) return false;
  return true;
}

/** Recruiting clans the character fits sort first for someone with no clan: 0 best. */
export function fitRank(c: Pick<FilterableClan, 'recruiting' | 'fit'>): number {
  if (c.recruiting && c.fit?.meets) return 0;
  if (c.recruiting) return 1;
  return 2;
}
