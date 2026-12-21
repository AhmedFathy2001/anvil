/**
 * What the reminder plugins (Spell Reminder, Vengeance Helper, Unpotted Reminder) read off the tape,
 * and the one-line box they all draw: a PanelComponent with a single LineComponent at a width the
 * plugin sets, in its own colour, snapped where the plugin puts it. Pure apart from `reminderPanel`'s
 * drawing.
 *
 * The plugins act on game events the tape doesn't carry as such (varbits, ChatMessage, StatChanged,
 * GraphicChanged); each tick's events are rebuilt here from what it does carry: the chat lines, the
 * recording player's animation, spot animations and overhead text, the levels and xp gains, the
 * inventory and equipment, the spellbook and the hitpoints orb.
 */
import { subjectLimit } from './safeRegex';
import type { Argb } from '../parse';
import { drawPanel, measureWith, panelLayout } from './draw';
import type { HubxPanel, HubxScene, TapeFrame } from './types';
import { warmOrigin } from '../warmOrigin';

/** A frame's `ui` patch, or undefined. */
export function uiOf(f: TapeFrame | undefined): Record<string, unknown> | undefined {
  const ui = f?.[5];
  return ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>) : undefined;
}

/** Tick start times as the playback has them: by game cycle when every frame has one in order, else 600 ms a tick. */
export function tickTimes(frames: readonly TapeFrame[]): number[] {
  const cyc = frames.map((f) => (typeof f[6] === 'number' && Number.isSafeInteger(f[6]) && (f[6] as number) >= 0 ? (f[6] as number) : null));
  const byCycle = cyc.length > 0 && cyc.every((c, i) => c != null && (i === 0 || (c > cyc[i - 1]! && c - cyc[i - 1]! <= 3000)));
  // From the window's first tick (overlays/warmOrigin: a lead before it counts below 0).
  const o = warmOrigin(frames);
  return byCycle ? cyc.map((c) => (c! - cyc[o]!) * 20) : frames.map((_, i) => (i - o) * 600);
}

/** The client's game cycle at replay time `ms` (the first frame's cycle on; ms / 20 without one). */
export function gameCycle(frames: readonly TapeFrame[], ms: number): number {
  const c0 = frames[0]?.[6];
  return (typeof c0 === 'number' && Number.isSafeInteger(c0) ? c0 : 0) + Math.floor(ms / 20);
}

/** The recording player's actor row that tick, or null. */
export function meRow(f: TapeFrame | undefined): readonly unknown[] | null {
  const a = f?.[2];
  if (!Array.isArray(a)) return null;
  for (const r of a) if (Array.isArray(r) && r[0] === 'me') return r;
  return null;
}

/** An actor row's spot animation ids. */
export function spotIds(r: readonly unknown[] | null): number[] {
  const s = r?.[13];
  if (!Array.isArray(s)) return [];
  return s.filter((g): g is unknown[] => Array.isArray(g) && typeof g[0] === 'number').map((g) => g[0] as number);
}

/** A chat message as the tape has it: [type, sender, text]. */
export type TapeChatLine = readonly [number, string, string];

/**
 * The chat messages that came on tick `i`. Reel writes a tick's chat with the frame after it, so they
 * are frame i+1's (and the first frame's own on tick 0).
 */
export function chatOn(frames: readonly TapeFrame[], i: number): TapeChatLine[] {
  const read = (f: TapeFrame | undefined): TapeChatLine[] => {
    const c = uiOf(f)?.chat;
    if (!Array.isArray(c)) return [];
    return c.filter((l): l is unknown[] => Array.isArray(l) && typeof l[2] === 'string').map((l) => [typeof l[0] === 'number' ? l[0] : -1, typeof l[1] === 'string' ? l[1] : '', l[2] as string] as const);
  };
  return i === 0 ? [...read(frames[0]), ...read(frames[1])] : read(frames[i + 1]);
}

/** The most ticks before the first frame a line is read as (an hour). */
export const MAX_TICKS_BEFORE = 6000;

/**
 * How many ticks before the first frame a chat line of it came: a live viewer's buffer cut at a teleport (or
 * a window's start) folds the lines before it into the first frame's chat, each with the epoch ms it came
 * (lib/replaySessionRules assembleWindow, a 4th element). 0 for any other line.
 */
