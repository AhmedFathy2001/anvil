// Clan polls: members vote on the next competition, on the site and in Discord: Anvil's own message with
// vote buttons, or Discord's native poll where the clan runs its own bot (its clicks never reach Anvil).
//
// Pure. The tables, Discord calls and the cron step live in lib/clanPollsDb.
//
// A poll's options are competitions: a skill or a boss (or several counted together), an efficiency race,
// a Boss Rush or item hunt set up for the poll, or one the clan has run before, which runs again as it was. When it closes, the top option (or the
// top N, run one after another) becomes the next competition, set up from an earlier one. A poll
// can also be the "winner's pick": the last competition's winner chooses the options, and the
// result sets up the next one, round after round until staff pause it.

import { BOSSES, EFFICIENCY_METRICS, SKILLS, weeklyMetricLabel, weeklyMetricParts } from './constants.ts';
import { metricGroupOf } from './metricGroups.ts';
import { runCountFromInput, runCountWords, runOfMetric, type RunCount } from './runCount.ts';
import { checkWeeklyMetric } from './weeklyMetricInput.ts';

/** The most options a poll takes. Anvil's own message and the site show any number up to this. */
export const MAX_OPTIONS = 50;
export const MAX_NATIVE_OPTIONS = 10; // Discord's limit for a native poll
export const MAX_QUESTION = 300; // Discord's limit
export const MAX_ANSWER = 55; // Discord's limit
export const MAX_POLL_HOURS = 24 * 14;
export const MAX_LENGTH_DAYS = 90;
export const MAX_LENGTH_HOURS = MAX_LENGTH_DAYS * 24;
export const MAX_SERIES = 5;
/** The same as lib/weeklyPrizes MAX_WEEKLY_PLACES, not imported: this file goes to the clan home. */
export const MAX_PLACES = 10;
export const MAX_POOL = 60;

export type PollStatus = 'picking' | 'open' | 'closed' | 'tied' | 'done' | 'cancelled';
export type PollKind = 'staff' | 'winners_pick';
export type ResultMode = 'winner' | 'series';
export type MakeMode = 'auto' | 'ask';
/**
 * 'run': one of the clan's own competitions, run again; its metric is that competition's id.
 * 'hunt': a Boss Rush or item hunt set up for this poll; its metric only tells it from the others ("h1a2b").
 */
export type OptionType = 'skill' | 'boss' | 'efficiency' | 'run' | 'hunt';

/** The kinds of weekly a clan keeps apart: a Boss Rush and an item hunt are one type, but not one kind. */
export const WEEKLY_KINDS = ['skill', 'boss', 'rush', 'hunt', 'efficiency'] as const;
export type WeeklyKind = (typeof WEEKLY_KINDS)[number];
export const KIND_LABEL: Record<WeeklyKind, string> = { skill: 'Skill of the week', boss: 'Boss of the week', rush: 'Boss Rush', hunt: 'Item hunt', efficiency: 'Efficiency race' };
export const isWeeklyKind = (v: unknown): v is WeeklyKind => (WEEKLY_KINDS as readonly unknown[]).includes(v);

/** Which kind an option is. Null: an earlier competition from before its kind was kept with it. */
export function kindOf(o: { type: string; hunt?: object; kind?: WeeklyKind }): WeeklyKind | null {
  if (o.type === 'run') return o.kind ?? null;
  if (o.type === 'hunt') return (o.hunt as { rule?: unknown } | undefined)?.rule === 'rush' ? 'rush' : 'hunt';
  return isWeeklyKind(o.type) ? o.type : null;
}

/** What one option does differently from the rest of the poll (PollSetup). */
export interface OptionSetup {
  /** How long it runs, when not as long as the others. */
  hours?: number;
  /** gp for each paid place, first place first. */
  prizes?: number[];
  /** A run boss counted in waves instead of kills (lib/runCount). */
  runCount?: RunCount;
}

export interface PollOption {
  id: string;
  type: OptionType;
  /** One key, or several comma-separated that count together (lib/constants metricKeys). */
  metric: string;
  /** What staff called it. Without one, the ready-made set's name or the metrics' own (optionLabel). */
  name?: string;
  /** 'run' and 'hunt' only, written by the server (lib/clanPollsDb resolveOptions): the competition's name and picture. */
  label?: string;
  icon?: string | null;
  /** 'hunt' only, written by the server: what it counts and how it is won, in words. */
  about?: string;
  /** 'hunt' only: its rules (lib/itemHunt). As the form posts it on the way in; checked by the server before it is stored. */
  hunt?: object;
  setup?: OptionSetup;
  /** 'run' only, written by the server: what kind of weekly the earlier one was. */
  kind?: WeeklyKind;
  /** Set by the server: a treasurer or admin approved its own prizes, bounties and (run again) fee. */
  money?: boolean;
}

export function isMetric(type: unknown, metric: unknown): type is OptionType {
  if (typeof metric !== 'string') return false;
  if (type === 'skill' || type === 'boss') return checkWeeklyMetric(type, metric).ok;
  if (type === 'efficiency') return EFFICIENCY_METRICS.some((m) => m.key === metric);
  if (type === 'hunt') return /^h[a-z0-9]{1,16}$/.test(metric);
  return type === 'run' && /^[1-9]\d{0,8}$/.test(metric);
}

/** A name as typed, on one line and within Discord's limit; null when nothing is left of it. */
export function cleanOptionName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER).trim() || null;
}

/**
 * What an option is called: the name staff gave it, a ready-made set's ("DT2 bosses"), else what it counts.
 * Several together name as many as fit, then count the rest: "Vorkath + Zulrah + 3 more".
 */
export function optionLabel(o: Pick<PollOption, 'type' | 'metric' | 'label' | 'name'>): string {
  if (o.name) return o.name;
  const group = metricGroupOf(o.type, o.metric);
  if (group) return group.label;
  if (o.type === 'run' || o.type === 'hunt') return (o.label ?? (o.type === 'run' ? 'An earlier competition' : 'Item hunt')).slice(0, MAX_ANSWER);
  const full = weeklyMetricLabel(o.type, o.metric);
  if (full.length <= MAX_ANSWER) return full;
  const parts = weeklyMetricParts(o.type, o.metric);
  for (let n = parts.length - 1; n > 0; n--) {
    const short = `${parts.slice(0, n).join(' + ')} + ${parts.length - n} more`;
    if (short.length <= MAX_ANSWER) return short;
  }
  return full.slice(0, MAX_ANSWER);
}

