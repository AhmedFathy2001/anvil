/**
 * Timers CA's memory (PaJau's hub plugin "timers-ca", com.TimersCA): what each of its Boss classes and
 * TimersCAPlugin keep from game event to game event, worked out tick by tick from the tape. Pure, and kept
 * apart from the drawing (timersCa.ts) so a window's put-together (lib/replaySessionRules assembleWindow) can
 * run it over the ticks held before the window and hand the result on (`tca` on the window's first tick).
 *
 * The plugin's events come from the tape: an NPC key new on a tick is its NpcSpawned, one gone its NpcDespawned,
 * the same key with another id its NpcChanged, another animation on the same key its AnimationChanged, a hit on
 * an NPC (the frame's hits) its HitsplatApplied, the seer's overhead text the Hueycoatl's read, a chat line its
 * ChatMessage (a tick's chat rides on the frame after it). Newer Reel adds what has no trace in the scene: the game
 * state's steps (`gsn`, GameStateChanged: Vardorvis stops on any, every boss on the login screen), the client making
 * animation 11700 (`pan`, the Hueycoatl's PostAnimation) and the NPCs that died (`ad`, ActorDeath: Vorkath's isDead).
 * Older tapes stand in for those as before: a live pause tick (`pz`), animation 11700 on a Hueycoatl, Vorkath's
 * health bar at 0. Within a tick these all come before GameTick, as in
 * the client. GameTick subscribers run by priority, then by class name (com.TimersCA.Bosses.* before
 * TimersCAPlugin): Yama (100) and Hydra (10), then the other bosses' own, then the plugin's, then Vorkath's (-10).
 *
 * Names: the plugin matches some NPCs by name ("duke sucellus", "dusk", "alchemical hydra", "Muspah"); the tape
 * has ids, so those are the ids the cache (build 243) gives those names.
 *
 * What the tape can't say: a fight already under way when the tape (and the ticks held before a window or a
 * live join) begins has no start. Its lines stay hidden, as before, until something the plugin times from
 * shows: the next fight's start, or for the bosses with splits the next split's start (Yama's next phase,
 * Duke Sucellus waking, the Hueycoatl's head, Araxxor's and the Maggot King's next kill). A split that began
 * before is drawn blank. Yama's phase number then comes from her health when she is jumped from (over half:
 * the first minion phase), since the count of phases before isn't held.
 */
import { parseInstance, rotateTile, chunkAt, type InstanceTemplate } from '../../instance';
import { gameStateCounts, gameStateSteps, type GameStateCounts } from './gameStates';

export type TimersCaBoss =
  | 'duke'
  | 'leviathan'
  | 'vardorvis'
  | 'whisperer'
  | 'muspah'
  | 'zulrah'
  | 'vorkath'
  | 'hespori'
  | 'grotesque'
  | 'hydra'
  | 'hueycoatl'
  | 'yama'
  | 'amoxliatl'
  | 'araxxor'
  | 'maggotking'
  | 'titans'
  | 'madangel';

/** Every boss, by its class's simple name lower-cased (the panel's `<name>Show` key). Nex is listed by the plugin but has no region, so never shows. */
export const TCA_BOSSES: readonly TimersCaBoss[] = [
  'duke',
  'leviathan',
  'vardorvis',
  'whisperer',
  'muspah',
  'zulrah',
  'vorkath',
  'hespori',
  'grotesque',
  'hydra',
  'hueycoatl',
  'yama',
  'amoxliatl',
  'araxxor',
  'maggotking',
  'titans',
  'madangel',
];

/** Each Boss's `name` (its one line's left text). */
export const TCA_NAMES: Readonly<Record<TimersCaBoss, string>> = {
  duke: 'Duke',
  leviathan: 'Leviathan',
  vardorvis: 'Vardorvis',
  whisperer: 'Whisperer',
  muspah: 'Muspah',
  zulrah: 'Zulrah',
  vorkath: 'Vorkath',
  hespori: 'Hespori',
  grotesque: 'Grotesque',
  hydra: 'Hydra',
  hueycoatl: 'Hueycoatl',
  yama: 'Yama',
  amoxliatl: 'Amoxliatl',
  araxxor: 'Araxxor',
  maggotking: 'Maggot King',
  titans: 'Royal Titans',
  madangel: 'Mad Angel',
};

/** Each boss's map regions (the template's, inside an instance). */
const REGIONS: Readonly<Record<TimersCaBoss, readonly number[]>> = {
  duke: [12132],
  leviathan: [8291],
  vardorvis: [4405],
  whisperer: [10595, 9571],
  muspah: [11330],
  zulrah: [9007, 9008],
  vorkath: [9023],
  hespori: [5021, 4765],
  grotesque: [6727],
  hydra: [5536],
  hueycoatl: [5939],
  yama: [6045],
  amoxliatl: [5446],
  araxxor: [14489],
  maggotking: [11645],
  titans: [11669],
  madangel: [10018],
};
const BOSS_OF = new Map<number, TimersCaBoss>();
for (const b of TCA_BOSSES) for (const r of REGIONS[b]) BOSS_OF.set(r, b);

