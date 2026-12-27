// Clan polls: members vote on the next competition, on the site and in Discord: Anvil's own message with
// vote buttons, or Discord's native poll where the clan runs its own bot (its clicks never reach Anvil).
//
// Pure. The tables, Discord calls and the cron step live in lib/clanPollsDb.
//
// A poll's options are competitions: a skill or a boss (or several counted together), an efficiency race,
// or one the clan has run before (a Boss Rush, an item hunt), which runs again as it was. When it closes, the top option (or the
// top N, run one after another) becomes the next competition, set up from an earlier one. A poll
// can also be the "winner's pick": the last competition's winner chooses the options, and the
// result sets up the next one, round after round until staff pause it.

import { BOSSES, EFFICIENCY_METRICS, SKILLS, weeklyMetricLabel, weeklyMetricParts } from './constants.ts';
import { checkWeeklyMetric } from './weeklyMetricInput.ts';

export const MAX_OPTIONS = 10; // Discord's limit for a native poll
export const MAX_QUESTION = 300; // Discord's limit
export const MAX_ANSWER = 55; // Discord's limit
export const MAX_POLL_HOURS = 24 * 14;
export const MAX_LENGTH_DAYS = 28;
export const MAX_SERIES = 5;
export const MAX_POOL = 60;

export type PollStatus = 'picking' | 'open' | 'closed' | 'tied' | 'done' | 'cancelled';
export type PollKind = 'staff' | 'winners_pick';
export type ResultMode = 'winner' | 'series';
export type MakeMode = 'auto' | 'ask';
/** 'run': one of the clan's own competitions, run again; its metric is that competition's id. */
export type OptionType = 'skill' | 'boss' | 'efficiency' | 'run';

export interface PollOption {
  id: string;
  type: OptionType;
  /** One key, or several comma-separated that count together (lib/constants metricKeys). */
  metric: string;
  /** 'run' only, written by the server (lib/clanPollsDb resolveOptions): the competition's name and picture. */
  label?: string;
  icon?: string | null;
  /** 'run' only, set by the server: a treasurer or admin approved running it again with its prizes and fee. */
  money?: boolean;
}

export function isMetric(type: unknown, metric: unknown): type is OptionType {
  if (typeof metric !== 'string') return false;
  if (type === 'skill' || type === 'boss') return checkWeeklyMetric(type, metric).ok;
  if (type === 'efficiency') return EFFICIENCY_METRICS.some((m) => m.key === metric);
  return type === 'run' && /^[1-9]\d{0,8}$/.test(metric);
}

/** What an option is called. Several together name as many as fit, then count the rest: "Vorkath + Zulrah + 3 more". */
export function optionLabel(o: Pick<PollOption, 'type' | 'metric' | 'label'>): string {
  if (o.type === 'run') return (o.label ?? 'An earlier competition').slice(0, MAX_ANSWER);
  const full = weeklyMetricLabel(o.type, o.metric);
  if (full.length <= MAX_ANSWER) return full;
  const parts = weeklyMetricParts(o.type, o.metric);
  for (let n = parts.length - 1; n > 0; n--) {
    const short = `${parts.slice(0, n).join(' + ')} + ${parts.length - n} more`;
    if (short.length <= MAX_ANSWER) return short;
  }
  return full.slice(0, MAX_ANSWER);
}

export const optionKey = (o: Pick<PollOption, 'type' | 'metric'>) => `${o.type}:${o.metric}`;