/** What an option counts, when its name doesn't already say: "Vardorvis, The Whisperer, Duke Sucellus, The Leviathan". */
export function optionDetail(o: Pick<PollOption, 'type' | 'metric' | 'label' | 'name' | 'about' | 'setup'>): string | null {
  const run = runOfMetric(o.type, o.metric);
  const extra = [
    run && o.setup?.runCount ? runCountWords(run, o.setup.runCount) : null,
    o.setup?.hours ? `Runs ${lengthWords(o.setup.hours)}` : null,
  ].filter(Boolean);
  return [counts(o), ...extra].filter(Boolean).join('. ') || null;
}

/** "7 days", "36 hours", "2 days and 12 hours". */
export function lengthWords(hours: number): string {
  const h = Math.max(1, Math.round(hours));
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? '' : 's'}`;
  if (h < 48 && h % 24 !== 0) return n(h, 'hour');
  return h % 24 === 0 ? n(h / 24, 'day') : `${n(Math.floor(h / 24), 'day')} and ${n(h % 24, 'hour')}`;
}

function counts(o: Pick<PollOption, 'type' | 'metric' | 'label' | 'name' | 'about'>): string | null {
  if (o.type === 'hunt') return o.about ?? null;
  if (o.type === 'run') return o.name && o.label && o.name !== o.label ? o.label : null;
  if (o.type === 'efficiency') return o.name ? weeklyMetricLabel(o.type, o.metric) : null;
  const parts = weeklyMetricParts(o.type, o.metric);
  return optionLabel(o) === parts.join(' + ') ? null : parts.join(', ');
}

/** The window event a page gets when a poll of the clan moved (components/NoticeBell hears the push). */
export const POLL_MOVED_EVENT = 'anvil:poll-moved';

export const optionKey = (o: Pick<PollOption, 'type' | 'metric'>) => `${o.type}:${o.metric}`;

/** The same several stats in another order are the same option. */
const sameKey = (o: Pick<PollOption, 'type' | 'metric'>) => `${o.type}:${o.metric.split(',').sort().join(',')}`;

const whole = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo ? Math.min(hi, Math.round(v)) : null);

/** gp per place as typed: every place an amount, or no prizes. */
export function cleanPlaces(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const places = raw.slice(0, MAX_PLACES).map((gp) => whole(gp, 1, 100_000_000_000));
  return places.every((gp): gp is number => gp !== null) ? places : [];
}

function cleanSetup(raw: unknown, type: OptionType, metric: string): OptionSetup | null {
  // One run again keeps its own prizes and settings; the poll only says when and for how long.
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const hours = whole(r.hours, 1, MAX_LENGTH_HOURS);
  const prizes = type === 'run' ? [] : cleanPlaces(r.prizes);
  const counted = runCountFromInput(runOfMetric(type, metric), r.runCount);
  const out: OptionSetup = { ...(hours ? { hours } : {}), ...(prizes.length ? { prizes } : {}), ...(counted.ok && counted.value ? { runCount: counted.value } : {}) };
  return Object.keys(out).length ? out : null;
}

/** Clean a list of {type, metric}: known metrics only, no repeats, at most MAX_OPTIONS. Ids are 1..n in order. */
/** `stored`: read back from our own row, so `money` is kept. From a request it is always dropped. */
export function cleanOptions(raw: unknown, max: number = MAX_OPTIONS, stored = false): PollOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PollOption[] = [];
  for (const r of raw) {
    const type = (r as { type?: unknown })?.type;
    let metric = (r as { metric?: unknown })?.metric;
    if (!isMetric(type, metric)) continue;
    if (type === 'skill' || type === 'boss') {
      const checked = checkWeeklyMetric(type, metric);
      if (checked.ok) metric = checked.metric;
    }
    const key = sameKey({ type, metric: metric as string });
    if (seen.has(key)) continue;
    seen.add(key);
    const { label, icon, about, hunt, kind } = r as { label?: unknown; icon?: unknown; about?: unknown; hunt?: unknown; kind?: unknown };
    if (type === 'hunt' && (!hunt || typeof hunt !== 'object')) continue;
    const setup = cleanSetup((r as { setup?: unknown }).setup, type, metric as string);
    const name = cleanOptionName((r as { name?: unknown }).name);
    out.push({
      id: String(out.length + 1),
      type,
      metric: metric as string,
      ...(name ? { name } : {}),
      ...((type === 'run' || type === 'hunt') && typeof label === 'string' ? { label: label.slice(0, MAX_ANSWER), icon: typeof icon === 'string' ? icon : null } : {}),
      ...(type === 'hunt' ? { hunt: hunt as object, ...(typeof about === 'string' ? { about: about.slice(0, 200) } : {}) } : {}),
      ...(setup ? { setup } : {}),
      ...(type === 'run' && isWeeklyKind(kind) ? { kind } : {}),
      ...(stored && (r as { money?: unknown }).money === true ? { money: true } : {}),
    });
    if (out.length >= max) break;
  }
  return out;
}

export function parseOptions(raw: string | null | undefined): PollOption[] {
  try {
    return cleanOptions(JSON.parse(raw ?? '[]'), MAX_OPTIONS, true);
  } catch {
    return [];
  }
}

export interface Vote {
  voterKey: string;
  optionId: string;
  source: 'site' | 'discord';
  /** The clan character's player an unlinked Discord login was matched to by name. */
  matchedPlayerId?: number | null;
}

/**
 * Count the votes, one person once. Someone who voted on the site and in Discord counts by their
 * site vote (the one they can change any time). `counted` limits it to those keys (roster only).
 */
export function tally(votes: Vote[], options: PollOption[], counted?: Set<string> | null): Map<string, number> {
  const ids = new Set(options.map((o) => o.id));
  const site = new Set(votes.filter((v) => v.source === 'site').map((v) => v.voterKey));
  const counts = new Map<string, number>(options.map((o) => [o.id, 0]));
  const seen = new Set<string>();
  for (const v of votes) {
    if (!ids.has(v.optionId)) continue;
    if (counted && !counted.has(v.voterKey)) continue;
    if (v.source === 'discord' && site.has(v.voterKey)) continue;
    const once = `${v.voterKey}|${v.optionId}`;
    if (seen.has(once)) continue;
    seen.add(once);
    counts.set(v.optionId, (counts.get(v.optionId) ?? 0) + 1);
  }
  return counts;
}

export function voterCount(votes: Vote[], counted?: Set<string> | null): number {
  return new Set(votes.filter((v) => !counted || counted.has(v.voterKey)).map((v) => v.voterKey)).size;
}

export type Decision = { kind: 'chosen'; ids: string[] } | { kind: 'tie'; ids: string[]; settled: string[] } | { kind: 'none' };

/**
 * The top `take` options. A tie that crosses the cut (two options level for the last place) goes to
 * staff: `settled` are the ones that made it outright, `ids` the ones tied for what is left.
 */
export function decide(counts: Map<string, number>, options: PollOption[], take: number): Decision {
  const ranked = options.map((o) => ({ id: o.id, n: counts.get(o.id) ?? 0 })).filter((r) => r.n > 0);
  if (ranked.length === 0) return { kind: 'none' };
  ranked.sort((a, b) => b.n - a.n);
  const want = Math.max(1, Math.min(take, ranked.length));
  const cut = ranked[want - 1].n;
  const above = ranked.filter((r) => r.n > cut).map((r) => r.id);
  const level = ranked.filter((r) => r.n === cut).map((r) => r.id);
  if (above.length + level.length > want) return { kind: 'tie', ids: level, settled: above };
  return { kind: 'chosen', ids: [...above, ...level] };
}

/** Start and end of each competition a result makes: one after another, each as many hours as its own number. */
export function scheduleWindows(startMs: number, hours: number[]): { startDate: string; endDate: string }[] {
  let at = startMs;
  return hours.map((h) => {
    const startDate = new Date(at).toISOString();
    at += Math.max(1, Math.min(MAX_LENGTH_HOURS, Math.round(h))) * 3_600_000;
    return { startDate, endDate: new Date(at).toISOString() };
  });
}

// ── How what wins is set up ─────────────────────────────────────────────────────────────────────

/** What the event form asks about any competition, asked once for whichever option wins. An option's own `setup` goes before it. */
export interface PollSetup {
  hours: number;
  /** gp for each paid place, first place first. Empty: none. */
  prizes: number[];
  includeGuests: boolean;
  /** Members enter themselves instead of the whole roster being entered. */
  signup: boolean;
  /** gp each, with `signup` only. */
  entryFee: number | null;
  feesToPrizes: boolean;
  feeGatesPrize: boolean;
  countsOn: string;
  prizeCurrency: 'gp' | 'hcw';
  pingRoleId: string | null;
  pingOnStart: boolean;
  pingOnEnd: boolean;
  /** Whether its start post and its results post go out in Discord at all. */
  postOnStart: boolean;
  postOnEnd: boolean;
  /** Team names; empty: everyone for themselves. An item hunt or Boss Rush is always that. */
  teams: string[];
}

/** The same as lib/competitionTeamsDb MAX_TEAMS, not imported: this file goes to the clan home. */
export const MAX_POLL_TEAMS = 16;

/** Team names as typed: at least two, no repeats, or no teams. */
export function cleanTeams(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const t of raw) {
    const name = cleanOptionName(t)?.slice(0, 40).trim();
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return names.length >= 2 ? names.slice(0, MAX_POLL_TEAMS) : [];
}

export const DEFAULT_SETUP: PollSetup = { hours: 168, prizes: [], includeGuests: false, signup: false, entryFee: null, feesToPrizes: true, feeGatesPrize: true, countsOn: 'main', prizeCurrency: 'gp', pingRoleId: null, pingOnStart: false, pingOnEnd: false, postOnStart: true, postOnEnd: true, teams: [] };

export function cleanPollSetup(raw: unknown): PollSetup {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const signup = r.signup === true;
  const role = typeof r.pingRoleId === 'string' && /^\d{5,25}$/.test(r.pingRoleId) ? r.pingRoleId : null;
  return {
    hours: whole(r.hours, 1, MAX_LENGTH_HOURS) ?? DEFAULT_SETUP.hours,
    prizes: cleanPlaces(r.prizes),
    // Everyone who enters does it themselves, so there is nobody to sweep in.
    includeGuests: !signup && r.includeGuests === true,
    signup,
    entryFee: signup ? whole(r.entryFee, 1, 100_000_000_000) : null,
    feesToPrizes: r.feesToPrizes !== false,
    feeGatesPrize: r.feeGatesPrize !== false,
    countsOn: typeof r.countsOn === 'string' && r.countsOn ? r.countsOn : DEFAULT_SETUP.countsOn,
    prizeCurrency: r.prizeCurrency === 'hcw' ? 'hcw' : 'gp',
    pingRoleId: role,
    pingOnStart: !!role && r.pingOnStart === true,
    pingOnEnd: !!role && r.pingOnEnd === true,
    // On for a poll saved before these existed.
    postOnStart: r.postOnStart !== false,
    postOnEnd: r.postOnEnd !== false,
    teams: cleanTeams(r.teams),
  };
}

export type KindSetups = Partial<Record<WeeklyKind, PollSetup>>;

export function cleanKindSetups(raw: unknown): KindSetups {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(WEEKLY_KINDS.filter((k) => r[k] && typeof r[k] === 'object').map((k) => [k, cleanPollSetup(r[k])]));
}

/**
 * How `option` is set up if it wins: the poll's one setup, or on a winner's pick the one for its kind.
 * Null for a poll from before this, and a kind with none: those copy an earlier competition.
 */
export function parsePollSetup(raw: string | null | undefined, option?: Pick<PollOption, 'type' | 'hunt' | 'kind'>): PollSetup | null {
  try {
    const v = raw ? JSON.parse(raw) : null;
    if (!v) return null;
    if (!v.byKind) return cleanPollSetup(v);
    const kind = option ? kindOf(option) : null;
    return kind ? (cleanKindSetups(v.byKind)[kind] ?? null) : null;
  } catch {
    return null;
  }
}

/** The part of a setup that spends the clan's money: only a treasurer or admin may change it. */
export const moneyOf = (s: PollSetup) => JSON.stringify([s.prizes, s.entryFee, ...(s.prizes.length || s.entryFee ? [s.prizeCurrency] : []), ...(s.entryFee ? [s.feesToPrizes, s.feeGatesPrize] : [])]);
export const withoutMoney = (s: PollSetup): PollSetup => ({ ...s, prizes: [], entryFee: null });

/** `s` with the money of `from`: what a moderator's save keeps, whatever it sent. */
export const withMoneyOf = (s: PollSetup, from: PollSetup | null | undefined): PollSetup => {
  const m = from ?? DEFAULT_SETUP;
  return { ...s, prizes: m.prizes, entryFee: s.signup ? m.entryFee : null, prizeCurrency: m.prizeCurrency, feesToPrizes: m.feesToPrizes, feeGatesPrize: m.feeGatesPrize };
};

/** What an option becomes if it wins, in words: "7 days, 3 paid places, 2 teams". */
export function becomes(o: Pick<PollOption, 'type' | 'hunt' | 'setup' | 'kind'>, s: PollSetup): string {
  if (o.type === 'run') return `Runs again as it was, for ${lengthWords(o.setup?.hours ?? s.hours)}`;
  const paid = (o.setup?.prizes ?? s.prizes).length;
  return [
    `${KIND_LABEL[kindOf(o) ?? 'boss']}, ${lengthWords(o.setup?.hours ?? s.hours)}`,
    paid ? `${paid} paid ${paid === 1 ? 'place' : 'places'}` : 'no prizes',
    s.signup ? (s.entryFee ? 'sign-up with a fee' : 'sign-up') : null,
    s.teams.length && o.type !== 'hunt' ? `${s.teams.length} teams` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The next whole hour after `now`: where a result with no start time set begins. */
export function nextHour(now: number): number {
  return Math.ceil((now + 60_000) / 3_600_000) * 3_600_000;
}

/** The body of a native Discord poll. `hours` is how long it stays open (Discord counts in hours). */
export function discordPollBody(question: string, options: PollOption[], hours: number, multi: boolean) {
  return {
    question: { text: question.slice(0, MAX_QUESTION) },
    answers: options.slice(0, MAX_NATIVE_OPTIONS).map((o) => ({ poll_media: { text: optionLabel(o) } })),
    duration: Math.max(1, Math.min(MAX_POLL_HOURS, Math.round(hours))),
    allow_multiselect: multi,
    layout_type: 1,
  };
}

// ── The Discord message with vote buttons ───────────────────────────────────────────────────────

const GOLD = 0xe0aa1e;
const BAR = 10;
/** Message flag: the message is laid out from components alone. Once set, a message keeps it. */
const COMPONENTS_V2 = 1 << 15;
/** A row with its own Vote button is 3 of the 40 components a message may hold; the rest of the message is 6. */
export const MAX_VOTE_ROWS = 11;
/** The most options one dropdown takes. */
const MENU = 25;
/** The most text a message may hold is 4,000 characters. */
const MAX_TEXT = 3_900;
const MAX_DETAIL = 100;

/** `pv:<poll>:<option>`: a vote button. */
export function parsePollButton(customId: string): { pollId: number; optionId: string } | null {
  const m = /^pv:(\d{1,9}):(\d{1,3})$/.exec(customId);
  return m ? { pollId: Number(m[1]), optionId: m[2] } : null;
}

/** `pvm:<poll>:<n>`: the nth dropdown of a poll with too many options for a button each. */
export function parsePollMenu(customId: string): { pollId: number; menu: number } | null {
  const m = /^pvm:(\d{1,9}):(\d)$/.exec(customId);
  return m ? { pollId: Number(m[1]), menu: Number(m[2]) } : null;
}

/** The options one dropdown offers. */
export const menuOptions = (options: PollOption[], menu: number) => options.slice(menu * MENU, (menu + 1) * MENU);

/**
 * What a Vote button or dropdown on the channel's message leaves the person voting for. That message is
 * the same for everybody, so it can't show whose vote is where: choosing what you already have keeps it.
 * Taking a vote back is `pvx`, on the private reply that names it.
 */
export function castVote(mine: string[], offered: string[], picked: string[], multi: boolean): string[] {
  const valid = picked.filter((id) => offered.includes(id));
  if (!valid.length) return mine;
  return multi ? [...new Set([...mine, ...valid])] : [valid[0]];
}

/** `pvc:<poll>`: show me my vote. */
export function parsePollCheck(customId: string): number | null {
  const m = /^pvc:(\d{1,9})$/.exec(customId);
  return m ? Number(m[1]) : null;
}

/** `pvx:<poll>:<option>`, or `all`: take a vote back. Only ever on a private reply. */
export function parsePollRemove(customId: string): { pollId: number; optionId: string } | null {
  const m = /^pvx:(\d{1,9}):(\d{1,3}|all)$/.exec(customId);
  return m ? { pollId: Number(m[1]), optionId: m[2] } : null;
}

/** What the voter is told privately after a press, and the buttons to take a vote back. `before` is null when they only asked. */
export function voteReply(p: { pollId: number; options: PollOption[]; multi: boolean; before: string[] | null; now: string[] }) {
  const named = (ids: string[]) => {
    const names = p.options.filter((o) => ids.includes(o.id)).map((o) => `**${plain(optionLabel(o))}**`);
    const text = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
    return text.length > 1200 ? `${names.length} options` : text;
  };
  const added = p.now.filter((id) => !p.before?.includes(id));
  const gone = (p.before ?? []).filter((id) => !p.now.includes(id));
  let content: string;
  if (!p.now.length) content = gone.length ? 'Your vote is taken back. Press Vote on any option to vote again.' : 'You haven’t voted in this poll yet.';
  else if (p.before === null) content = `You’re voting for ${named(p.now)}.`;
  else if (!added.length && !gone.length) content = `You’re already voting for ${named(p.now)}. Nothing changed.`;
  else if (gone.length && added.length) content = `Switched from ${named(gone)} to ${named(added)}.`;
  else if (gone.length) content = `Took back ${named(gone)}. You’re still voting for ${named(p.now)}.`;
  else if (p.before.length) content = `Added ${named(added)}. You’re voting for ${named(p.now)}.`;
  else content = `Your vote is in: ${named(p.now)}.`;
  if (p.now.length && added.length) content += p.multi ? ' Vote for as many as you like.' : ' Press Vote on another to switch.';

  const button = (label: string, optionId: string) => ({ type: 2 as const, style: 2, label: clip(label, 80), custom_id: `pvx:${p.pollId}:${optionId}` });
  const mine = p.options.filter((o) => p.now.includes(o.id));
  // Five buttons a row and five rows: past what fits, only "all".
  const buttons =
    mine.length === 1 ? [button('Take it back', mine[0].id)] : mine.length > 1 ? [...(mine.length <= 24 ? mine.map((o) => button(`Take back ${optionLabel(o)}`, o.id)) : []), button('Take them all back', 'all')] : [];
  const components = [];
  for (let i = 0; i < buttons.length; i += 5) components.push({ type: 1 as const, components: buttons.slice(i, i + 5) });
  return { content, components };
}

export interface PollMessageInput {
  id: number;
  status: PollStatus;
  question: string;
  options: PollOption[];
  counts: Map<string, number>;
  voters: number;
  multi: boolean;
  closesAt: string | null;
  /** The winners, once there are any. */
  chosen?: string[];
  tied?: string[];
  link: string | null;
  /** Little pictures by option id (lib/discordAppEmojis), for the options that have one. */
  emojis?: Map<string, { id: string; name: string }>;
}

/** Names are typed by staff: shown as typed, not as formatting. */
const plain = (t: string) => t.replace(/[\\*_~`|>#[\]]/g, '\\$&');
const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`);

/**
 * The poll as the channel sees it now. While open, a row per option with its votes and its own Vote button;
 * past MAX_VOTE_ROWS, the options as a list and dropdowns to vote with. After it, the result and no buttons.
 */
export function pollMessage(p: PollMessageInput) {
  const open = p.status === 'open';
  const votes = (o: PollOption) => p.counts.get(o.id) ?? 0;
  const chosen = new Set(p.chosen ?? []);
  const top = Math.max(0, ...p.options.map(votes));
  const text = (content: string) => ({ type: 10, content });
  const rows = p.options.length <= MAX_VOTE_ROWS;
  const line = (o: PollOption) => {
    const n = votes(o);
    const full = n === 0 ? 0 : Math.max(1, Math.round((n / top) * BAR));
    const mark = chosen.has(o.id) ? ' (won)' : open && n > 0 && n === top ? ' (leading)' : '';
    const detail = rows ? optionDetail(o) : null;
    const icon = p.emojis?.get(o.id);
    return `${icon ? `<:${icon.name}:${icon.id}> ` : ''}**${plain(optionLabel(o))}**${mark}\n${detail ? `-# ${plain(clip(detail, MAX_DETAIL))}\n` : ''}${'▰'.repeat(full)}${'▱'.repeat(BAR - full)} ${n}`;
  };
  const names = (ids: string[] | undefined) => clip(p.options.filter((o) => ids?.includes(o.id)).map((o) => plain(optionLabel(o))).join(', '), 400);
  const voted = `${p.voters} ${p.voters === 1 ? 'person has' : 'people have'} voted.`;
  // Discord draws <t:…:R> as "in 14 hours" and keeps it right on its own.
  const closes = p.closesAt ? ` Closes <t:${Math.floor(Date.parse(p.closesAt) / 1000)}:R>.` : '';
  const foot = open
    ? `${voted}${closes}${p.multi ? ' Vote for as many as you like.' : ' You can switch until then.'}`
    : p.status === 'cancelled'
      ? 'This poll was cancelled.'
      : p.status === 'tied'
        ? p.voters === 0
          ? 'The vote has closed. Nobody voted, so staff are picking.'
          : `The vote has closed. Tied between ${names(p.tied)}, so staff are picking.`
        : `The vote has closed. ${names(p.chosen)} won.`;
  const title = `## ${plain(p.question)}`;

  const body: unknown[] = [];
  if (rows && open) {
    for (const o of p.options) body.push({ type: 9, components: [text(line(o))], accessory: { type: 2, style: 2, label: 'Vote', custom_id: `pv:${p.id}:${o.id}` } });
  } else {
    // Too many for a row each: one list, in the order it was written, so a vote moves nothing. Only when
    // it doesn't fit are the least voted left to the dropdowns.
    const fits = new Set<string>();
    let room = MAX_TEXT - title.length - foot.length - 40;
    for (const o of [...p.options].sort((a, b) => votes(b) - votes(a))) {
      const need = line(o).length + 1;
      if (need > room) break;
      fits.add(o.id);
      room -= need;
    }
    const shown = p.options.filter((o) => fits.has(o.id)).map(line);
    const left = p.options.length - shown.length;
    if (shown.length) body.push(text(shown.join('\n') + (left > 0 ? `\nand ${left} more` : '')));
    for (let m = 0; open && m * MENU < p.options.length; m++) {
      const offered = menuOptions(p.options, m);
      body.push({
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `pvm:${p.id}:${m}`,
            placeholder: p.options.length > MENU ? `Vote: ${optionLabel(offered[0]).slice(0, 55)} and on` : 'Vote',
            min_values: 1,
            max_values: p.multi ? offered.length : 1,
            options: offered.map((o) => ({ label: optionLabel(o), value: o.id, ...(p.emojis?.get(o.id) ? { emoji: p.emojis.get(o.id) } : {}), ...(optionDetail(o) ? { description: clip(optionDetail(o)!, MAX_DETAIL) } : {}) })),
          },
        ],
      });
    }
  }
  return {
    flags: COMPONENTS_V2,
    components: [
      {
        type: 17,
        accent_color: GOLD,
        components: [
          text(title),
          ...body,
          text(foot),
          ...(open
            ? [{ type: 1, components: [{ type: 2, style: 2, label: 'Check my vote', custom_id: `pvc:${p.id}` }, ...(p.link ? [{ type: 2, style: 5, label: 'Vote on the site', url: p.link }] : [])] }]
            : []),
        ],
      },
    ],
    allowed_mentions: { parse: [] as never[] },
  };
}

