/**
 * What a board tile's hover/focus card says (components/TileHoverCard). Pure: it reads only what the
 * board already holds for the tile, so showing the card never costs a request.
 */

export type TileHoverState = 'done' | 'open' | 'locked' | 'needs_proof';

export interface TileHoverInput {
  label: string;
  /** Teams that finished the tile, in the view being drawn. */
  doneBy?: { name: string }[];
  /** Not reachable yet (a race tile ahead of the team). */
  locked?: boolean;
  /** Counted from a screenshot, not by the plugin. */
  manualOnly?: boolean;
  /** Count progress; `text` is a COMBO's own short wording. */
  progress?: { current: number; required: number; text?: string } | null;
  stat?: { current: number; goal: number } | null;
  /** Progress already worded by the board ("12/50"). Used when no numbers are held. */
  progressText?: string | null;
  /** Teammates planning to go for it. */
  claimedBy?: { name: string; mine?: boolean }[];
  points?: number;
  /** The whole-event view (no one team picked): the count shown is the furthest team's. */
  overview?: boolean;
  /** A COMBO's parts, each with its own figures (lib/comboPartView comboPartLines). */
  parts?: { label: string; text: string; done: boolean }[] | null;
  /** How it's won, short (lib/tileWinWords winChip): "Most wins", "First to finish". */
  win?: string | null;
}

export interface TileHoverView {
  title: string;
  state: TileHoverState;
  stateLabel: string;
  /** "12 of 50", or null when nothing is counted. */
  progress: string | null;
  /** "Going for it: you, Alice". */
  who: string | null;
  points: string | null;
  /** A combo's parts while it is open: "Thieving XP" / "45,210 of 100,000 Thieving XP, 45%". */
  parts: { label: string; text: string; done: boolean }[] | null;
  /** "Most wins", "First to finish"; null for a pass-or-fail tile. */
  win: string | null;
}

const num = (n: number) => n.toLocaleString('en-US');

export function tileHoverView(i: TileHoverInput): TileHoverView {
  const done = i.doneBy ?? [];
  let state: TileHoverState = 'open';
  let stateLabel = 'Open';
  if (done.length > 0) {
    state = 'done';
    const names = done.map((d) => d.name).filter(Boolean);
    stateLabel = names.length === 0 ? 'Done' : done.length <= 2 ? `Done by ${names.join(', ')}` : `Done by ${done.length} teams`;
  } else if (i.locked) {
    state = 'locked';
    stateLabel = 'Locked';
  } else if (i.manualOnly) {
    state = 'needs_proof';
    stateLabel = 'Needs a screenshot';
  }
  let progress: string | null = null;
  if (done.length === 0) {
    // A one-off ("0 of 1") says nothing the state line doesn't.
    if (i.progress && (i.progress.text || i.progress.required > 1)) progress = i.progress.text ?? `${num(i.progress.current)} of ${num(i.progress.required)}`;
    else if (i.stat && i.stat.goal > 0) progress = `${num(i.stat.current)} of ${num(i.stat.goal)}`;
  }
  if (progress === null && done.length === 0 && i.progressText) progress = i.progressText;
  if (progress !== null && i.overview) progress = `Furthest team: ${progress}`;
  const claims = i.claimedBy ?? [];
  const who = claims.length > 0 && done.length === 0 ? `Going for it: ${claims.map((c) => (c.mine ? 'you' : c.name)).join(', ')}` : null;
  const points = i.points !== undefined ? `${i.points} point${i.points === 1 ? '' : 's'}` : null;
  const parts = done.length === 0 && i.parts?.length ? i.parts : null;
  return { title: i.label, state, stateLabel, progress, who, points, parts, win: i.win ?? null };
}
