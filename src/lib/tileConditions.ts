/**
 * Conditions on a raid, kill, drop or log tile: which raids and modes count, per-raid time / party /
 * scale / challenge-time bars, and tile-wide rules (nobody dies, teammates in the raid, the player's
 * count when the event started).
 *
 * This is the contract between the creator UI, the site's judging (lib/pluginFacts) and the plugin's
 * `raid` fact. Pure: no database, so the UI and tests import it freely.
 *
 * The plugin reports what it saw on every raid clear ({@link RaidRun}); the site decides. Nothing
 * here is judged in the client, so a rule change never needs a plugin release.
 */
import type { GearRules } from '@/lib/gearRules';
import type { InvocationRule } from '@/lib/toaInvocations';
import type { RaidId, RaidModeId, RunId } from '@/lib/tileCreatorConfig';
import { roomLabel, roomsOf, roomTimes } from '@/lib/raidRooms';

export type { RaidId, RaidModeId, RunId };

/** Party size against a number: exactly, at least or at most. */
export interface PartyBar {
  op: 'eq' | 'gte' | 'lte';
  n: number;
}

/**
 * One raid on the tile and the bar its clears must clear. `modes` for CoX (normal|cm), ToB
 * (entry|normal|hard) and TFA (normal). ToA is picked by raid level instead: `toa`.
 */
export interface RaidPick {
  raid: RaidId;
  modes?: RaidModeId[];
  /**
   * ToA only: the level the raid ENDS at (after a missed timer's penalty) against `min` — at least it
   * (`op` absent or 'gte'), exactly it ('eq') or at most it ('lte') — and whether Entry (<150) counts.
   */
  toa?: ToaBar;
  /**
   * Under this many seconds. A run (lib/runKinds): at most this many, on the time the `depth` was
   * cleared (the game's own delve / wave times added up), not the whole run.
   */
  under?: number | null;
  /** A run only: it reached at least this delve / wave in one run (RUN_DEPTH's range). */
  depth?: number | null;
  /**
   * A run only, instead of a depth: every wave (delve) cleared counts one towards the tile, those from
   * `from` to `upTo` (lib/runCount). A run to wave 11 on "waves 1 to 8" adds 8.
   */
  waves?: WaveRange | null;
  /** CoX CM / ToB HM only: inside the game's challenge time for the party (see challengeSeconds). */
  challenge?: boolean;
  party?: PartyBar | null;
  /** CoX only: scaled to at least this team size. */
  scale?: number | null;
  /**
   * CoX, ToB, ToA: one room (lib/raidRooms) done under this many seconds, by the game's own room
   * time. The clear still has to pass the pick's other bars.
   */
  room?: { id: string; under: number } | null;
}

/** The waves of a run that count: from `from` (1 when absent) to `upTo` (none = no end). */
export interface WaveRange {
  from?: number | null;
  upTo?: number | null;
}

/** The waves one run reaching `dl` adds inside a range: none past the last that counts, none before the first. */
export function wavesInRange(dl: number, range: WaveRange): number {
  const from = Math.max(1, range.from ?? 1);
  const top = range.upTo != null ? Math.min(dl, range.upTo) : dl;
  return Math.max(0, Math.floor(top) - from + 1);
}

/** "waves 1 to 8", "delves 9 and deeper", "every wave". */
export function waveRangeWords(id: RunId, range: WaveRange): string {
  const w = RUN_DEPTH[id].word;
  const from = range.from ?? 1;
  if (range.upTo != null) return range.upTo === from ? `${w} ${from} only` : `${w}s ${from} to ${range.upTo}`;
  return from > 1 ? `${w}s ${from} and deeper` : `every ${w}`;
}

/** What one run adds to a tile: its waves in range for a waves pick, else one. */
export function runPickCredit(pick: Pick<RaidPick, 'raid' | 'waves'>, run: Pick<RaidRun, 'dl'>): number {
  // Never past the run's deepest depth: a report claiming wave 900 counts as the last wave there is.
  const cap = isRunId(pick.raid) ? RUN_DEPTH[pick.raid].max : 0;
  return pick.waves ? wavesInRange(Math.min(run.dl ?? 0, cap), pick.waves) : 1;
}