/** The same message as an edit: one posted as an embed must have it cleared to take the new layout. */
export const pollMessageEdit = (p: PollMessageInput) => ({ ...pollMessage(p), content: null, embeds: [] as never[] });

/** What a press leaves the person voting for: their pick swapped, or taken back when pressed again. */
export function pressVote(mine: string[], optionId: string, multi: boolean): string[] {
  if (mine.includes(optionId)) return multi ? mine.filter((id) => id !== optionId) : [];
  return multi ? [...mine, optionId] : [optionId];
}

// ── Winner's pick ───────────────────────────────────────────────────────────────────────────────

export const WINNERS_PICK_KEY = 'winners_pick';
export const MAX_CYCLE = 12;
export const MAX_GAP_HOURS = 28 * 24;

export type PoolEntry = Omit<PollOption, 'id'>;

export type StartRule = 'soon' | 'gap' | 'day';

export interface WinnersPickConfig {
  on: boolean;
  paused: boolean;
  /** How many of the finishers pick: 1 is the winner alone. */
  pickers: number;
  /** How many options each of them may pick. */
  maxPicks: number;
  /** What they may pick from. A boss or skill round with none of its kind here offers every one. */
  pool: PoolEntry[];
  /** What kind comes next: the one that just ended again, whatever is on the list, or the clan's own order. */
  order: 'same' | 'any' | 'cycle';
  /** With 'cycle': the kinds in turn, over and over. */
  cycle: WeeklyKind[];
  /** With 'cycle': 'own', the last Skill of the Week's winner picks the next skill; 'last', whoever just won picks whatever is next. */
  turn: 'own' | 'last';
  /** Staff's settings for each kind, whoever picks it. A kind without any copies the last one. */
  setups: KindSetups;
  /** Where in `cycle` the next round is. Kept by the server. */
  at: number | null;
  /** Hours they have to pick before the pool picks for them. */
  pickHours: number;
  /** Hours the vote stays open, when there is more than one option. */
  pollHours: number;
  multi: boolean;
  make: MakeMode;
  lengthDays: number;
  /** When the next one starts: as the last one ends, after a break, or always at the same time of the week. Never before it is decided. */
  start: StartRule;
  /** With 'gap': hours between the last one's end and the next one's start. */
  startDelayHours: number;
  /** With 'day': the weekday (0 is Sunday) and hour, in UTC, which is the game's own clock. */
  startDay: number;
  startHour: number;
  /** Where the vote is posted in Discord. Null: the site only. */
  channelId: string | null;
  rosterOnly: boolean;
  /** Set by the server: last saved by a treasurer or admin, so results may copy prizes and fees. */
  copyMoney: boolean;
  /** The competition the chain is waiting on. Null until the first one after turning it on. */
  tip: number | null;
  /** When it was turned on: the chain starts from a competition that finishes after this. */
  since: string | null;
}