export function ticksBefore(frames: readonly TapeFrame[], line: readonly unknown[], ownFrame = false): number {
  const f0 = frames[0]?.[0];
  const ms = line[3];
  // The frame that carried it is a tick after the tick it came on (chatOn); `ownFrame`: read as its frame's own tick.
  if (typeof f0 !== 'number' || typeof ms !== 'number' || !Number.isFinite(f0) || !Number.isFinite(ms) || ms >= f0) return 0;
  // Capped: tape times are the recorder's, and nothing a reader does with this should scale with it.
  return Math.min(MAX_TICKS_BEFORE, Math.round((f0 - ms) / 600) + (ownFrame ? 0 : 1));
}

/** chatOn with, for each line, the ticks before the first frame it came (ticksBefore; 0 past tick 0). */
export function chatOnTimed(frames: readonly TapeFrame[], i: number): (readonly [number, string, string, number])[] {
  const read = (f: TapeFrame | undefined, early: boolean) => {
    const c = uiOf(f)?.chat;
    if (!Array.isArray(c)) return [];
    return c
      .filter((l): l is unknown[] => Array.isArray(l) && typeof l[2] === 'string')
      .map((l) => [typeof l[0] === 'number' ? l[0] : -1, typeof l[1] === 'string' ? l[1] : '', l[2] as string, early ? ticksBefore(frames, l) : 0] as const);
  };
  return i === 0 ? [...read(frames[0], true), ...read(frames[1], false)] : read(frames[i + 1], false);
}

/** ChatMessageType.GAMEMESSAGE. */
export const GAMEMESSAGE = 0;

/** Text.standardize: tags gone, lower case, trimmed (and the tape's colour macros gone). */
export const standardize = (s: string) => s.replace(/<[^>]*>/g, '').replace(/@[a-z_]+@/gi, '').replace(/ /g, ' ').trim().toLowerCase();

/** Text.removeTags (and the tape's colour macros). */
export const removeTags = (s: string) => s.replace(/<[^>]*>/g, '').replace(/@[a-z_]+@/gi, '');

/**
 * A config regex as Java's Pattern.matcher(message).matches() reads it: the whole message. One that
 * doesn't compile is "" (as the plugins fall back), which never matches since empty messages are skipped.
 */
export function wholeMatch(pattern: string): (s: string) => boolean {
  let m = MATCHERS.get(pattern);
  if (m) return m;
  m = () => false;
  // The streamer's pattern runs in every viewer's browser: refused when it could hang (safeRegex), and
  // run on at most as much text as its shape allows.
  const limit = pattern ? subjectLimit(pattern) : 0;
  if (limit > 0) {
    try {
      const re = new RegExp(`^(?:${pattern})$`, 'su');
      m = (s) => s !== '' && re.test(s.length > limit ? s.slice(0, limit) : s);
    } catch {
      // Not a pattern JavaScript reads: as one that didn't compile.
    }
  }
  if (MATCHERS.size > 256) MATCHERS.clear();
  MATCHERS.set(pattern, m);
  return m;
}
const MATCHERS = new Map<string, (s: string) => boolean>();

/**
 * Values the tape sends only when they change, carried forward: `read` turns a frame's patch into the
 * value (undefined when the frame doesn't carry it); ticks before the first carry `initial`.
 */
export function carried<T>(frames: readonly TapeFrame[], read: (ui: Record<string, unknown>) => T | undefined, initial: T): T[] {
  let cur = initial;
  return frames.map((f) => {
    const ui = uiOf(f);
    const v = ui ? read(ui) : undefined;
    if (v !== undefined) cur = v;
    return cur;
  });
}

/** The spellbook (varbit 4070: 0 standard, 1 ancient, 2 lunar, 3 arceuus) each tick, from `tabs`; -1 before it's known. */
export function spellbooks(frames: readonly TapeFrame[]): number[] {
  return carried(frames, (ui) => (Array.isArray(ui.tabs) && Number.isInteger(ui.tabs[0]) ? (ui.tabs[0] as number) : undefined), -1);
}

/** The levels (`lv`: boosted then real, Skill order) each tick; null before the first. */
export function levels(frames: readonly TapeFrame[]): ({ boosted: number[]; real: number[] } | null)[] {
  return carried<{ boosted: number[]; real: number[] } | null>(
    frames,
    (ui) => {
      const v = ui.lv;
      if (!Array.isArray(v) || v.length < 2) return undefined;
      const n = v.length >> 1;
      const int = (x: unknown) => (Number.isInteger(x) ? (x as number) : 0);
      return { boosted: v.slice(0, n).map(int), real: v.slice(n).map(int) };
    },
    null,
  );
}