// NPC ids, as the plugin's classes name them.
const YAMA = 14176;
const YAMA_DEATH = 12161;
const YAMA_SPAWN = 12156;
const LEVIATHAN = 12214;
const HESPORI = 8583;
const AMOXLIATL = 13685;
const DUKE_ASLEEP = 12167;
const DUKE_AWAKE = 12191;
const DUKE_DEAD = 12192;
/** Named "Duke Sucellus" (the quest's too). */
const DUKE_NAMED = new Set([12166, 12167, 12191, 12192, 12193, 12194, 12195, 12196]);
const VARDORVIS = 12223;
const ODD_FIGURE = 12203;
const WHISPERER = 12204;
const MUSPAH_START = new Set([12077, 12078]);
/** Named with "Muspah" in it (Phantom Muspah's forms, the shield, the Muspah). */
const MUSPAH_NAMED = new Set([12077, 12078, 12079, 12080, 12082, 12590, 15549]);
/** Muspah.MUSPAH_IDS: its despawn ends the fight. */
const MUSPAH_IDS = new Set([12590, 12077, 12078, 12079, 12080, 12082]);
const ZULRAH_IDS = new Set([2042, 2043, 2044]);
const ZULRAH_RISE = 5071;
const ZULRAH_DEATH = 5804;
const VORKATH_IDS = new Set([8061, 8026, 8058, 11959, 8060, 8059]);
const VORKATH_ASLEEP = 8058;
const VORKATH_AWAKE = 8061;
const DAWN_START = 7852;
const DUSK_LAST = 7888;
const DUSK_DEAD = 7889;
const DUSK_DEATH_ANIM = 7803;
/** Named "Dusk". */
const DUSK_NAMED = new Set([7849, 7851, 7854, 7855, 7882, 7883, 7886, 7887, 7888, 7889, 15621, 15622]);
const HYDRA_START = 8615;
/** Named "Alchemical Hydra". */
const HYDRA_NAMED = new Set([8615, 8616, 8617, 8618, 8619, 8620, 8621, 8622, 8634, 11962]);
const SEER = 14008;
const HUEY_ALIVE = 14009;
const HUEY_DEAD = 14012;
/**
 * Animation 11700: the plugin splits the Hueycoatl's head off when the client makes it (PostAnimation, `pan` counts
 * those). Older tapes: when a Hueycoatl id starts it (the client makes it the first time it is played).
 */
const HUEY_IDS = new Set([14009, 14010, 14011, 14012]);
const HUEY_HEAD = 11700;
const HUEY_START_TEXT = "Let's convince that beastie to move!";
const HUEY_FAIL_TEXT = 'Oof!';
const ARAXXOR = 13668;
const ARAXXOR_DEAD = 13669;
const ARAXXOR_RISE = 11482;
const MAGGOT_KING = 15742;
const BRANDA = 12596;
/** Eldric the Ice King (only watched so his change to 14149 is seen as one). */
const ELDRIC = 14147;
const TITAN_DEAD = new Set([14148, 14149]);
const MAD_ANGEL = 16305;
const MAD_ANGEL_DEAD = 16308;

/** The NPC ids anything here reads; a held state keeps only these (its `prev`). */
const WATCHED = new Set<number>([
  YAMA,
  LEVIATHAN,
  HESPORI,
  AMOXLIATL,
  ...DUKE_NAMED,
  VARDORVIS,
  ODD_FIGURE,
  WHISPERER,
  ...MUSPAH_NAMED,
  ...ZULRAH_IDS,
  ...VORKATH_IDS,
  DAWN_START,
  ...DUSK_NAMED,
  ...HYDRA_NAMED,
  SEER,
  ...HUEY_IDS,
  ARAXXOR,
  ARAXXOR_DEAD,
  MAGGOT_KING,
  BRANDA,
  ELDRIC,
  ...TITAN_DEAD,
  MAD_ANGEL,
  MAD_ANGEL_DEAD,
]);

type Area = readonly [number, number, number, number, number];
/** WorldAreas (x, y, width, height, plane) on the template's tiles. */
const YAMA_LEFT: Area = [1476, 10076, 8, 26, 0];
const YAMA_RIGHT: Area = [1525, 10076, 8, 26, 0];
const WHISPERER_FIGHT: Area = [2640, 6350, 37, 35, 0];
const WHISPERER_SHADOW: Area = [2383, 6349, 35, 36, 0];
const HYDRA_ROOM: Area = [1356, 10257, 22, 22, 0];
const inArea = (p: readonly [number, number, number], a: Area) => p[2] === a[4] && p[0] >= a[0] && p[0] < a[0] + a[2] && p[1] >= a[1] && p[1] < a[1] + a[3];

/** TimersCAPlugin.KILL_PATTERN, matched against the whole message with its tags gone. */
const KILL = /^Your [\w\s]+ (?:kill count|success count) is: [,\d]+\.$/;

/** Boss.formatTime: ticks as "%s%2d:%02d.%d" (sign, minutes padded to two, seconds, tenths). */
export function formatTicks(ticks: number): string {
  const ms = Math.abs(ticks) * 600;
  const min = Math.floor(ms / 60000);
  const sec = Math.floor(ms / 1000) % 60;
  const tenth = Math.floor((ms % 1000) / 100);
  return `${ticks < 0 ? '-' : ''}${String(min).padStart(2, ' ')}:${String(sec).padStart(2, '0')}.${tenth}`;
}

