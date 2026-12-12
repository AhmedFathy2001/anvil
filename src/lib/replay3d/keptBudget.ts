/**
 * How much built map a session keeps for its stretches (lib/replay3d keptMaps), by device: a raid room
 * is 50 to 110 MB of vertex data, and a phone or Discord's Activity has far less to spare than a
 * desktop. Pure: the page passes what the browser says (deviceMemory, pointer, screen).
 */
const MB = 1 << 20;

/** The budget on a desktop with 8 GB or more, or one whose memory the browser doesn't tell. */
export const KEPT_BUDGET_MAX = 384 * MB;
/** At 4 GB or less. */
export const KEPT_BUDGET_LOW = 96 * MB;
/** Between 4 and 8 GB. */
export const KEPT_BUDGET_MID = 192 * MB;
/** The most a phone keeps, whatever its memory. */
export const KEPT_BUDGET_PHONE = 128 * MB;
/** Below this many CSS pixels on the short side, a screen counts as a phone's. */
export const PHONE_SCREEN_PX = 600;

export interface DeviceHints {
  /** navigator.deviceMemory (GB, rounded down by the browser), when it says. */
  deviceMemory?: number;
  /** The main pointer is coarse (a finger). */
  coarsePointer?: boolean;
  /** The screen's short side, CSS pixels. */
  screenShort?: number;
}

export function keptBudgetFor(d: DeviceHints): number {
  const gb = d.deviceMemory;
  let budget = gb == null || !Number.isFinite(gb) || gb <= 0 ? KEPT_BUDGET_MAX : gb <= 4 ? KEPT_BUDGET_LOW : gb < 8 ? KEPT_BUDGET_MID : KEPT_BUDGET_MAX;
  const phone = !!d.coarsePointer || (d.screenShort != null && d.screenShort > 0 && d.screenShort < PHONE_SCREEN_PX);
  if (phone) budget = Math.min(budget, KEPT_BUDGET_PHONE);
  return budget;
}

/** This browser's hints (none outside one). */
export function deviceHints(): DeviceHints {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return {};
  const nav = navigator as Navigator & { deviceMemory?: number };
  let coarse = false;
  try {
    coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    coarse = false;
  }
  const s = window.screen;
  return { deviceMemory: nav.deviceMemory, coarsePointer: coarse, screenShort: s ? Math.min(s.width, s.height) : undefined };
}