export const DEFAULT_WINNERS_PICK: WinnersPickConfig = {
  on: false,
  paused: false,
  pickers: 1,
  maxPicks: 3,
  pool: [],
  order: 'same',
  cycle: [],
  turn: 'own',
  setups: {},
  at: null,
  pickHours: 24,
  pollHours: 48,
  multi: false,
  make: 'auto',
  lengthDays: 7,
  start: 'soon',
  startDelayHours: 0,
  startDay: 1,
  startHour: 12,
  channelId: null,
  rosterOnly: true,
  copyMoney: false,
  tip: null,
  since: null,
};

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
};

export function cleanWinnersPick(raw: unknown): WinnersPickConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_WINNERS_PICK;
  const pool = cleanOptions(r.pool, MAX_POOL).map(({ id: _id, ...rest }) => rest);
  const cycle = Array.isArray(r.cycle) ? r.cycle.filter(isWeeklyKind).slice(0, MAX_CYCLE) : [];
  return {
    on: r.on === true,
    paused: r.paused === true,
    pickers: clampInt(r.pickers, 1, 5, d.pickers),
    maxPicks: clampInt(r.maxPicks, 1, 5, d.maxPicks),
    pool,
    // Saved before there was an order: a list meant anything on it, no list meant the same kind again.
    order: r.order === 'cycle' && cycle.length ? 'cycle' : r.order === 'same' || r.order === 'any' ? r.order : pool.length ? 'any' : 'same',
    cycle,
    turn: r.turn === 'last' ? 'last' : 'own',
    setups: cleanKindSetups(r.setups),
    at: typeof r.at === 'number' && Number.isInteger(r.at) && r.at >= 0 && r.at < cycle.length ? r.at : null,
    pickHours: clampInt(r.pickHours, 1, 168, d.pickHours),
    pollHours: clampInt(r.pollHours, 1, MAX_POLL_HOURS, d.pollHours),
    multi: r.multi === true,
    make: r.make === 'ask' ? 'ask' : 'auto',
    lengthDays: clampInt(r.lengthDays, 1, MAX_LENGTH_DAYS, d.lengthDays),
    // Saved before there was a rule: a delay was all there was.
    start: r.start === 'day' || r.start === 'gap' || r.start === 'soon' ? r.start : typeof r.startDelayHours === 'number' && r.startDelayHours > 0 ? 'gap' : 'soon',
    startDelayHours: clampInt(r.startDelayHours, 0, MAX_GAP_HOURS, d.startDelayHours),
    startDay: clampInt(r.startDay, 0, 6, d.startDay),
    startHour: clampInt(r.startHour, 0, 23, d.startHour),
    channelId: typeof r.channelId === 'string' && /^\d{5,25}$/.test(r.channelId) ? r.channelId : null,
    rosterOnly: r.rosterOnly !== false,
    copyMoney: r.copyMoney === true,
    tip: typeof r.tip === 'number' && Number.isInteger(r.tip) && r.tip > 0 ? r.tip : null,
    since: typeof r.since === 'string' ? r.since : null,
  };
}