/** Java's int division (toward zero). */
const idiv = (a: number, b: number) => Math.trunc(a / b);

/** One boss's common fields. A null time or start: from before what the tape holds (drawn blank). */
interface Common {
  on: boolean;
  /** The tick its clock counts from; null: not known. */
  start: number | null;
  time: string | null;
  /** Whether anything it shows is known: its lines are drawn only then. */
  known: boolean;
}

/** All of the plugin's memory, plain data (it is handed from a window's earlier ticks to the window). */
export interface TcaState {
  v: 1;
  /** The tick counter (the tape's ticks from where this state began). */
  t: number;
  /** Whether the first tick was taken (its NPCs are those there before, not spawns). */
  begun: boolean;
  /** The NPCs the tape showed last tick that anything reads: [key, id, animation]. */
  prev: [string, number, number][];
  /** The plugin's lastBoss, and the tick it was last in a boss's region (display ticks count from it); null: not known. */
  last: TimersCaBoss | null;
  lastIn: number;
  /** Whether lastBoss is known (the tape has been in a boss region). */
  plug: boolean;
  b: Record<TimersCaBoss, Common>;
  duke: { revive: number; dukeStart: number | null; prep: string | null; duke: string | null; onPrep: boolean; dead: boolean };
  yama: {
    key: string | null;
    /** 0: no fight; -1: one under way from before the tape, its count not known. */
    phase: number;
    minion: number;
    phaseTimes: [number, string][];
    minionTimes: [number, string][];
    phaseStart: [number, number][];
    minionStart: [number, number][];
    current: 'YAMA' | 'LEFT' | 'RIGHT' | null;
    last: 'YAMA' | 'LEFT' | 'RIGHT' | null;
    /** Her health bar as last seen (ratio / scale), for the phase number of a fight from before the tape. */
    hp: number | null;
  };
  zulrah: { anim: number | null };
  /** key: the NPC the plugin holds; dead: the Vorkath ids' NPCs whose isDead is set (died, no health over 0 since). */
  vorkath: { key: string | null; dead: string[] };
  /** The game state counts (`gsn`) and animation 11700's (`pan`) as last seen; null: the tape has none (older Reel). */
  gsn: GameStateCounts | null;
  pan: number | null;
  hydra: { inRoom: boolean };
  huey: { text: string | null; onTail: boolean; tail: string | null; head: string | null; headStart: number | null };
  araxxor: { region: number; fresh: boolean; startCA: number | null; anim: number | null; ca: string | null; at5: string | null; at6: string | null; kills: number | null; counting: boolean };
  maggot: { region: number; ca: string | null; kills: number | null; times: number[]; current: number; expected: string | null };
  titans: { region: number; kills: number; spawned: boolean };
  /** The instance in force (its `it`), kept so a state handed on reads the template where the window's first tick has none. */
  it: unknown;
}

const common = (): Common => ({ on: false, start: null, time: null, known: false });

export function freshTcaState(): TcaState {
  const b = {} as Record<TimersCaBoss, Common>;
  for (const k of TCA_BOSSES) b[k] = common();
  return {
    v: 1,
    t: 0,
    begun: false,
    prev: [],
    last: null,
    lastIn: 0,
    plug: false,
    b,
    duke: { revive: 0, dukeStart: null, prep: null, duke: null, onPrep: false, dead: false },
    yama: { key: null, phase: 0, minion: 0, phaseTimes: [], minionTimes: [], phaseStart: [], minionStart: [], current: null, last: null, hp: null },
    zulrah: { anim: null },
    vorkath: { key: null, dead: [] },
    gsn: null,
    pan: null,
    hydra: { inRoom: false },
    huey: { text: null, onTail: false, tail: null, head: null, headStart: null },
    araxxor: { region: -1, fresh: false, startCA: null, anim: null, ca: null, at5: null, at6: null, kills: null, counting: false },
    maggot: { region: -1, ca: null, kills: null, times: [0, 0, 0, 0, 0], current: 0, expected: null },
    titans: { region: -1, kills: 0, spawned: false },
    it: null,
  };
}

/** A state handed on (a window's first tick's `tca`), or null when it isn't one this reads. */
export function readTcaState(v: unknown): TcaState | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const s = v as Partial<TcaState>;
  if (s.v !== 1 || typeof s.t !== 'number' || !s.b || typeof s.b !== 'object' || !Array.isArray(s.prev)) return null;
  const base = freshTcaState();
  // Copied so the tape's own object is never changed; a boss missing (an older state) starts fresh.
  const out = structuredClone({ ...base, ...s }) as TcaState;
  for (const k of TCA_BOSSES) if (!out.b[k]) out.b[k] = common();
  if (!out.vorkath || !Array.isArray(out.vorkath.dead)) out.vorkath = { key: out.vorkath?.key ?? null, dead: [] };
  return out;
}