/** A ToA raid level bar. `min` is the level compared against, whatever `op` says. */
export interface ToaBar {
  min: number;
  entry: boolean;
  op?: 'gte' | 'eq' | 'lte';
}

/** The most players each raid takes: the party-size field stops there. */
export const RAID_PARTY_MAX: Record<RaidId, number> = { cox: 100, tob: 5, toa: 8, tfa: 8, doom: 1, colo: 1, inferno: 1, caves: 1 };

/**
 * A run's depth: what one step is called and the range a tile can ask for. Doom's deep delves (8+)
 * go on with no cap; the wave kinds end at their last wave (Colosseum 12, Inferno 69, Fight Caves 63).
 */
/** A run's id (lib/runKinds), not a raid's. Kept here so this file imports types only. */
export const isRunId = (id: string | null | undefined): id is RunId => !!id && Object.prototype.hasOwnProperty.call(RUN_DEPTH, id);

export const RUN_DEPTH: Record<RunId, { word: 'delve' | 'wave'; min: number; max: number; start: number }> = {
  doom: { word: 'delve', min: 1, max: 300, start: 8 },
  colo: { word: 'wave', min: 1, max: 12, start: 12 },
  inferno: { word: 'wave', min: 1, max: 69, start: 69 },
  caves: { word: 'wave', min: 1, max: 63, start: 63 },
};

/** The player's own count of the thing when the event started: under or over a number. */
export interface StartCount {
  op: 'lt' | 'gt';
  n: number;
}

export interface TileConditions {
  v: 1;
  /** A raid tile: any one of these, each with its own bar. */
  raids?: RaidPick[];
  /** Every raid: nobody in the party dies. */
  noDeaths?: boolean;
  /** Every raid: at least `min` players from the team inside, or `all` the party on the team. */
  mates?: { min: number } | { all: true } | null;
  /** Several teammates in one raid: each of them counts it ('each', the default), or it counts once. */
  shared?: 'each' | 'together';
  /** Kill / raid / log tiles: the count when the event started. */
  startCount?: StartCount | null;
  /** Drop tiles whose items come from ToA: the raid the drop came from ended at this level or more. */
  toaLevel?: ToaBar | null;
  /** Kill, timed and raid tiles: what the encounter may use (lib/gearRules), judged on the site. */
  gear?: GearRules | null;
  /**
   * Raid, kill, drop and timed tiles from ToA: invocations the run must have on and must not
   * (lib/toaInvocations), read from the party's Invocations tab and judged on the site.
   */
  toaInvos?: InvocationRule | null;
  /** Kill tiles: the kills in a row with no death between them (lib/deathlessStreak). */
  streak?: { anyDeath?: boolean } | null;
}

// ─── The game's numbers ──────────────────────────────────────────────────────────────────────

/** ToA: the mode a raid level is. Entry below 150, Normal 150–299, Expert 300 and up. */
export function toaModeFor(level: number): 'entry' | 'normal' | 'expert' {
  return level >= 300 ? 'expert' : level >= 150 ? 'normal' : 'entry';
}

/** CoX Challenge Mode target time by scaled team size (the wiki's table). */
const COX_CM_BANDS: { upTo: number; sec: number }[] = [
  { upTo: 1, sec: 70 * 60 },
  { upTo: 2, sec: 65 * 60 },
  { upTo: 3, sec: 50 * 60 },
  { upTo: 4, sec: 45 * 60 },
  { upTo: 10, sec: 42 * 60 },
  { upTo: 15, sec: 45 * 60 },
  { upTo: 23, sec: 60 * 60 },
  { upTo: Infinity, sec: 80 * 60 },
];

/** ToB Hard Mode challenge time by party size, 1 to 5. */
const TOB_HM_SECONDS: Record<number, number> = { 1: 70 * 60, 2: 35 * 60, 3: 30 * 60, 4: 27 * 60, 5: 25 * 60 };

/**
 * The challenge time a clear has to beat, or null where the game sets none (Normal CoX, ToB other
 * than Hard Mode, ToA, TFA). CoX goes by the size the raid was scaled to; ToB by the party.
 */