export function parseWinnersPick(raw: string | null | undefined): WinnersPickConfig {
  try {
    return cleanWinnersPick(raw ? JSON.parse(raw) : {});
  } catch {
    return { ...DEFAULT_WINNERS_PICK };
  }
}

/**
 * Who picks: the top `n` places of the final standings, everyone level with the last of them
 * included. Nobody who gained nothing.
 */
export function pickersFromStandings(standings: { rsn: string; gained: number }[], n: number): string[] {
  const scored = standings.filter((s) => s.gained > 0).sort((a, b) => b.gained - a.gained);
  if (scored.length === 0) return [];
  const cut = scored[Math.min(n, scored.length) - 1].gained;
  return scored.filter((s) => s.gained >= cut).map((s) => s.rsn);
}

// ── Picking in Discord ──────────────────────────────────────────────────────────────────────────

/** Which list a half-made pick was made from: its places mean nothing once staff change the list. */
export function poolSignature(pool: { type: string; metric: string }[]): string {
  let h = 5381;
  for (const c of pool.map((p) => `${p.type}:${p.metric}`).join(',')) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

export type PickPress = { pollId: number } & (
  | { act: 'open' }
  | { act: 'surprise' }
  /** `draft` is places on the list: the pick so far rides on the private reply's own buttons, so nothing half-made is stored. */
  | { act: 'menu' | 'done' | 'clear'; sig: string; draft: number[] }
);

/** `wpo:<poll>`, `wps:<poll>`, and `wpm|wpd|wpx:<poll>:<list>:<places>` (a menu adds its number, to be unique). */
export function parsePickPress(customId: string): PickPress | null {
  const short = /^wp([os]):(\d{1,9})$/.exec(customId);
  if (short) return { pollId: Number(short[2]), act: short[1] === 'o' ? 'open' : 'surprise' };
  const m = /^wp([mdx]):(\d{1,9}):([0-9a-z]{1,8}):((?:\d{1,3}(?:-\d{1,3}){0,4})?)(?::\d)?$/.exec(customId);
  if (!m) return null;
  return { pollId: Number(m[2]), act: m[1] === 'm' ? 'menu' : m[1] === 'd' ? 'done' : 'clear', sig: m[3], draft: m[4] ? m[4].split('-').map(Number) : [] };
}

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? ''));