/** A tick as the machine reads it: the NPC rows, hits, the next frame's chat, the HUD patch. */
type Row = readonly unknown[];

const uiOf = (f: readonly unknown[] | undefined): Record<string, unknown> | null => {
  const u = f?.[5];
  return u && typeof u === 'object' && !Array.isArray(u) ? (u as Record<string, unknown>) : null;
};

/** A frame's chat lines' texts (the tick before's: Reel writes a tick's chat with the frame after it). */
function chatTexts(f: readonly unknown[] | undefined): string[] {
  const c = uiOf(f)?.chat;
  if (!Array.isArray(c)) return [];
  const out: string[] = [];
  for (const l of c) if (Array.isArray(l) && typeof l[2] === 'string') out.push(l[2]);
  return out;
}

const removeTags = (s: string) => s.replace(/<[^>]*>/g, '');

/** The player's tile as the plugin reads it (WorldPoint.fromLocalInstance: the template's tile and plane in an instance). */
function realPoint(me: Row, plane: number, inst: InstanceTemplate | null): [number, number, number] | null {
  if (typeof me[2] !== 'number' || typeof me[3] !== 'number') return null;
  const x = Math.floor(me[2] / 128);
  const y = Math.floor(me[3] / 128);
  if (!inst) return [x, y, plane];
  const sx = x - inst.baseX;
  const sy = y - inst.baseY;
  const c = sx >= 0 && sy >= 0 ? chunkAt(inst, plane, sx >> 3, sy >> 3) : null;
  if (!c) return [x, y, plane];
  const [tx, ty] = rotateTile(sx & 7, sy & 7, 4 - c.rotation);
  return [c.chunkX * 8 + tx, c.chunkY * 8 + ty, c.plane];
}

const regionOf = (p: readonly [number, number, number]) => ((p[0] >> 6) << 8) | (p[1] >> 6);

/** What one tick showed, for the drawing. */
export interface TcaView {
  /** The boss whose lines the panel holds, the ticks since the player was last in its region, and its lines' data. */
  boss: TimersCaBoss;
  since: number;
  /** Duke Sucellus's ticks to respawn over the player (TimersCAOverlay), while in his region; 0: none. */
  revive: number;
}

/**
 * The machine: `step` takes one tick (its frame and the next, whose chat is this tick's), `view` what the
 * plugin shows after it. Instances are read from the frames' `it` as they come.
 */
export class TcaMachine {
  s: TcaState;
  private inst: InstanceTemplate | null;
  /** The player's region after the last step (-1 none). */
  region = -1;

  constructor(s: TcaState = freshTcaState()) {
    this.s = s;
    this.inst = s.it != null ? parseInstance(s.it) : null;
  }

  /**
   * One tick. `next`: the frame after it (its chat is this tick's). On the first tick nothing it holds has a
   * lastBoss to act on, so that tick's events are left out (what is there was there before).
   */
  step(f: readonly unknown[], next: readonly unknown[] | undefined): void {
    const s = this.s;
    const ui = uiOf(f);
    if (ui && 'it' in ui) {
      s.it = ui.it ?? null;
      this.inst = parseInstance(ui.it);
    }
    const all = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
    const me = all.find((r): r is Row => Array.isArray(r) && r[0] === 'me');
    // A tick with no player on it (Be right back, a pause): nothing is known of it; the clock goes on.
    if (!me) {
      s.t++;
      return;
    }
    const t = s.t;
    const rows: Row[] = [];
    for (const r of all) if (Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'number' && WATCHED.has(r[1])) rows.push(r);
    const prev = new Map<string, [number, number]>();
    for (const [k, id, a] of s.prev) prev.set(k, [id, a]);
    const now = new Map<string, Row>();
    for (const r of rows) now.set(r[0] as string, r);
    const anim = (r: Row) => (typeof r[5] === 'number' ? r[5] : -1);
    const plane = typeof f[1] === 'number' ? f[1] : 0;
    const p = realPoint(me, plane, this.inst);
    const region = p ? regionOf(p) : -1;
    this.region = region;
    const ux = uiOf(f);
    const paused = ux != null && typeof ux.pz === 'number' && ux.pz > 0;
    // GameStateChanged since the last tick (gsn), and the client making animation 11700 (pan).
    const counts = gameStateCounts(ux);
    const steps = counts ? gameStateSteps(s.gsn, counts) : null;
    if (counts) s.gsn = counts;
    const pan = typeof ux?.pan === 'number' && Number.isSafeInteger(ux.pan) ? ux.pan : null;
    const head = pan != null && s.pan != null && pan > s.pan;
    if (pan != null) s.pan = pan;

    if (!s.begun) {
      // The tape's first tick: who is there was there before it. What the plugin held of them isn't known.
      s.begun = true;
      this.firstTick(rows, region, p, anim);
    } else {
      // Logged out or hopping: GameStateChanged.
      if (paused) {
        if (ux!.pz === 1) for (const k of TCA_BOSSES) s.b[k].on = false;
        s.b.vardorvis.on = false;
      }
      // TimersCAPlugin: the login screen stops every boss; Vardorvis: any state but LOGGED_IN.
      if (steps?.login) for (const k of TCA_BOSSES) s.b[k].on = false;
      if (steps?.left) s.b.vardorvis.on = false;
      this.events(rows, prev, now, f, next, anim, p, head);
    }
    s.prev = rows.map((r) => [r[0] as string, r[1] as number, anim(r)]);
    // Yama's health bar as last seen.
    if (s.yama.key) {
      const y = now.get(s.yama.key);
      if (y && typeof y[8] === 'number' && typeof y[9] === 'number' && (y[8] as number) >= 0 && (y[9] as number) > 0) s.yama.hp = (y[8] as number) / (y[9] as number);
    }
    this.gameTick(t, region, p, rows);
    s.t++;
  }

