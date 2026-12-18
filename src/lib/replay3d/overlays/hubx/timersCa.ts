/**
 * Timers CA (PaJau's hub plugin "timers-ca"): a panel of fight times for some Combat Achievement bosses,
 * snapped at top left under the info boxes. Yama's has splits: "Total", then "Phase n" for each of
 * Yama's phases and "Minion n" after the phase it follows; the other bosses drawn here show one line,
 * the boss's name and its time. Times are ticks as m:ss.t ("%2d:%02d.%d", a tick 0.6 s).
 *
 * The plugin keeps its state from game events; here they come from the tape:
 * - the player's map region (its template's, inside an instance) says which boss's room they are in;
 *   every tick there the panel is kept up for "Display duration" ticks (100) after they leave, showing
 *   the last boss's lines, which a leave or a reset doesn't clear;
 * - Yama (NPC 14176): the fight starts the tick the plugin first finds her in the NPC list (3 ticks
 *   counted before it), and ends at her death animation (12161) or "Your Yama success count is";
 *   she despawning (her id no longer hers) resets the plugin's count. A minion phase is the player
 *   standing in either jump area beside the arena (template tiles 1476/1525, 10076, 8 x 26), a
 *   Yama phase is anywhere else, each new one starting that phase's clock;
 * - Leviathan (12214) and Hespori (8583): from their spawn to their despawn; Amoxliatl (13685) from
 *   its spawn to the kill count message.
 *
 * Its other bosses (Duke Sucellus, Vardorvis, Whisperer, Muspah, Zulrah, Vorkath, Grotesque Guardians,
 * Hydra, Hueycoatl, Araxxor, Maggot King, Royal Titans, Mad Angel) aren't followed yet: their rooms show
 * no panel. A fight the tape joins after it started (a live viewer, a window) shows nothing until the
 * next one starts: what came before isn't on the tape.
 */
import { chunkAt, instancesByTick, rotateTile } from '../../instance';
import { drawPanel, measureWith, panelLayout, STANDARD_WIDTH, type PanelLine } from './draw';
import { chatOn, removeTags, PRIORITY_DEFAULT } from './reminderTape';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, int, reader } from './util';

export type TimersCaBoss = 'yama' | 'leviathan' | 'hespori' | 'amoxliatl';
const BOSSES: readonly TimersCaBoss[] = ['yama', 'leviathan', 'hespori', 'amoxliatl'];
const NAMES: Readonly<Record<TimersCaBoss, string>> = { yama: 'Yama', leviathan: 'Leviathan', hespori: 'Hespori', amoxliatl: 'Amoxliatl' };
/** Each boss's map regions (template regions inside an instance). */
const REGIONS: Readonly<Record<TimersCaBoss, readonly number[]>> = { yama: [6045], leviathan: [8291], hespori: [5021, 4765], amoxliatl: [5446] };

export interface TimersCaSettings {
  /** "Display duration": ticks the panel stays up after leaving a boss's room. */
  displayTicks: number;
  /** Each boss's "Show" (`<boss>Show`). */
  show: Readonly<Record<TimersCaBoss, boolean>>;
  yamaSplits: boolean;
  minionSplits: boolean;
}

/** Group "timersCaKat". */
export function timersCaSettings(m: ReadonlyMap<string, string>): TimersCaSettings {
  const g = reader(m, 'timersCaKat');
  const show = {} as Record<TimersCaBoss, boolean>;
  for (const b of BOSSES) show[b] = bool(g(`${b}Show`), true);
  return {
    displayTicks: int(g('displayTicksRemaining'), 100, -1e6, 1e6),
    show,
    yamaSplits: bool(g('showYamaSplits'), true),
    minionSplits: bool(g('showMinionSplits'), true),
  };
}

/** Boss.formatTime: ticks as "%s%2d:%02d.%d" (sign, minutes padded to two, seconds, tenths). */
export function formatTicks(ticks: number): string {
  const ms = Math.abs(ticks) * 600;
  const min = Math.floor(ms / 60000);
  const sec = Math.floor(ms / 1000) % 60;
  const tenth = Math.floor((ms % 1000) / 100);
  return `${ticks < 0 ? '-' : ''}${String(min).padStart(2, ' ')}:${String(sec).padStart(2, '0')}.${tenth}`;
}

/** The panel's lines on a tick, or null when it isn't up. */
export type TimersCaTick = readonly (readonly [string, string])[] | null;