/** The channel's message while the winner picks, and after. */
export function pickMessage(p: { id: number; title: string; who: string; discordIds: string[]; maxPicks: number; pickBy: string | null; link: string | null; button: boolean; outcome?: string; kind?: WeeklyKind | null }) {
  const text = (content: string) => ({ type: 10, content });
  const many = p.discordIds.length > 1;
  const names = p.discordIds.length ? listed(p.discordIds.map((id) => `<@${id}>`)) : plain(p.who);
  const by = p.pickBy ? ` If you don’t, Anvil picks from the list <t:${Math.floor(Date.parse(p.pickBy) / 1000)}:R>.` : '';
  const buttons = [...(p.button ? [{ type: 2, style: 1, label: 'Pick what’s next', custom_id: `wpo:${p.id}` }] : []), ...(p.link ? [{ type: 2, style: 5, label: 'Pick on the site', url: p.link }] : [])];
  return {
    flags: COMPONENTS_V2,
    components: [
      {
        type: 17,
        accent_color: GOLD,
        components: p.outcome
          ? [text(plain(p.outcome))]
          : [
              text(`## ${plain(p.title)}`),
              text(`${names}, choose ${nextOf(p.kind)}: ${p.maxPicks === 1 ? 'one' : `up to ${p.maxPicks}`}${many ? ' each' : ''}. ${p.maxPicks === 1 && !many ? '' : 'One pick is the next competition, more go to a clan vote.'}${by}`),
              ...(buttons.length ? [{ type: 1, components: buttons }] : []),
            ],
      },
    ],
    allowed_mentions: { parse: [], ...(p.outcome ? {} : { users: p.discordIds.slice(0, 20) }) },
  };
}