export function challengeSeconds(raid: RaidId, mode: RaidModeId, size: number): number | null {
  if (!Number.isFinite(size) || size < 1) return null;
  if (raid === 'cox' && mode === 'cm') return COX_CM_BANDS.find((b) => size <= b.upTo)!.sec;
  if (raid === 'tob' && mode === 'hard') return TOB_HM_SECONDS[Math.min(5, Math.floor(size))] ?? null;
  return null;
}

/** Which conditions a raid card can offer: the menu lists only these. */
export function raidOffers(raid: RaidId, modes: RaidModeId[]): { under: true; party: boolean; challenge: boolean; scale: boolean; depth: boolean; room: boolean } {
  return {
    room: roomsOf(raid).length > 0,
    under: true,
    // Runs are solo, and go by depth.
    party: !isRunId(raid),
    depth: isRunId(raid),
    challenge: (raid === 'cox' && modes.includes('cm')) || (raid === 'tob' && modes.includes('hard')),
    scale: raid === 'cox',
  };
}

// ─── What the plugin saw ─────────────────────────────────────────────────────────────────────

/**
 * One raid clear, as the plugin's `raid` fact reports it. `mode` is the one the completion line
 * named (ToA: from `lvl`). Absent numbers were not seen; a bar that needs one then refuses.
 */
export interface RaidRun {
  raid: RaidId;
  mode: RaidModeId;
  /** Clear time in seconds. */
  sec?: number | null;
  /** Players inside the raid. */
  party?: number | null;
  /** CoX: the team size the raid was scaled to. */
  scale?: number | null;
  /** Party deaths seen. */
  deaths?: number | null;
  /** ToA: the level at the chest. */
  lvl?: number | null;
  /** Teammates (the player's own team) inside, the player included. */
  mates?: number | null;
  /** Everyone inside is on the team. */
  allMates?: boolean | null;
  /** A run: the deepest delve / wave cleared (on a death, the last one cleared before it). */
  dl?: number | null;
  /** A run: seconds after each delve / wave cleared, added up (index 0 = after the first). */
  sp?: number[] | null;
  /** The game's room lines sent with the clear (lib/raidRooms reads them). */
  rm?: string[] | null;
}

export type Refusal = { ok: false; why: string };
export type Verdict = { ok: true; pick: RaidPick } | Refusal;

const no = (why: string): Refusal => ({ ok: false, why });

function partyOk(bar: PartyBar, n: number): boolean {
  return bar.op === 'eq' ? n === bar.n : bar.op === 'gte' ? n >= bar.n : n <= bar.n;
}

export function partyWords(bar: PartyBar): string {
  if (bar.op === 'eq') return bar.n === 1 ? 'solo' : bar.n === 2 ? 'duo' : bar.n === 3 ? 'trio' : `${bar.n} players`;
  return bar.op === 'gte' ? `${bar.n}+ players` : `up to ${bar.n} players`;
}

