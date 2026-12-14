/**
 * RuneLite's FPS Control, its "Draw FPS indicator" (FpsOverlay, ABOVE_WIDGETS): "<fps> FPS" in the canvas's
 * top right corner, 1 pixel in, yellow (red while the frame rate is limited), in the overlay font with
 * its shadow. Off by default, as the plugin is.
 *
 * Reel records the client's frame rate (`fps`) while the indicator is on. Not recorded: the client's
 * focus, so a limit set only for an unfocused client leaves it yellow; and the bottom-line layout's
 * logout button, which the plugin steps left of. Adapted from RuneLite (BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md).
 */
import { carried } from './reminderTape';
import type { HubxPlugin, TapeFrame } from './types';
import { bool } from './util';

export interface FpsControlSettings {
  /** limitFps: the number is drawn red. */
  limited: boolean;
}

/** Group "fpscontrol" recorded (the plugin on) and the indicator not switched off. */
export const fpsDrawn = (m: ReadonlyMap<string, string>) => m.has('fpscontrol') && bool(m.get('fpscontrol.drawFps'), true);

/** The recorded frame rate each tick, carried; null before the first (and in recordings without it). */
export function fpsTimeline(frames: readonly TapeFrame[]): (number | null)[] {
  return carried<number | null>(frames, (ui) => (Number.isInteger(ui.fps) && (ui.fps as number) >= 0 && (ui.fps as number) < 10_000 ? (ui.fps as number) : undefined), null);
}

/** The text and where it goes: right edge 1 pixel in from the canvas's, baseline (ascent - descent) + 1 down. */
export function fpsText(fps: number, limited: boolean, canvasWidth: number, width: (s: string) => number): { text: string; x: number; y: number; rgb: number } {
  const text = `${fps} FPS`;
  // RuneScape fonts at 16 px: ascent less descent is 10 for each.
  return { text, x: canvasWidth - width(text) - 1, y: 10 + 1, rgb: limited ? 0xff0000 : 0xffff00 };
}

export const fpsControl: HubxPlugin<FpsControlSettings, number | null> = {
  id: 'fpsControl',
  label: 'FPS Control',
  hubName: null,
  enableKey: 'fpsplugin',
  enabledByDefault: false,
  drawn: fpsDrawn,
  settings: (m) => ({ limited: bool(m.get('fpscontrol.limitFps'), false) }),
  timeline: (frames) => fpsTimeline(frames),
};