/** The picker's private reply: the list as dropdowns, what they have so far, and the button that settles it. */
export function pickReply(p: { pollId: number; pool: PoolEntry[]; maxPicks: number; draft: number[]; emojis?: Map<string, { id: string; name: string }>; note?: string }) {
  const sig = poolSignature(p.pool);
  const places = p.draft.join('-');
  const label = (i: number) => optionLabel(p.pool[i]);
  const left = p.maxPicks - p.draft.length;
  const have = p.draft.length ? `Your pick: ${listed(p.draft.map((i) => `**${plain(label(i))}**`))}.` : `Choose ${p.maxPicks === 1 ? 'one' : `up to ${p.maxPicks}`}.`;
  const next = p.draft.length ? (left > 0 ? ` Add ${left === 1 ? 'one more' : `up to ${left} more`}, or settle it.` : ' Press the button to settle it.') : '';
  const components: { type: 1; components: Record<string, unknown>[] }[] = [];
  // Five rows at most, one of them the buttons.
  for (let m = 0; left > 0 && m < 4 && m * MENU < p.pool.length; m++) {
    const offered = p.pool.map((o, i) => ({ o, i })).slice(m * MENU, (m + 1) * MENU).filter(({ i }) => !p.draft.includes(i));
    if (!offered.length) continue;
    components.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `wpm:${p.pollId}:${sig}:${places}:${m}`,
          placeholder: p.pool.length > MENU ? `${clip(label(offered[0].i), 60)} to ${clip(label(offered[offered.length - 1].i), 60)}` : 'Choose from the list',
          min_values: 1,
          max_values: Math.min(left, offered.length),
          options: offered.map(({ o, i }) => ({ label: optionLabel(o), value: String(i), ...(p.emojis?.get(optionKey(o)) ? { emoji: p.emojis.get(optionKey(o)) } : {}) })),
        },
      ],
    });
  }
  components.push({
    type: 1,
    components: [
      ...(p.draft.length ? [{ type: 2, style: 3, label: p.draft.length === 1 ? 'That’s my pick' : 'Those are my picks', custom_id: `wpd:${p.pollId}:${sig}:${places}` }] : []),
      { type: 2, style: 2, label: 'Surprise us', custom_id: `wps:${p.pollId}` },
      ...(p.draft.length ? [{ type: 2, style: 2, label: 'Start over', custom_id: `wpx:${p.pollId}:${sig}:` }] : []),
    ],
  });
  return { content: `${p.note ? `${p.note} ` : ''}${have}${next}`, components };
}