const YAMA = 14176;
const YAMA_DEATH = 12161;
const YAMA_SPAWN = 12156;
const LEVIATHAN = 12214;
const HESPORI = 8583;
const AMOXLIATL = 13685;
/** The jump areas the minions are fought in: x, y, width, height, plane (template tiles). */
const LEFT_JUMP = [1476, 10076, 8, 26, 0] as const;
const RIGHT_JUMP = [1525, 10076, 8, 26, 0] as const;
/** TimersCAPlugin.KILL_PATTERN, matched against the whole message with its tags gone. */
const KILL = /^Your [\w\s]+ (?:kill count|success count) is: [,\d]+\.$/;

const inArea = (p: readonly [number, number, number], a: readonly [number, number, number, number, number]) =>
  p[2] === a[4] && p[0] >= a[0] && p[0] < a[0] + a[2] && p[1] >= a[1] && p[1] < a[1] + a[3];

type Fighting = 'YAMA' | 'RIGHT' | 'LEFT';

interface BossState {
  /** Whether the fight its lines show was seen from its start (else nothing is drawn for it). */
  known: boolean;
  onFight: boolean;
  startTick: number;
  time: string;
}

interface YamaState extends BossState {
  /** The NPC the plugin holds as Yama (its tape key), or null. */
  key: string | null;
  /** 0: no fight; -1: one under way that started before the tape. */
  phase: number;
  minionPhase: number;
  phaseTimes: Map<number, string>;
  minionTimes: Map<number, string>;
  phaseStart: Map<number, number>;
  minionStart: Map<number, number>;
  current: Fighting | null;
  last: Fighting | null;
}

const fresh = (): BossState => ({ known: false, onFight: false, startTick: -1, time: '' });

/** The player's tile as the plugin reads it (WorldPoint.fromLocalInstance: the template's tile and plane in an instance). */
function realPoint(f: TapeFrame, inst: ReturnType<typeof instancesByTick>[number]): [number, number, number] | null {
  const a = f[2];
  if (!Array.isArray(a)) return null;
  const me = a.find((r): r is unknown[] => Array.isArray(r) && r[0] === 'me');
  if (!me || typeof me[2] !== 'number' || typeof me[3] !== 'number') return null;
  const plane = typeof f[1] === 'number' ? f[1] : 0;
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

/** The plugin's panel per tick, from the tape. `settingsAt(i)` null: the plugin off then. */
export function timersCaTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => TimersCaSettings | null): TimersCaTick[] {
  const inst = instancesByTick(frames as readonly (readonly unknown[])[]);
  const bossOf = new Map<number, TimersCaBoss>();
  for (const b of BOSSES) for (const r of REGIONS[b]) bossOf.set(r, b);
  const yama: YamaState = {
    ...fresh(),
    key: null,
    phase: 0,
    minionPhase: 0,
    phaseTimes: new Map(),
    minionTimes: new Map(),
    phaseStart: new Map(),
    minionStart: new Map(),
    current: null,
    last: null,
  };
  const states: Record<TimersCaBoss, BossState> = { yama, leviathan: fresh(), hespori: fresh(), amoxliatl: fresh() };
  const resetYama = () => {
    yama.key = null;
    yama.phase = 0;
    yama.minionPhase = 0;
    yama.current = null;
    yama.last = null;
  };
  let lastBoss: TimersCaBoss | null = null;
  // Whether the plugin's own state (its last boss, the ticks left) is known: once the tape has been in a room.
  let plugKnown = false;
  let displayLeft = 0;
  let prev = new Map<string, number>();
  const out: TimersCaTick[] = [];
  for (let i = 0; i < frames.length; i++) {
    const s = settingsAt(i);
    const f = frames[i];
    const rows = Array.isArray(f[2]) ? (f[2] as unknown[]).filter((r): r is unknown[] => Array.isArray(r) && typeof r[0] === 'string') : [];
    const now = new Map<string, number>();
    for (const r of rows) if (typeof r[1] === 'number' && r[1] >= 0) now.set(r[0] as string, r[1] as number);
    const rowOf = (k: string) => rows.find((r) => r[0] === k);
    // The tick's events, before its GameTick: chat, Yama's animation, spawns and despawns (none on the
    // tape's first tick: what is there then was there before it).
    for (const [, , text] of chatOn(frames, i)) if (lastBoss && KILL.test(removeTags(text).trim())) states[lastBoss].onFight = false;
    if (yama.key && rowOf(yama.key)?.[5] === YAMA_DEATH) yama.onFight = false;
    if (i > 0) {
      for (const [k, id] of now) {
        if (prev.has(k)) continue;
        const b = id === LEVIATHAN ? states.leviathan : id === HESPORI ? states.hespori : id === AMOXLIATL ? states.amoxliatl : null;
        if (!b) continue;
        b.startTick = id === HESPORI ? i + 1 : i;
        b.onFight = true;
        b.known = true;
      }
      for (const [k, id] of prev) {
        if (now.has(k)) continue;
        if (id === LEVIATHAN) states.leviathan.onFight = false;
        else if (id === HESPORI) states.hespori.onFight = false;
      }
    }
    prev = now;
    const p = realPoint(f, inst[i]);
    const region = p ? regionOf(p) : -1;
    // Yama's GameTick (its subscriber runs before the plugin's: they're ordered by class name).
    if (p && region === REGIONS.yama[0]) {
      if (yama.key == null) {
        const r = rows.find((x) => x[1] === YAMA);
        if (r) {
          yama.key = r[0] as string;
          if (yama.phase === 0) {
            if (i === 0 && r[5] !== YAMA_SPAWN) {
              // Found on the tape's first tick, not rising: a fight already under way.
              yama.phase = -1;
              yama.known = false;
            } else {
              yama.startTick = i - 3;
              yama.onFight = true;
              yama.known = true;
              yama.phaseTimes.clear();
              yama.minionTimes.clear();
              yama.phaseStart.clear();
              yama.minionStart.clear();
              yama.current = 'YAMA';
            }
          }
        }
      }
      // The plugin holds the NPC; once it is gone its id isn't Yama's.
      if (yama.key != null && now.get(yama.key) !== YAMA) {
        yama.onFight = false;
        resetYama();
      }
      if (yama.phase > 0) yama.current = inArea(p, RIGHT_JUMP) ? 'RIGHT' : inArea(p, LEFT_JUMP) ? 'LEFT' : 'YAMA';
      if (yama.phase >= 0 && yama.current !== yama.last) {
        if (yama.current === 'YAMA') {
          yama.phase++;
          yama.phaseStart.set(yama.phase, yama.phase === 1 ? i - 3 : i);
        } else if (yama.current) {
          yama.minionPhase++;
          yama.minionStart.set(yama.minionPhase, i);
        }
        yama.last = yama.current;
      }
    }
    // The plugin's GameTick.
    displayLeft--;
    const actual = region >= 0 ? (bossOf.get(region) ?? null) : null;
    if ((actual == null || actual !== lastBoss) && lastBoss != null) {
      states[lastBoss].onFight = false;
      if (lastBoss === 'yama') resetYama();
    }
    if (actual) {
      lastBoss = actual;
      plugKnown = true;
      displayLeft = s?.displayTicks ?? 100;
      const b = states[actual];
      if (b.onFight) {
        if (actual === 'yama') {
          b.time = formatTicks(Math.max(0, i - b.startTick));
          if (yama.current === 'YAMA') {
            const at = yama.phaseStart.get(yama.phase);
            if (at != null) yama.phaseTimes.set(yama.phase, formatTicks(Math.max(0, i - at)));
          } else if (yama.current) {
            const at = yama.minionStart.get(yama.minionPhase);
            if (at != null) yama.minionTimes.set(yama.minionPhase, formatTicks(Math.max(0, i - at)));
          }
        } else b.time = formatTicks(Math.max(0, i - b.startTick + 1));
      }
    }
    // TimersCAPanelOverlay: the last boss's lines while ticks are left and its Show is on.
    if (!s || !plugKnown || displayLeft <= 0 || !lastBoss || !s.show[lastBoss] || !states[lastBoss].known) {
      out.push(null);
      continue;
    }
    out.push(linesOf(lastBoss, states[lastBoss], yama, s));
  }
  return out;
}