/** An item container patch (`inv`/`eq`: id, quantity pairs) as its ids. */
export const itemIds = (v: unknown): number[] | undefined => (Array.isArray(v) ? v.filter((_, k) => k % 2 === 0).map((x) => (Number.isInteger(x) ? (x as number) : -1)) : undefined);

/** The tick's xp gains, [skill, amount]. */
export function xpGains(f: TapeFrame | undefined): [number, number][] {
  const v = uiOf(f)?.xp;
  if (!Array.isArray(v)) return [];
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < v.length; k += 2) if (Number.isInteger(v[k]) && Number.isInteger(v[k + 1]) && (v[k + 1] as number) > 0) out.push([v[k] as number, v[k + 1] as number]);
  return out;
}

/** The ticks the recording player died on: its hitpoints orb going to 0 (ActorDeath for the local player). */
export function deaths(frames: readonly TapeFrame[]): boolean[] {
  let hp = -1;
  return frames.map((f) => {
    const o = uiOf(f)?.orbs;
    if (!Array.isArray(o) || !Number.isInteger(o[0])) return false;
    const was = hp;
    hp = o[0] as number;
    return was > 0 && hp === 0;
  });
}

/**
 * A spot animation starting on the recording player that tick (in its list now, not the tick before),
 * as GraphicChanged reports it.
 */
export function spotStarts(frames: readonly TapeFrame[]): Set<number>[] {
  let prev = new Set<number>();
  return frames.map((f) => {
    const now = new Set(spotIds(meRow(f)));
    const fresh = new Set([...now].filter((g) => !prev.has(g)));
    prev = now;
    return fresh;
  });
}

/**
 * An animation started on the recording player that tick: `id` there now with its first frames, or
 * not there the tick before.
 */
export function animStarts(frames: readonly TapeFrame[], id: number): boolean[] {
  let prev: readonly unknown[] | null = null;
  return frames.map((f) => {
    const me = meRow(f);
    const was = prev;
    if (me) prev = me;
    if (!me || me[5] !== id) return false;
    const frame = typeof me[12] === 'number' ? me[12] : -1;
    const before = was && was[5] === id ? (typeof was[12] === 'number' ? was[12] : -1) : null;
    return before == null || (frame >= 0 && before >= 0 && frame < before);
  });
}

/** Overhead text appearing over the recording player that tick (it wasn't there the tick before). */
export function overheadSaid(frames: readonly TapeFrame[], text: string): boolean[] {
  let prev: unknown = null;
  return frames.map((f) => {
    const me = meRow(f);
    if (!me) return false;
    const now = me[15] ?? null;
    const was = prev;
    prev = now;
    return now === text && was !== text;
  });
}

/** Overlay.PRIORITY_DEFAULT. */
export const PRIORITY_DEFAULT = 0.25;

/**
 * Overlays of equal priority keep the order OverlayManager got them in (a stable sort), so one added
 * later sits further from its corner. placeOverlays keeps only priority and list order: an overlay
 * added on tick `t` gets its priority lowered by a hair per tick so it follows the ones added before it.
 */
export const addedPriority = (t: number) => PRIORITY_DEFAULT - (t + 1) * 1e-9;

/** java.awt.FontMetrics.stringWidth in a game font (tags removed). */
export const textWidth = (x: Pick<HubxScene, 'world'>, font: number, s: string) => measureWith(x.world, font)(s);

/**
 * How far above the game font's baseline RuneLite's own TTF puts the glyphs, by game font: measured on
 * the real frames (session 13, three reminder boxes), the plain font's text sits 2 px higher.
 */
const TEXT_LIFT: Record<number, number> = { 495: 2 };

/**
 * The reminder box: a PanelComponent whose preferred width is `width`, holding one LineComponent with
 * `text` (wrapped to the width less the borders), its background `bg` (null: none drawn), drawn in
 * the panels' font.
 */
export function reminderPanel(x: Pick<HubxScene, 'world' | 'look'>, name: string, position: HubxPanel['position'], priority: number, text: string, width: number, bg: Argb | null): HubxPanel {
  const font = x.look.interfaceFont;
  const laid = panelLayout([{ left: text }], width, font, measureWith(x.world, font));
  const lift = TEXT_LIFT[font] ?? 0;
  const p = lift ? { ...laid, texts: laid.texts.map((t) => ({ ...t, y: t.y - lift })) } : laid;
  return { name, position, priority, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, font, p, px, py, bg) };
}