/** The same several stats in another order are the same option. */
const sameKey = (o: Pick<PollOption, 'type' | 'metric'>) => `${o.type}:${o.metric.split(',').sort().join(',')}`;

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
    const { label, icon } = r as { label?: unknown; icon?: unknown };
    out.push({
      id: String(out.length + 1),
      type,
      metric: metric as string,
      ...(type === 'run' && typeof label === 'string' ? { label: label.slice(0, MAX_ANSWER), icon: typeof icon === 'string' ? icon : null } : {}),
      ...(stored && type === 'run' && (r as { money?: unknown }).money === true ? { money: true } : {}),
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

/** Start and end of each competition a result makes: one after another, `lengthDays` each. */
export function scheduleWindows(startMs: number, lengthDays: number, n: number): { startDate: string; endDate: string }[] {
  const len = Math.max(1, Math.min(MAX_LENGTH_DAYS, Math.round(lengthDays))) * 86_400_000;
  return Array.from({ length: n }, (_, i) => ({
    startDate: new Date(startMs + i * len).toISOString(),
    endDate: new Date(startMs + (i + 1) * len).toISOString(),
  }));
}

/** The next whole hour after `now`: where a result with no start time set begins. */
export function nextHour(now: number): number {
  return Math.ceil((now + 60_000) / 3_600_000) * 3_600_000;
}

/** The body of a native Discord poll. `hours` is how long it stays open (Discord counts in hours). */
export function discordPollBody(question: string, options: PollOption[], hours: number, multi: boolean) {
  return {
    question: { text: question.slice(0, MAX_QUESTION) },
    answers: options.map((o) => ({ poll_media: { text: optionLabel(o) } })),
    duration: Math.max(1, Math.min(MAX_POLL_HOURS, Math.round(hours))),
    allow_multiselect: multi,
    layout_type: 1,
  };
}

// ── The Discord message with vote buttons ───────────────────────────────────────────────────────

const GOLD = 0xe0aa1e;
const BAR = 10;

/** `pv:<poll>:<option>`: a vote button. */
export function parsePollButton(customId: string): { pollId: number; optionId: string } | null {
  const m = /^pv:(\d{1,9}):(\d{1,3})$/.exec(customId);
  return m ? { pollId: Number(m[1]), optionId: m[2] } : null;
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
}

/** The poll as the channel sees it now: votes so far and a button each while open, then the result. */
export function pollMessage(p: PollMessageInput) {
  const open = p.status === 'open';
  const chosen = new Set(p.chosen ?? []);
  const top = Math.max(1, ...p.options.map((o) => p.counts.get(o.id) ?? 0));
  const lines = p.options.map((o) => {
    const n = p.counts.get(o.id) ?? 0;
    const full = n === 0 ? 0 : Math.max(1, Math.round((n / top) * BAR));
    return `**${optionLabel(o)}**${chosen.has(o.id) ? ' (won)' : ''}\n${'▰'.repeat(full)}${'▱'.repeat(BAR - full)} ${n}`;
  });
  const names = (ids: string[] | undefined) => p.options.filter((o) => ids?.includes(o.id)).map(optionLabel).join(', ');
  const voted = `${p.voters} ${p.voters === 1 ? 'person has' : 'people have'} voted.`;
  // Discord draws <t:…:R> as "in 14 hours" and keeps it right on its own.
  const closes = p.closesAt ? ` Closes <t:${Math.floor(Date.parse(p.closesAt) / 1000)}:R>.` : '';
  const foot = open
    ? `${voted}${closes}${p.multi ? ' Pick as many as you like.' : ''} Press your pick again to take it back.`
    : p.status === 'cancelled'
      ? 'This poll was cancelled.'
      : p.status === 'tied'
        ? p.voters === 0
          ? 'The vote has closed. Nobody voted, so staff are picking.'
          : `The vote has closed. Tied between ${names(p.tied)}, so staff are picking.`
        : `The vote has closed. ${names(p.chosen)} won.`;
  const rows: { type: number; components: unknown[] }[] = [];
  if (open) {
    const buttons = p.options.map((o) => ({ type: 2, style: 2, label: optionLabel(o), custom_id: `pv:${p.id}:${o.id}` }));
    for (let i = 0; i < buttons.length; i += 5) rows.push({ type: 1, components: buttons.slice(i, i + 5) });
    if (p.link) rows.push({ type: 1, components: [{ type: 2, style: 5, label: 'Vote on the site', url: p.link }] });
  }
  return {
    embeds: [{ title: p.question.slice(0, 256), description: `${lines.join('\n')}\n\n${foot}`, color: GOLD }],
    components: rows,
    allowed_mentions: { parse: [] as never[] },
  };
}

/** What a press leaves the person voting for: their pick swapped, or taken back when pressed again. */
export function pressVote(mine: string[], optionId: string, multi: boolean): string[] {
  if (mine.includes(optionId)) return multi ? mine.filter((id) => id !== optionId) : [];
  return multi ? [...mine, optionId] : [optionId];
}

// ── Winner's pick ───────────────────────────────────────────────────────────────────────────────

export const WINNERS_PICK_KEY = 'winners_pick';

export type PoolEntry = Omit<PollOption, 'id'>;

export interface WinnersPickConfig {
  on: boolean;
  paused: boolean;
  /** How many of the finishers pick: 1 is the winner alone. */
  pickers: number;
  /** How many options each of them may pick. */
  maxPicks: number;
  /** What they may pick from. Empty means any boss after a competition on bosses or drops, else any skill. */
  pool: PoolEntry[];
  /** Hours they have to pick before the pool picks for them. */
  pickHours: number;
  /** Hours the vote stays open, when there is more than one option. */
  pollHours: number;
  multi: boolean;
  make: MakeMode;
  lengthDays: number;
  /** Hours after the vote closes that the next competition starts. */
  startDelayHours: number;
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
  pickHours: 24,
  pollHours: 48,
  multi: false,
  make: 'auto',
  lengthDays: 7,
  startDelayHours: 0,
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
  return {
    on: r.on === true,
    paused: r.paused === true,
    pickers: clampInt(r.pickers, 1, 5, d.pickers),
    maxPicks: clampInt(r.maxPicks, 1, 5, d.maxPicks),
    pool: cleanOptions(r.pool, MAX_POOL).map(({ id: _id, ...rest }) => rest),
    pickHours: clampInt(r.pickHours, 1, 168, d.pickHours),
    pollHours: clampInt(r.pollHours, 1, MAX_POLL_HOURS, d.pollHours),
    multi: r.multi === true,
    make: r.make === 'ask' ? 'ask' : 'auto',
    lengthDays: clampInt(r.lengthDays, 1, MAX_LENGTH_DAYS, d.lengthDays),
    startDelayHours: clampInt(r.startDelayHours, 0, 168, d.startDelayHours),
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

/** What the pickers may choose from: the clan's pool, else every metric of the finished competition's kind. */
export function pickPool(cfg: Pick<WinnersPickConfig, 'pool'>, finishedType: string): PoolEntry[] {
  if (cfg.pool.length > 0) return cfg.pool;
  if (finishedType === 'boss' || finishedType === 'hunt') return BOSSES.map((b) => ({ type: 'boss' as const, metric: b.key }));
  return SKILLS.filter((s) => s !== 'overall').map((s) => ({ type: 'skill' as const, metric: s }));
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

/** The question a winner's-pick vote asks. */
export function winnersPickQuestion(type: OptionType | null): string {
  return type === 'boss' ? 'Next Boss of the Week: pick one' : type === 'skill' ? 'Next Skill of the Week: pick one' : 'What should the next competition be?';
}