  /** What the panel shows after the last step, or null when nothing is known to show. */
  view(): TcaView | null {
    const s = this.s;
    const revive = this.region === REGIONS.duke[0] && s.duke.revive > 0 ? s.duke.revive : 0;
    if (!s.plug || !s.last || !s.b[s.last].known) return revive ? { boss: 'duke', since: Infinity, revive } : null;
    return { boss: s.last, since: s.t - 1 - s.lastIn, revive };
  }

  private firstTick(rows: Row[], region: number, p: [number, number, number] | null, anim: (r: Row) => number): void {
    const s = this.s;
    for (const r of rows) {
      const id = r[1] as number;
      if (ZULRAH_IDS.has(id)) s.zulrah.anim = anim(r);
      if (id === ARAXXOR) s.araxxor.anim = anim(r);
      if (id === SEER) s.huey.text = typeof r[15] === 'string' ? r[15] : null;
      if (id === VORKATH_AWAKE) s.vorkath.key = r[0] as string;
      if (id === YAMA && region === REGIONS.yama[0] && anim(r) !== YAMA_SPAWN) {
        // Found on the first tick, not rising: a fight already under way, its count not known.
        s.yama.key = r[0] as string;
        s.yama.phase = -1;
      }
    }
    // The regions the bosses' own GameTicks last saw: this one (no entry is seen on the first tick).
    s.araxxor.region = region;
    s.maggot.region = region;
    s.titans.region = region;
    s.hydra.inRoom = p != null && inArea(p, HYDRA_ROOM);
  }

  private events(
    rows: Row[],
    prev: Map<string, [number, number]>,
    now: Map<string, Row>,
    f: readonly unknown[],
    next: readonly unknown[] | undefined,
    anim: (r: Row) => number,
    p: [number, number, number] | null,
    head: boolean,
  ): void {
    const s = this.s;
    const t = s.t;
    const b = s.b;
    // Chat: TimersCAPlugin.onChatMessage.
    const texts = chatTexts(next);
    for (const text of texts) {
      if (!KILL.test(removeTags(text))) continue;
      if (s.last) b[s.last].on = false;
      if (s.last === 'duke') s.duke.revive = 20;
      else if (s.last === 'maggotking') this.maggotKill();
    }
    // The NPC update as the client reads it: those gone (NpcDespawned) first, then those new (NpcSpawned),
    // then the masks (NpcChanged, AnimationChanged).
    // Despawns.
    for (const [key, [id]] of prev) {
      if (now.has(key)) continue;
      if (id === LEVIATHAN) b.leviathan.on = false;
      if (id === HESPORI) b.hespori.on = false;
      if (DUKE_NAMED.has(id)) {
        s.duke.revive = 0;
        b.duke.on = false;
      }
      if (id === VARDORVIS) b.vardorvis.on = false;
      if (MUSPAH_IDS.has(id)) b.muspah.on = false;
      // Gone, its NPC with it: one that comes back is a new NPC, not dead.
      if (VORKATH_IDS.has(id)) s.vorkath.dead = s.vorkath.dead.filter((k) => k !== key);
      if (VORKATH_IDS.has(id)) b.vorkath.on = false;
      if (DUSK_NAMED.has(id)) b.grotesque.on = false;
      if (HYDRA_NAMED.has(id)) b.hydra.on = false;
    }
    // Spawns.
    for (const r of rows) {
      const key = r[0] as string;
      if (prev.has(key)) continue;
      const id = r[1] as number;
      if (id === LEVIATHAN || id === AMOXLIATL || id === MAD_ANGEL || id === MAGGOT_KING || id === DAWN_START) {
        const boss: TimersCaBoss = id === LEVIATHAN ? 'leviathan' : id === AMOXLIATL ? 'amoxliatl' : id === MAD_ANGEL ? 'madangel' : id === MAGGOT_KING ? 'maggotking' : 'grotesque';
        this.begin(boss, t);
      }
      if (id === HESPORI) this.begin('hespori', t + 1);
      if (DUKE_NAMED.has(id)) {
        this.begin('duke', t);
        s.duke.revive = 0;
      }
      // Muspah.onNpcSpawned: 12077, 12078, or a name with "Muspah" in it.
      if (MUSPAH_START.has(id) || MUSPAH_NAMED.has(id)) this.begin('muspah', t);
      if (id === HYDRA_START && p && inArea(p, HYDRA_ROOM)) this.begin('hydra', t + 1);
      if (id === BRANDA) s.titans.spawned = true;
    }
    // Changes (NpcChanged) and animations (AnimationChanged).
    for (const r of rows) {
      const key = r[0] as string;
      const was = prev.get(key);
      const id = r[1] as number;
      // A new one with an animation set fires AnimationChanged too.
      if (!was) {
        if (anim(r) !== -1) this.animChanged(r, anim(r));
        continue;
      }
      if (was[0] !== id) this.npcChanged(was[0], id, r);
      if (was[1] !== anim(r)) this.animChanged(r, anim(r));
    }
    // Animation 11700 made (PostAnimation): the Hueycoatl's head.
    if (head) this.hueyHead(t);
    // Deaths (ActorDeath) of the Vorkath ids' NPCs set their isDead; a health bar over 0 since clears it.
    if (s.gsn != null) {
      const died = new Set<string>();
      const ad = uiOf(f)?.ad;
      if (Array.isArray(ad)) for (const k of ad) if (typeof k === 'string' && VORKATH_IDS.has(now.get(k)?.[1] as number)) died.add(k);
      const dead = s.vorkath.dead.filter((k) => died.has(k) || !(typeof now.get(k)?.[8] === 'number' && (now.get(k)![8] as number) > 0));
      for (const k of died) if (!dead.includes(k)) dead.push(k);
      s.vorkath.dead = dead;
    }
    // Hits on Vardorvis (HitsplatApplied).
    const hits = Array.isArray(f[3]) ? (f[3] as unknown[]) : [];
    for (const h of hits) {
      if (!Array.isArray(h) || typeof h[0] !== 'string') continue;
      if (now.get(h[0])?.[1] === VARDORVIS && !b.vardorvis.on) this.begin('vardorvis', t);
    }
  }

