// Anvil Reel's OBS setup, as steps (the /reel/obs page and Reel's own panel walk the same four).
// Pure: no database. Reel reports where OBS stands (POST /api/reel/status); the page ticks the steps
// up to there.

/** What Reel last found. In order: each one means every step before it is done. */
export const OBS_STATES = ['unreachable', 'badPassword', 'noBuffer', 'badFolder', 'ready'] as const;
export type ObsState = (typeof OBS_STATES)[number];
export const isObsState = (v: unknown): v is ObsState => typeof v === 'string' && (OBS_STATES as readonly string[]).includes(v);

/** A report older than this: Reel isn't running (RuneLite closed), so nothing is known. */
export const OBS_STATUS_TTL_MS = 2 * 60_000;

export const OBS_STEPS = [
  { id: 'reach', title: 'Open OBS', fix: 'Open OBS, then let Reel talk to it: in OBS click Tools, WebSocket Server Settings, and tick Enable WebSocket server.' },
  { id: 'password', title: 'Let Reel talk to OBS', fix: 'Paste OBS’s password into Reel’s panel. In OBS: Tools, WebSocket Server Settings, Show Connect Info, then copy the password.' },
  { id: 'buffer', title: 'Turn on OBS’s instant replay', fix: 'Press Let Reel set it up in Reel’s panel. Reel turns on OBS’s instant replay and makes it long enough for clips.' },
  { id: 'folder', title: 'Choose where clips are saved', fix: 'Pick a folder just for clips in OBS: Settings, Output, Recording Path, for example Videos/OBS. A whole drive or your home folder won’t do.' },
] as const;
export type ObsStepId = (typeof OBS_STEPS)[number]['id'];

/** The state each step clears: its step is done once Reel is past it. */
const BLOCKS: Record<ObsStepId, ObsState> = { reach: 'unreachable', password: 'badPassword', buffer: 'noBuffer', folder: 'badFolder' };

export type StepState = 'done' | 'now' | 'todo' | 'unknown';

export interface ObsView {
  /** null: Reel hasn't reported lately. */
  state: ObsState | null;
  bufferSec: number | null;
  steps: { id: ObsStepId; title: string; state: StepState; fix: string | null }[];
  /** What to do next, or once it's working "OBS is ready: clips keep the last 30 s" (Reel's own words). */
  line: string;
}

export function obsView(report: { status: string; bufferSec: number | null; updatedAt: Date } | null, now = Date.now()): ObsView {
  const fresh = report != null && now - report.updatedAt.getTime() <= OBS_STATUS_TTL_MS && isObsState(report.status);
  const state = fresh ? (report.status as ObsState) : null;
  const at = state == null ? -1 : OBS_STATES.indexOf(state);
  const steps = OBS_STEPS.map((s) => {
    const i = OBS_STATES.indexOf(BLOCKS[s.id]);
    const st: StepState = state == null ? 'unknown' : i < at ? 'done' : i === at ? 'now' : 'todo';
    return { id: s.id, title: s.title, state: st, fix: st === 'now' ? s.fix : null };
  });
  const bufferSec = fresh ? report.bufferSec : null;
  const line =
    state == null
      ? 'Waiting for Anvil Reel. Open RuneLite and sign in to Reel.'
      : state === 'ready'
        ? `OBS is ready${bufferSec ? `: clips keep the last ${bufferSec} s` : ''}`
        : OBS_STEPS.find((s) => BLOCKS[s.id] === state)!.fix;
  return { state, bufferSec, steps, line };
}
