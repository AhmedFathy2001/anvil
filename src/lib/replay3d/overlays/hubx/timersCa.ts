/**
 * Timers CA (PaJau's hub plugin "timers-ca"): a panel of fight times for Combat Achievement bosses, snapped at
 * top left under the info boxes, and Duke Sucellus's ticks to respawn over the player. Times are ticks as
 * m:ss.t ("%2d:%02d.%d", a tick 0.6 s).
 *
 * The plugin's memory per tick is timersCaState's machine; here are its settings, the lines each boss draws
 * (Boss.getLines and its overrides) and the drawing:
 * - TimersCAPanelOverlay: the last boss's lines while "Display duration" ticks (100) are left since the player
 *   was last in its region, and its `<boss>Show` is on. A leave or a reset doesn't clear them: the last fight's
 *   values stay up (Yama's splits until her next fight, Duke's until he next falls asleep).
 * - TimersCAOverlay: Duke Sucellus's respawn ticks (20 from his kill message, counting down in his region) over
 *   the player's tile, Arial bold 16, orange.
 *
 * A tape that starts mid-fight: a window's or a live join's first tick carries what the ticks held before it
 * gave (`tca`, lib/replaySessionRules assembleWindow); without them the fight's lines wait for the next thing
 * the plugin times from (see timersCaState).
 */
import { drawPanel, measureWith, panelLayout, STANDARD_WIDTH, type PanelLine } from './draw';
import { PRIORITY_DEFAULT } from './reminderTape';
import { formatTicks, readTcaState, TCA_BOSSES, TCA_NAMES, TcaMachine, type TcaState, type TimersCaBoss } from './timersCaState';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, int, oneOf, reader, rgba } from './util';
import { project } from './ground';

export { formatTicks, type TimersCaBoss };

type DisplayTimer = 'ALWAYS' | 'ON_DEATH' | 'NEVER';
type AraxxorStop = 'SIX_KILLS' | 'FIVE_KILLS' | 'DONT_SHOW' | 'NEVER';
type MaggotCaKills = 'CONDENSED' | 'DETAILED' | 'DONT_SHOW';

export interface TimersCaSettings {
  /** "Display duration": ticks the panel stays up after leaving a boss's room. */
  displayTicks: number;
  /** Each boss's "Show" (`<boss>Show`). */
  show: Readonly<Record<TimersCaBoss, boolean>>;
  yamaSplits: boolean;
  minionSplits: boolean;
  /** Duke Sucellus: "Ticks to respawn", "Duke Time", "Prep Time". */
  dukeRespawn: boolean;
  dukeTime: DisplayTimer;
  prepTime: DisplayTimer;
  /** Hueycoatl's "Show split" (key `hueycoatl`). */
  hueySplit: boolean;
  araxxorStop: AraxxorStop;
  maggotKills: boolean;
  maggotExpected: boolean;
  maggotCaKills: MaggotCaKills;
}

/** Group "timersCaKat". */
export function timersCaSettings(m: ReadonlyMap<string, string>): TimersCaSettings {
  const g = reader(m, 'timersCaKat');
  const show = {} as Record<TimersCaBoss, boolean>;
  for (const b of TCA_BOSSES) show[b] = bool(g(`${b}Show`), true);
  const timers = ['ALWAYS', 'ON_DEATH', 'NEVER'] as const;
  return {
    displayTicks: int(g('displayTicksRemaining'), 100, -1e6, 1e6),
    show,
    yamaSplits: bool(g('showYamaSplits'), true),
    minionSplits: bool(g('showMinionSplits'), true),
    dukeRespawn: bool(g('showDukeTicksToRespawn'), true),
    dukeTime: oneOf(g('dukeTime'), timers, 'ALWAYS'),
    prepTime: oneOf(g('prepTime'), timers, 'ALWAYS'),
    hueySplit: bool(g('hueycoatl'), true),
    araxxorStop: oneOf(g('araxxorStop'), ['SIX_KILLS', 'FIVE_KILLS', 'DONT_SHOW', 'NEVER'] as const, 'SIX_KILLS'),
    maggotKills: bool(g('maggotKingInstanceKills'), true),
    maggotExpected: bool(g('maggotKingExpectedKillTime'), true),
    maggotCaKills: oneOf(g('maggotCaKills'), ['CONDENSED', 'DETAILED', 'DONT_SHOW'] as const, 'CONDENSED'),
  };
}

/** One LineComponent: left, right, and the right's colour when not white. */
export type TimersCaLine = readonly [string, string] | readonly [string, string, number];

/** What the plugin draws on a tick: the panel's lines (null: no panel) and Duke's respawn ticks (0: none). */
export interface TimersCaTick {
  lines: readonly TimersCaLine[] | null;
  revive: number;
}

const PASTEL_GREEN = rgba(150, 255, 150);
const PASTEL_RED = rgba(255, 150, 150);
const WHITE = rgba(255, 255, 255);

const shown = (v: string | null) => v ?? '';