export function clockWords(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Does this one raid pick take the run? The first refusal, in plain words, when not. */
export function pickAccepts(pick: RaidPick, run: RaidRun): { ok: true } | Refusal {
  if (pick.raid !== run.raid) return no('a different raid');
  if (isRunId(run.raid)) return runAccepts(pick, run, run.raid);
  if (run.raid === 'toa') {
    const bar = pick.toa ?? { min: 150, entry: false };
    if (run.lvl == null) return no('the raid level was not seen');
    const r = toaLevelAllows(bar, run.lvl);
    if (!r.ok) return r;
  } else if (!(pick.modes ?? []).includes(run.mode)) {
    return no(`${run.mode === 'cm' ? 'Challenge Mode' : run.mode === 'hard' ? 'Hard Mode' : run.mode === 'entry' ? 'Entry Mode' : 'Normal'} does not count here`);
  }
  if (pick.party) {
    if (run.party == null) return no('the party size was not seen');
    if (!partyOk(pick.party, run.party)) return no(`party of ${run.party}, needs ${partyWords(pick.party)}`);
  }
  if (pick.scale && pick.raid === 'cox') {
    if (run.scale == null) return no('the raid scale was not seen');
    if (run.scale < pick.scale) return no(`scaled to ${run.scale}, needs ${pick.scale}+`);
  }
  if (pick.under != null) {
    if (run.sec == null) return no('the clear time was not seen');
    if (run.sec >= pick.under) return no(`${clockWords(run.sec)}, needs under ${clockWords(pick.under)}`);
  }
  if (pick.challenge) {
    const size = run.raid === 'cox' ? run.scale ?? run.party : run.party;
    const limit = size != null ? challengeSeconds(run.raid, run.mode, size) : null;
    if (limit == null) return no('no challenge time for this run');
    if (run.sec == null) return no('the clear time was not seen');
    if (run.sec > limit) return no(`${clockWords(run.sec)}, the challenge time is ${clockWords(limit)}`);
  }
  if (pick.room) {
    const label = roomLabel(run.raid, pick.room.id);
    const sec = roomSeconds(pick, run);
    if (sec == null) return no(`the ${label} room time was not seen`);
    if (sec >= pick.room.under) return no(`${label} took ${clockWords(sec)}, needs under ${clockWords(pick.room.under)}`);
  }
  return { ok: true };
}

/** The game's time for the pick's room in this clear, or null when the pick has none or it wasn't seen. */
export function roomSeconds(pick: Pick<RaidPick, 'raid' | 'room'>, run: Pick<RaidRun, 'rm' | 'sec'>): number | null {
  if (!pick.room) return null;
  return roomTimes(pick.raid, run.rm, run.sec).find((t) => t.room === pick.room!.id)?.sec ?? null;
}

/**
 * A run against a pick, judged at the pick's depth only: deep enough (at least the first step, or
 * the pick's depth), then the time that depth was cleared at, at most the pick's time. Going deeper
 * never hurts: what happened after the depth is not looked at.
 */
function runAccepts(pick: RaidPick, run: RaidRun, id: RunId): { ok: true } | Refusal {
  const word = RUN_DEPTH[id].word;
  const need = pick.depth ?? null;
  if (run.dl == null) return no(`the ${word} reached was not seen`);
  if (pick.waves) {
    const from = pick.waves.from ?? 1;
    return wavesInRange(run.dl, pick.waves) > 0 ? { ok: true } : no(run.dl < 1 ? `no ${word} was cleared` : `reached ${word} ${run.dl}, ${word}s count from ${from}`);
  }
  if (run.dl < (need ?? 1)) return no(need ? `reached ${word} ${run.dl}, needs ${need}` : `no ${word} was cleared`);
  if (pick.under != null) {
    const sec = runSeconds(pick, run);
    if (sec == null) return no(`the ${word} times weren't all seen`);
    if (sec > pick.under) return no(`${need ? `${word} ${need}` : 'the run'} took ${clockWords(sec)}, needs ${clockWords(pick.under)} or less`);
  }
  return { ok: true };
}

/**
 * The time a run is judged and ranked on: the game's own delve / wave times added up to the moment
 * the pick's depth was cleared (walking and loot choices between them don't count). No depth on the
 * pick: the whole run's. Null when not seen.
 */
export function runSeconds(pick: Pick<RaidPick, 'depth'>, run: Pick<RaidRun, 'sec' | 'sp'>): number | null {
  const need = pick.depth ?? null;
  if (need == null) return run.sec ?? null;
  const sp = run.sp ?? [];
  const t = sp.length >= need ? sp[need - 1] : null;
  return t != null && Number.isFinite(t) && t > 0 ? t : null;
}

export function toaBarWords(bar: ToaBar): string {
  const op = bar.op ?? 'gte';
  return op === 'eq' ? `exactly ${bar.min}` : op === 'lte' ? `${bar.min} or lower` : `${bar.min}+`;
}

/** A ToA level against a bar: the level compared by `op`, or an Entry run (<150) when Entry is ticked. */
export function toaLevelAllows(bar: ToaBar, lvl: number): { ok: true } | Refusal {
  const op = bar.op ?? 'gte';
  const entryRun = lvl < 150;
  const hit = op === 'eq' ? lvl === bar.min : op === 'lte' ? lvl <= bar.min : lvl >= bar.min;
  // An Entry run counts only when Entry is ticked, whatever the bar says; above Entry the bar decides.
  if (entryRun) return bar.entry ? { ok: true } : no('Entry Mode does not count here');
  return hit ? { ok: true } : no(`raid level ${lvl}, needs ${toaBarWords(bar)}`);
}

/** The tile-wide rules a run must also pass (deaths, teammates). Start counts are judged elsewhere. */
export function runPassesTileRules(c: TileConditions, run: RaidRun): { ok: true } | Refusal {
  if (c.noDeaths) {
    if (run.deaths == null) return no('deaths were not tracked for this raid');
    if (run.deaths > 0) return no(`${run.deaths} death${run.deaths === 1 ? '' : 's'} in the party`);
  }
  if (c.mates && 'all' in c.mates) {
    if (!run.allMates) return no('not everyone in the raid was on the team');
  } else if (c.mates) {
    if (run.mates == null) return no('teammates were not seen');
    if (run.mates < c.mates.min) return no(`${run.mates} of the team inside, needs ${c.mates.min}`);
  }
  return { ok: true };
}

/** How far a clear got through a pick's checks before one refused it: level or mode, party, scale, then time. */
function refusalStage(pick: RaidPick, run: RaidRun): number {
  const levelOk = run.raid === 'toa' ? run.lvl != null && toaLevelAllows(pick.toa ?? { min: 150, entry: false }, run.lvl).ok : (pick.modes ?? []).includes(run.mode);
  if (!levelOk) return 0;
  if (pick.party && (run.party == null || !partyOk(pick.party, run.party))) return 1;
  if (pick.scale && pick.raid === 'cox' && (run.scale == null || run.scale < pick.scale)) return 2;
  return 3;
}

/** A raid tile's verdict on one clear: the first pick that takes it, or why none did. */
export function judgeRaidRun(c: TileConditions, run: RaidRun): Verdict {
  const picks = (c.raids ?? []).filter((p) => p.raid === run.raid);
  if (picks.length === 0) return no('this raid is not on the tile');
  // Several setups of one raid ("solo under 19:00 or 4-man under 17:00"): when none takes the clear,
  // the reason given is the one from the setup that got furthest (a 4-man 17:30 is "needs under
  // 17:00", not "needs solo"). Ties go to the first setup.
  let first: Refusal | null = null;
  let firstStage = -1;
  for (const pick of picks) {
    const r = pickAccepts(pick, run);
    if (!r.ok) {
      const stage = refusalStage(pick, run);
      if (stage > firstStage) {
        first = r;
        firstStage = stage;
      }
      continue;
    }
    // A run that reached its depth was deathless up to it: a death ends the run, and `dl` is the
    // last step cleared before it. Only a run with no depth asked is refused for its deaths. A run is
    // solo, so a tile's teammates rule is for its raids (a tile can hold both).
    const tile = runPassesTileRules(isRunId(run.raid) ? { ...c, mates: null, ...(pick.depth != null || pick.waves ? { noDeaths: false } : {}) } : c, run);
    if (!tile.ok) return tile;
    return { ok: true, pick };
  }
  return first!;
}

/** The player's count when the event started vs the bar. Null start = unknown: allowed, the clear's own count line decides. */
export function startCountAllows(bar: StartCount, startCount: number | null): boolean {
  if (startCount == null) return true;
  return bar.op === 'lt' ? startCount < bar.n : startCount > bar.n;
}

/**
 * Proof from the game's own count line: a clear or kill that reads `count` means they had count - 1
 * before it. "Under 1" (a first) needs the line to read 1; "over 50" needs 52 or more.
 */
export function countLineAllows(bar: StartCount, count: number): boolean {
  const before = count - 1;
  return bar.op === 'lt' ? before < bar.n : before > bar.n;
}

// ─── Words ───────────────────────────────────────────────────────────────────────────────────

const RAID_SHORT: Record<RaidId, string> = { cox: 'CoX', tob: 'ToB', toa: 'ToA', tfa: 'TFA', doom: 'Doom', colo: 'Colosseum', inferno: 'Inferno', caves: 'Fight Caves' };

/** "Delve level" / "Wave reached": what a run is called to people (never a raid). */
export function runKindLabel(id: RunId): string {
  return RUN_DEPTH[id].word === 'delve' ? 'Delve level' : 'Wave reached';
}

/** "Doom of Mokhaiotl, delve 16, in 20:00 or less" / "Inferno, wave 69". */
export function runPickWords(p: RaidPick): string {
  const id = p.raid as RunId;
  const word = RUN_DEPTH[id].word;
  const place = { doom: 'Doom of Mokhaiotl', colo: 'Fortis Colosseum', inferno: 'Inferno', caves: 'Fight Caves' }[id];
  const parts = [place];
  if (p.waves) parts.push(`${word}s cleared, ${waveRangeWords(id, p.waves)} count${p.waves.upTo === p.waves.from && p.waves.upTo != null ? 's' : ''}`);
  else if (p.depth != null) parts.push(`${word} ${p.depth}`);
  if (p.under != null) parts.push(`in ${clockWords(p.under)} or less`);
  return parts.join(', ');
}

/** "CoX CM inside its challenge time" / "solo ToA at 300+" / "ToB Hard Mode, 4+ players, under 30:00". */
export function pickWords(p: RaidPick): string {
  if (isRunId(p.raid)) return runPickWords(p);
  const parts: string[] = [];
  let name = RAID_SHORT[p.raid];
  if (p.raid === 'toa') {
    const bar = p.toa ?? { min: 150, entry: false };
    name += ` at ${toaBarWords(bar)}${bar.entry ? ' or Entry' : ''}`;
  } else if (p.modes?.length) {
    const ms = p.modes.map((m) => (m === 'cm' ? 'CM' : m === 'hard' ? 'HM' : m === 'entry' ? 'Entry' : 'Normal'));
    if (!(ms.length === 1 && ms[0] === 'Normal')) name += ` ${ms.join('/')}`;
  }
  if (p.party?.op === 'eq' && p.party.n <= 3) name = `${partyWords(p.party)} ${name}`;
  else if (p.party) parts.push(partyWords(p.party));
  if (p.scale && p.raid === 'cox') parts.push(`scaled to ${p.scale}+`);
  if (p.under != null) parts.push(`under ${clockWords(p.under)}`);
  if (p.room) parts.push(`${roomLabel(p.raid, p.room.id)} under ${clockWords(p.room.under)}`);
  if (p.challenge) parts.push('inside its challenge time');
  return [name, ...parts].join(', ');
}

/** One sentence for the whole tile's conditions (after "Clear N of: "). */
export function conditionsSentence(c: TileConditions): string {
  const raids = (c.raids ?? []).map(pickWords);
  const lead = raids.length <= 1 ? raids.join('') : `${raids.slice(0, -1).join('; ')} or ${raids[raids.length - 1]}`;
  const tail: string[] = [];
  if (c.noDeaths) tail.push('Nobody can die.');
  if (c.mates && 'all' in c.mates) tail.push('Everyone inside on the team.');
  else if (c.mates) tail.push(`At least ${c.mates.min} of the team inside${c.shared === 'together' ? ', counted once per raid' : ''}.`);
  if (c.startCount) tail.push(c.startCount.op === 'lt' ? (c.startCount.n === 1 ? 'First-timers only.' : `Only players under ${c.startCount.n} at the start.`) : `Only players over ${c.startCount.n} at the start.`);
  return [lead + (lead ? '.' : ''), ...tail].filter(Boolean).join(' ');
}

/** Parsed from the tile column; null when absent or unreadable. Never throws. */
export function parseConditions(raw: unknown): TileConditions | null {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object' || (v as { v?: unknown }).v !== 1) return null;
  return v as TileConditions;
}

/** True when the tile needs the plugin's `raid` fact to be judged (any raid pick or tile-wide raid rule). */
export function needsRaidFacts(c: TileConditions | null): boolean {
  return !!c && (c.raids?.length ?? 0) > 0;
}
