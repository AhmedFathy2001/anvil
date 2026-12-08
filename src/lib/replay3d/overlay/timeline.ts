/**
 * Where the branding sits in an exported clip, as pure timing: an optional title card over the first
 * seconds, the replay, then an end card (the last scene frame held, darkened, under it). Moment cards
 * slide in as lower-thirds at their times. Times are output ms from the start of the export.
 */

export interface MomentCard {
  /** Clip time (ms from the replay's first tick) the card appears. */
  at: number;
  title: string;
  sub?: string;
  /** CSS colour for the card's stripe; gold when absent. */
  accent?: string;
  /** How long it stays up, entry and exit included (default 3.2 s). */
  holdMs?: number;
}

export interface Branding {
  /** "Made with Anvil" mark in a corner of every frame (default on). */
  watermark?: boolean;
  /** Title card over the opening seconds; shown when `title` is set and this isn't false. */
  titleCard?: boolean;
  title?: string;
  subtitle?: string;
  /** End card after the clip (default on). */
  endCard?: boolean;
  eventName?: string;
  clanName?: string;
}

export const TITLE_CARD_MS = 2600;
export const END_CARD_MS = 3500;
export const MOMENT_HOLD_MS = 3200;
/** Fade / slide time for cards. */
export const CARD_FADE_MS = 400;

export const JAGEX_NOTICE = 'Not affiliated with Jagex. Old School RuneScape is a trademark of Jagex Limited.';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export const hasTitleCard = (b: Branding) => b.titleCard !== false && !!b.title?.trim();
export const hasEndCard = (b: Branding) => b.endCard !== false;

/** Length of the exported video for a trimmed clip of `clipMs`. */
export function outputLength(clipMs: number, b: Branding): number {
  return clipMs + (hasEndCard(b) ? END_CARD_MS : 0);
}

export interface OverlayPhase {
  /** Clip-relative time to draw the scene at (held at the clip's end during the end card). */
  sceneMs: number;
  /** 0..1 opacity of the title card. */
  title: number;
  /** 0..1 opacity of the end card. */
  end: number;
  /** 0..1 opacity of the corner mark (hidden under the cards). */
  mark: number;
}

/** What to draw at output time `t` of a clip `clipMs` long (trimmed length, before the end card). */
export function phaseAt(t: number, clipMs: number, b: Branding): OverlayPhase {
  const sceneMs = Math.min(Math.max(0, t), Math.max(0, clipMs - 1));
  let title = 0;
  if (hasTitleCard(b) && t < TITLE_CARD_MS) title = t < TITLE_CARD_MS - CARD_FADE_MS ? 1 : clamp01((TITLE_CARD_MS - t) / CARD_FADE_MS);
  let end = 0;
  if (hasEndCard(b) && t >= clipMs) end = clamp01((t - clipMs) / CARD_FADE_MS);
  const mark = b.watermark === false ? 0 : 1 - Math.max(title, end);
  return { sceneMs, title, end, mark };
}

export interface MomentState {
  card: MomentCard;
  /** 0..1: slid in (1 = fully in). */
  shown: number;
}

/** The moment card up at clip time `t` (a later card replaces an earlier one still up), or null. */
export function momentAt(cards: readonly MomentCard[], t: number): MomentState | null {
  let best: MomentState | null = null;
  for (const card of cards) {
    const hold = card.holdMs ?? MOMENT_HOLD_MS;
    const age = t - card.at;
    if (age < 0 || age >= hold) continue;
    const shown = Math.min(clamp01(age / CARD_FADE_MS), clamp01((hold - age) / CARD_FADE_MS));
    if (!best || card.at >= best.card.at) best = { card, shown };
  }
  return best;
}