function linesOf(boss: TimersCaBoss, b: BossState, yama: YamaState, s: TimersCaSettings): TimersCaTick {
  if (boss !== 'yama' || !s.yamaSplits) return [[NAMES[boss], b.time]];
  const out: [string, string][] = [['Total', b.time]];
  for (const [k, v] of yama.phaseTimes) {
    out.push([`Phase ${k}`, v]);
    const m = s.minionSplits ? yama.minionTimes.get(k) : undefined;
    if (m != null) out.push([`Minion ${k}`, m]);
  }
  return out;
}

export const timersCa: HubxPlugin<TimersCaSettings, TimersCaTick> = {
  id: 'timersCa',
  label: 'Timers CA',
  hubName: 'timers-ca',
  enableKey: 'timerscaplugin',
  settings: timersCaSettings,
  timeline: timersCaTimeline,
  panels(x, _s, t) {
    if (!t?.length) return [];
    const font = x.look.interfaceFont;
    const lines: PanelLine[] = t.map(([left, right]) => ({ left, right }));
    // OverlayPanel's PanelComponent at its default width, in the panels' font and background.
    const p = panelLayout(lines, STANDARD_WIDTH, font, measureWith(x.world, font));
    const bg = x.look.background;
    return [{ name: 'TimersCAPanelOverlay', position: 'TOP_LEFT', priority: PRIORITY_DEFAULT, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, font, p, px, py, bg) }];
  },
};