  private begin(boss: TimersCaBoss, start: number): void {
    const c = this.s.b[boss];
    c.start = start;
    c.on = true;
    c.known = true;
    if (c.time == null) c.time = '';
  }

  private npcChanged(old: number, id: number, r: Row): void {
    const s = this.s;
    const t = s.t;
    const b = s.b;
    // Duke: by the new id alone.
    if (id === DUKE_ASLEEP) {
      s.duke.onPrep = true;
      s.duke.dead = false;
      s.duke.prep = '';
      s.duke.duke = '';
      this.begin('duke', t);
    } else if (id === DUKE_AWAKE) {
      s.duke.prep = b.duke.time;
      s.duke.dukeStart = t;
      s.duke.onPrep = false;
      // Woken in a fight from before the tape: its own clock starts here.
      if (!b.duke.known) {
        b.duke.known = true;
        b.duke.on = true;
      }
    } else if (id === DUKE_DEAD) s.duke.dead = true;
    if (old === ODD_FIGURE && id === WHISPERER) this.begin('whisperer', t);
    if (old === VORKATH_ASLEEP && id === VORKATH_AWAKE) {
      this.begin('vorkath', t);
      s.vorkath.key = r[0] as string;
    }
    if (old === DUSK_LAST && id === DUSK_DEAD) b.grotesque.on = false;
    if (old === HUEY_ALIVE && id === HUEY_DEAD) b.hueycoatl.on = false;
    if (old === ARAXXOR && id === ARAXXOR_DEAD) {
      const a = s.araxxor;
      if (a.kills != null) a.kills++;
      // AraxxorStop: the C.A. clock stops at the fifth or sixth kill (kept for each, the setting picks).
      if (a.counting && a.kills != null) {
        if (a.kills >= 5 && a.at5 == null) a.at5 = a.ca;
        if (a.kills >= 6 && a.at6 == null) a.at6 = a.ca;
      }
    }
    if (id === MAD_ANGEL_DEAD) b.madangel.on = false;
    else if (id === MAD_ANGEL) this.begin('madangel', t);
    // Titans: every NpcChanged counts a titan down, then checks for both.
    if (TITAN_DEAD.has(id)) s.titans.kills++;
    if (s.titans.kills === 2) {
      b.titans.on = false;
      s.titans.kills = 0;
    }
  }

  private animChanged(r: Row, a: number): void {
    const s = this.s;
    const t = s.t;
    const id = r[1] as number;
    if (s.yama.key === r[0] && a === YAMA_DEATH) s.b.yama.on = false;
    if (ZULRAH_IDS.has(id)) {
      if (s.zulrah.anim === ZULRAH_RISE && a !== s.zulrah.anim) this.begin('zulrah', t - 1);
      else if (a === ZULRAH_DEATH) s.b.zulrah.on = false;
      s.zulrah.anim = a;
    }
    if (id === DUSK_LAST && a === DUSK_DEATH_ANIM) s.b.grotesque.on = false;
    if (id === ARAXXOR && a !== s.araxxor.anim) {
      const x = s.araxxor;
      if (x.anim === ARAXXOR_RISE) {
        this.begin('araxxor', t - 1);
        if (x.fresh) {
          x.startCA = t - 1;
          x.fresh = false;
          x.counting = true;
          x.ca = '';
          x.at5 = null;
          x.at6 = null;
        }
      }
      x.anim = a;
    }
    // Older tapes (no `pan`): the animation starting on a Hueycoatl stands for the client making it.
    if (s.pan == null && HUEY_IDS.has(id) && a === HUEY_HEAD) this.hueyHead(t);
  }

