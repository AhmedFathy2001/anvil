import type { ComponentType } from 'react';

/**
 * Seams for pieces built in other branches, so either merges first (README "Seams").
 *
 * InstantReplay: the instant replay popover (components/live/InstantReplayPopover, #1082). Given to
 * LiveWithLayer, a Catch me up jump on the embed page plays the moment in it (canvas C1c) and the
 * streamer's video stays on the stage; without it the stage swaps to the 3D view and seeks there.
 */
export interface InstantReplayProps {
  streamKey: string;
  fromMs: number;
  toMs: number;
  title: string;
  onClose: () => void;
}
export type InstantReplayComponent = ComponentType<InstantReplayProps>;

/** How long an instant replay of a Catch me up moment runs: a little before it, a little after. */
export const REPLAY_LEAD_MS = 5_000;
export const REPLAY_TAIL_MS = 10_000;