/** The boss's getLines() for the state after a tick. */
export function timersCaLines(boss: TimersCaBoss, st: TcaState, s: TimersCaSettings): TimersCaLine[] {
  const c = st.b[boss];
  const name = TCA_NAMES[boss];
  const time = shown(c.time);
  switch (boss) {
    case 'yama': {
      if (!s.yamaSplits) return [[name, time]];
      const out: TimersCaLine[] = [['Total', time]];
      const minions = new Map(st.yama.minionTimes);
      for (const [k, v] of st.yama.phaseTimes) {
        out.push([`Phase ${k}`, v]);
        const m = s.minionSplits ? minions.get(k) : undefined;
        if (m != null) out.push([`Minion ${k}`, m]);
      }
      return out;
    }
    case 'duke': {
      const d = st.duke;
      const out: TimersCaLine[] = [['Total', time]];
      if (s.prepTime === 'ALWAYS' || (s.prepTime === 'ON_DEATH' && d.dead)) out.push(['Prep', shown(d.prep)]);
      if (s.dukeTime === 'ALWAYS' || (s.dukeTime === 'ON_DEATH' && d.dead)) out.push([name, shown(d.duke)]);
      return out;
    }
    case 'hueycoatl': {
      const out: TimersCaLine[] = [['Total', time]];
      if (s.hueySplit) out.push(['Body', shown(st.huey.tail)], [name, shown(st.huey.head)]);
      return out;
    }
    case 'araxxor': {
      const a = st.araxxor;
      const out: TimersCaLine[] = [[name, time]];
      if (s.araxxorStop !== 'DONT_SHOW') {
        const kills = a.kills ?? -1;
        // The C.A. clock as the setting stops it: at the fifth or sixth kill, or never.
        const ca = s.araxxorStop === 'SIX_KILLS' && kills >= 6 && a.at6 != null ? a.at6 : s.araxxorStop === 'FIVE_KILLS' && kills >= 5 && a.at5 != null ? a.at5 : a.ca;
        out.push(['C.A.', shown(ca)], ['Kills', a.kills == null ? '' : String(a.kills)]);
      }
      return out;
    }
    case 'maggotking': {
      const m = st.maggot;
      const out: TimersCaLine[] = [[name, time]];
      if (!s.maggotKills) return out;
      out.push(['Kills', m.kills == null ? '' : String(m.kills)]);
      // The instance's kills from before what the tape holds: the lines that count them aren't drawn.
      if (m.kills == null) return out;
      const valid = m.times.filter((x) => x > 0).length;
      if (s.maggotCaKills === 'DETAILED' && m.kills <= 5) m.times.forEach((x, i) => x > 0 && out.push([`Kill ${i + 1}`, formatTicks(x), x > 180 ? PASTEL_RED : PASTEL_GREEN]));
      if (s.maggotCaKills !== 'DONT_SHOW') out.push([`C.A. (${valid})`, shown(m.ca)]);
      if (s.maggotExpected && m.kills < 5 && m.expected != null) out.push(['Estimated', m.expected, m.expected.startsWith('-') ? PASTEL_RED : WHITE]);
      return out;
    }
    default:
      return [[name, time]];
  }
}

/** The plugin's drawing per tick, from the tape. `settingsAt(i)` null: the plugin off then. */
export function timersCaTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => TimersCaSettings | null): TimersCaTick[] {
  // A window's first tick may carry what the ticks before it gave (its own lines came before it, already read).
  const f0 = frames[0]?.[5];
  const seed = f0 && typeof f0 === 'object' && !Array.isArray(f0) ? readTcaState((f0 as { tca?: unknown }).tca) : null;
  const m = new TcaMachine(seed ?? undefined);
  const out: TimersCaTick[] = [];
  for (let i = 0; i < frames.length; i++) {
    m.step(frames[i], frames[i + 1]);
    const s = settingsAt(i);
    const v = m.view();
    if (!s || !v) {
      out.push({ lines: null, revive: 0 });
      continue;
    }
    const revive = s.dukeRespawn ? v.revive : 0;
    // TimersCAPanelOverlay: the last boss's lines while ticks are left and its Show is on.
    const up = Number.isFinite(v.since) && s.displayTicks - v.since > 0 && s.show[v.boss];
    out.push({ lines: up ? timersCaLines(v.boss, m.s, s) : null, revive });
  }
  return out;
}

const ORANGE = rgba(255, 200, 0);

export const timersCa: HubxPlugin<TimersCaSettings, TimersCaTick> = {
  id: 'timersCa',
  label: 'Timers CA',
  hubName: 'timers-ca',
  enableKey: 'timerscaplugin',
  settings: timersCaSettings,
  timeline: timersCaTimeline,
  scene(x, _s, t) {
    if (!t?.revive) return;
    // TimersCAOverlay: Perspective.getCanvasTextLocation at the player's tile (z offset 0), centred on its
    // width, then renderTextLocation (a black shadow 1 px down-right, then the text) in Arial bold 16.
    const me = x.actors.find((a) => a.key === 'me');
    if (!me || !x.world.inBounds(me.x, me.y)) return;
    const at = project(x.cam, x.world.worldToScene(me.x, me.y, x.plane), x.w, x.h);
    if (!at) return;
    const c = x.c;
    const text = String(t.revive);
    c.save();
    c.font = `bold ${Math.round(16 * x.scale)}px Arial, Helvetica, sans-serif`;
    c.textBaseline = 'alphabetic';
    const left = Math.round(at[0] - Math.trunc(c.measureText(text).width / 2));
    const d = Math.max(1, Math.round(x.scale));
    c.fillStyle = '#000';
    c.fillText(text, left + d, at[1] + d);
    c.fillStyle = `rgb(${(ORANGE >> 16) & 255},${(ORANGE >> 8) & 255},${ORANGE & 255})`;
    c.fillText(text, left, at[1]);
    c.restore();
  },
  panels(x, _s, t) {
    if (!t?.lines?.length) return [];
    const font = x.look.interfaceFont;
    const lines: PanelLine[] = t.lines.map((l) => (l.length === 3 ? { left: l[0], right: l[1], rightColour: l[2] } : { left: l[0], right: l[1] }));
    // OverlayPanel's PanelComponent at its default width, in the panels' font and background.
    const p = panelLayout(lines, STANDARD_WIDTH, font, measureWith(x.world, font));
    const bg = x.look.background;
    return [{ name: 'TimersCAPanelOverlay', position: 'TOP_LEFT', priority: PRIORITY_DEFAULT, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, font, p, px, py, bg) }];
  },
};