  /** Hueycoatl.onPostAnimation (11700): the body's split ends, the head's starts. */
  private hueyHead(t: number): void {
    const s = this.s;
    const h = s.huey;
    h.onTail = false;
    h.headStart = t;
    // The head up in a fight from before the tape: its own clock starts here.
    if (!s.b.hueycoatl.known) {
      s.b.hueycoatl.known = true;
      s.b.hueycoatl.on = true;
    }
  }

  private maggotKill(): void {
    const m = this.s.maggot;
    if (m.kills == null) return;
    m.kills++;
    if (m.kills <= 5 && m.kills > 0) {
      m.times[m.kills - 1] = m.current;
      const left = 5 - m.kills;
      if (left > 0) m.expected = formatTicks(idiv(900 - m.times.reduce((a, x) => a + x, 0), left));
    }
  }

  private gameTick(t: number, region: number, p: [number, number, number] | null, rows: Row[]): void {
    const s = this.s;
    const b = s.b;
    // Yama (priority 100).
    if (p && region === REGIONS.yama[0]) this.yamaTick(t, p, rows);
    // Hydra (priority 10).
    if (p) {
      if (inArea(p, HYDRA_ROOM)) {
        if (!s.hydra.inRoom) {
          this.begin('hydra', t + 1);
          s.hydra.inRoom = true;
        }
      } else s.hydra.inRoom = false;
    }
    // The bosses' own (priority 0, before the plugin's by class name).
    if (region !== s.araxxor.region) {
      const a = s.araxxor;
      if (region === REGIONS.araxxor[0]) {
        a.fresh = true;
        a.kills = 0;
      } else {
        a.anim = -1;
        a.counting = false;
        a.fresh = false;
      }
      a.region = region;
    }
    if (region === REGIONS.hueycoatl[0]) {
      const seer = rows.find((r) => r[1] === SEER);
      const text = seer && typeof seer[15] === 'string' ? (seer[15] as string) : null;
      if (seer && text !== s.huey.text) {
        if (text === HUEY_START_TEXT) {
          // Its splits keep the last fight's until this one's clocks reach them.
          s.huey.onTail = true;
          this.begin('hueycoatl', t - 3);
        } else if (text === HUEY_FAIL_TEXT) {
          b.hueycoatl.on = false;
          s.huey.onTail = false;
        }
        s.huey.text = text;
      }
    }
    if (region !== s.maggot.region) {
      if (region === REGIONS.maggotking[0]) {
        const m = s.maggot;
        m.kills = 0;
        m.current = 0;
        m.times = [0, 0, 0, 0, 0];
        m.expected = formatTicks(180);
      }
      s.maggot.region = region;
    }
    if (region !== s.titans.region) s.titans.region = region;
    if (s.titans.spawned) {
      this.begin('titans', t + 1);
      s.titans.kills = 0;
      s.titans.spawned = false;
    }
    if (b.whisperer.on && p && !inArea(p, WHISPERER_FIGHT) && !inArea(p, WHISPERER_SHADOW)) b.whisperer.on = false;
    // TimersCAPlugin's.
    const actual = region >= 0 ? (BOSS_OF.get(region) ?? null) : null;
    if ((actual == null || actual !== s.last) && s.last != null) {
      b[s.last].on = false;
      if (s.last === 'yama') this.resetYama();
    }
    if (actual) {
      s.last = actual;
      s.plug = true;
      s.lastIn = t;
      this.updateTime(actual, t, region);
    }
    // Vorkath (-10): dead (isDead), its clock stops from the next tick. Older tapes: his health bar at 0.
    if (s.vorkath.key) {
      if (s.gsn != null) {
        if (s.vorkath.dead.includes(s.vorkath.key)) b.vorkath.on = false;
      } else {
        const v = rows.find((r) => r[0] === s.vorkath.key);
        if (v && v[8] === 0) b.vorkath.on = false;
      }
    }
  }