/** The place in the cycle after `last`, the kind that ran (or is set to run) most recently. `at` settles which one when a kind is in the cycle twice. */
export function cyclePlace(cfg: Pick<WinnersPickConfig, 'cycle' | 'at'>, last: WeeklyKind | null): number {
  const n = cfg.cycle.length;
  if (!n) return 0;
  if (cfg.at != null && (last === null || cfg.cycle[(cfg.at + n - 1) % n] === last)) return cfg.at;
  return last ? (cfg.cycle.indexOf(last) + 1) % n : 0;
}

/** The kind a round is for, after a competition of kind `ended`. Null: anything on the list. */
export function roundKind(cfg: Pick<WinnersPickConfig, 'order' | 'cycle' | 'at'>, ended: WeeklyKind | null): WeeklyKind | null {
  if (cfg.order === 'cycle') return cfg.cycle[cyclePlace(cfg, ended)] ?? null;
  return cfg.order === 'any' ? null : (ended ?? 'skill');
}

const everyBoss = () => BOSSES.map((b) => ({ type: 'boss' as const, metric: b.key }));
const everySkill = () => SKILLS.filter((s) => s !== 'overall').map((s) => ({ type: 'skill' as const, metric: s }));

/** What the pickers may choose from: the clan's list, only its `kind` when the round is for one, else every one of that kind. */
export function pickPool(cfg: Pick<WinnersPickConfig, 'pool'>, kind: WeeklyKind | null): PoolEntry[] {
  if (kind === null) return cfg.pool.length ? cfg.pool : [...everySkill(), ...everyBoss()];
  const own = cfg.pool.filter((o) => (kindOf(o) ?? kind) === kind);
  if (own.length) return own;
  if (kind === 'skill') return everySkill();
  if (kind === 'efficiency') return EFFICIENCY_METRICS.map((m) => ({ type: 'efficiency' as const, metric: m.key }));
  // A Boss Rush or item hunt can't be made up: with none on the list, it is any boss.
  return everyBoss();
}

/** `n` distinct entries of `pool`, at random: what the pool picks when nobody did. */
export function randomFrom<T>(pool: T[], n: number, rand: () => number = Math.random): T[] {
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.max(0, n));
}

/** When the next competition starts, once it is decided at `now` and the one before it ends at `lastEnd`. */
export function nextStart(cfg: Pick<WinnersPickConfig, 'start' | 'startDelayHours' | 'startDay' | 'startHour'>, now: number, lastEnd: number | null): number {
  const soonest = Math.max(nextHour(now), (lastEnd ?? 0) + (cfg.start === 'gap' ? cfg.startDelayHours * 3_600_000 : 0));
  if (cfg.start !== 'day') return soonest;
  const d = new Date(soonest);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((cfg.startDay - d.getUTCDay() + 7) % 7), cfg.startHour);
  return at < soonest ? at + 7 * 86_400_000 : at;
}

export interface PlannedRound {
  kind: WeeklyKind | null;
  /** When the winner starts picking, when it is decided at the latest, and when it runs. */
  picking: number;
  decided: number;
  start: number;
  end: number;
  /** Hours with nothing running before it. */
  gap: number;
}

/**
 * The next rounds if everyone takes all the time they have: what the settings page shows, so a gap is
 * seen before it happens. `last` is the competition running now, or the last one that ended.
 */
export function planRounds(cfg: WinnersPickConfig, last: { kind: WeeklyKind | null; start: number; end: number }, now: number, rounds = 3): PlannedRound[] {
  const own = cfg.order === 'cycle' && cfg.turn === 'own';
  const vote = cfg.maxPicks > 1 || cfg.pickers > 1 ? cfg.pollHours : 0;
  const out: PlannedRound[] = [];
  let at = cfg.at;
  let before = last;
  for (let i = 0; i < rounds; i++) {
    const place = cyclePlace({ cycle: cfg.cycle, at }, before.kind);
    const kind = roundKind({ ...cfg, at }, before.kind);
    if (cfg.order === 'cycle') at = (place + 1) % cfg.cycle.length;
    // Its winner is known once the last of that kind has ended: with one kind in the cycle, that is the one before it.
    const early = own && new Set(cfg.cycle).size > 1 && before.kind !== kind;
    const picking = Math.max(now, early ? before.start : before.end);
    const decided = picking + (cfg.pickHours + vote) * 3_600_000;
    const start = nextStart(cfg, decided, before.end);
    const end = start + ((kind && cfg.setups[kind]?.hours) ?? cfg.lengthDays * 24) * 3_600_000;
    out.push({ kind, picking, decided, start, end, gap: Math.round((start - before.end) / 3_600_000) });
    before = { kind: kind ?? before.kind, start, end };
  }
  return out;
}

/** "the next Skill of the Week", for a round's own words. */
export const nextOf = (kind: WeeklyKind | null | undefined) => (kind ? `the next ${kind === 'boss' ? 'Boss of the Week' : kind === 'skill' ? 'Skill of the Week' : KIND_LABEL[kind]}` : 'what comes next');

/** The question a winner's-pick vote asks. */
export function winnersPickQuestion(kind: WeeklyKind | null): string {
  return kind ? `Next ${kind === 'boss' ? 'Boss of the Week' : kind === 'skill' ? 'Skill of the Week' : KIND_LABEL[kind]}: pick one` : 'What should the next competition be?';
}