  private yamaTick(t: number, p: [number, number, number], rows: Row[]): void {
    const s = this.s;
    const y = s.yama;
    const c = s.b.yama;
    if (y.key == null) {
      const r = rows.find((x) => x[1] === YAMA);
      if (r) {
        y.key = r[0] as string;
        if (y.phase === 0) {
          c.start = t - 3;
          c.on = true;
          c.known = true;
          c.time = '';
          y.phaseTimes = [];
          y.minionTimes = [];
          y.phaseStart = [];
          y.minionStart = [];
          y.current = 'YAMA';
        }
      }
    }
    // The plugin holds the NPC: once gone its id isn't Yama's.
    if (y.key != null && !rows.some((r) => r[0] === y.key && r[1] === YAMA)) {
      c.on = false;
      this.resetYama();
      return;
    }
    if (y.phase !== 0) y.current = inArea(p, YAMA_RIGHT) ? 'RIGHT' : inArea(p, YAMA_LEFT) ? 'LEFT' : 'YAMA';
    if (y.phase === -1) {
      // A fight from before the tape: its first jump either way numbers the phases (by her health), and starts that split.
      if (y.last == null) y.last = y.current;
      else if (y.current !== y.last) {
        if (y.hp != null) {
          const n = y.hp > 0.5 ? 1 : 2;
          c.known = true;
          c.on = true;
          // The phases and minion phases before it: their lines in place, their times blank.
          y.phaseTimes = [];
          y.minionTimes = [];
          for (let k = 1; k <= n; k++) {
            y.phaseTimes.push([k, '']);
            if (k < n || y.current === 'YAMA') y.minionTimes.push([k, '']);
          }
          if (y.current === 'YAMA') {
            y.minion = n;
            y.phase = n + 1;
            y.phaseStart = [[y.phase, t]];
          } else {
            y.phase = n;
            y.minion = n;
            y.minionStart = [[n, t]];
          }
        }
        y.last = y.current;
      }
      return;
    }
    if (y.current !== y.last) {
      if (y.current === 'YAMA') {
        y.phase++;
        setKey(y.phaseStart, y.phase, y.phase === 1 ? t - 3 : t);
      } else if (y.current) {
        y.minion++;
        setKey(y.minionStart, y.minion, t);
      }
      y.last = y.current;
    }
  }

  private resetYama(): void {
    const y = this.s.yama;
    y.key = null;
    y.phase = 0;
    y.minion = 0;
    y.current = null;
    y.last = null;
  }

  private updateTime(boss: TimersCaBoss, t: number, region: number): void {
    const s = this.s;
    const c = s.b[boss];
    const since = (from: number | null, plus: number) => (from == null ? null : Math.max(0, t - from + plus));
    switch (boss) {
      case 'duke': {
        const d = s.duke;
        d.revive--;
        if (!c.on) return;
        if (c.start != null) {
          const n = t - c.start + 1;
          if (n > 0) c.time = formatTicks(n);
        }
        if (d.onPrep) {
          if (c.start != null) d.prep = formatTicks(Math.max(t - c.start + 1, 0));
        } else if (d.dukeStart != null) d.duke = formatTicks(Math.max(t - d.dukeStart + 1, 0));
        return;
      }
      case 'hueycoatl': {
        const h = s.huey;
        if (!c.on) return;
        if (c.start != null) {
          const n = t - c.start + 1;
          if (n > 0) c.time = formatTicks(n);
        }
        if (h.onTail) {
          if (c.start != null) h.tail = formatTicks(Math.max(t - c.start + 1, 0));
        } else if (h.headStart != null) h.head = formatTicks(Math.max(t - h.headStart + 1, 0));
        return;
      }
      case 'yama': {
        if (!c.on) return;
        const y = s.yama;
        const n = since(c.start, 0);
        if (n != null) c.time = formatTicks(n);
        if (y.current === 'YAMA') {
          const at = getKey(y.phaseStart, y.phase);
          if (at != null) setKey(y.phaseTimes, y.phase, formatTicks(Math.max(0, t - at)));
        } else if (y.current) {
          const at = getKey(y.minionStart, y.minion);
          if (at != null) setKey(y.minionTimes, y.minion, formatTicks(Math.max(0, t - at)));
        }
        return;
      }
      case 'maggotking': {
        const m = s.maggot;
        if (!(c.on && REGIONS.maggotking.includes(region)) || c.start == null) return;
        m.current = Math.max(0, t - c.start + 1);
        c.time = formatTicks(m.current);
        if (m.kills != null && m.kills <= 4) m.ca = formatTicks(m.times.reduce((a, x) => a + x, 0) + m.current);
        return;
      }
      case 'araxxor': {
        if (c.on && c.start != null) c.time = formatTicks(Math.max(0, t - c.start + 1));
        const a = s.araxxor;
        if (a.counting && a.startCA != null) {
          a.ca = formatTicks(Math.max(0, t - a.startCA + 1));
        }
        return;
      }
      default:
        if (c.on && c.start != null) c.time = formatTicks(Math.max(0, t - c.start + 1));
    }
  }
}

const getKey = (l: readonly [number, number][], k: number) => l.find((e) => e[0] === k)?.[1] ?? null;
function setKey<V>(l: [number, V][], k: number, v: V): void {
  const e = l.find((x) => x[0] === k);
  if (e) e[1] = v;
  else l.push([k, v]);
}

/**
 * The machine run over the ticks held before a window (`before`, oldest first, then the window's first tick
 * as it came, whose chat is the last one's), from the state the first of them hands on (`tca`) or none:
 * the state to hand the window, or null when nothing of it would show or matter.
 */
export function timersCaLead(before: readonly (readonly unknown[])[], first: readonly unknown[]): TcaState | null {
  if (!before.length) return null;
  const seeded = readTcaState(uiOf(before[0])?.tca);
  const m = new TcaMachine(seeded ?? undefined);
  for (let i = 0; i < before.length; i++) m.step(before[i], before[i + 1] ?? first);
  const s = m.s;
  // Nothing held (never in a boss's region, no fight on, no respawn count): nothing to hand on.
  if (!s.plug && !TCA_BOSSES.some((k) => s.b[k].on || s.b[k].known) && s.duke.revive <= 0) return null;
  return s;
}
