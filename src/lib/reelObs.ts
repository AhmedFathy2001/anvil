// Anvil Reel's OBS setup, as steps (the /reel/obs page and Reel's own panel walk the same five).
// Pure: no database. Reel reports where OBS stands (POST /api/reel/status); the page ticks the steps
// up to there.

/** What Reel last found. In order: each one means every step before it is done. */
export const OBS_STATES = ['notRunning', 'noWebsocket', 'badPassword', 'noBuffer', 'badFolder', 'ready'] as const;
export type ObsState = (typeof OBS_STATES)[number];
export const isObsState = (v: unknown): v is ObsState => typeof v === 'string' && (OBS_STATES as readonly string[]).includes(v);

/** A report older than this: Reel isn't running (RuneLite closed), so nothing is known. */
export const OBS_STATUS_TTL_MS = 2 * 60_000;

export const OBS_STEPS = [
  { id: 'open', title: 'Open OBS', fix: 'OBS isn’t open. Start OBS Studio on this computer.' },
  { id: 'websocket', title: 'Turn on the WebSocket server', fix: 'WebSocket server is off. In OBS: Tools, WebSocket Server Settings, tick Enable WebSocket server. Keep the port at 4455.' },
  { id: 'password', title: 'Give Reel the password', fix: 'Wrong password. In OBS’s WebSocket Server Settings press Show Connect Info, copy the password and paste it into Reel’s panel.' },
  { id: 'buffer', title: 'Turn on the replay buffer', fix: 'Replay buffer is off. Press Let Reel set it up in Reel’s panel, or in OBS: Settings, Output, Replay Buffer, then Start Replay Buffer.' },
  { id: 'folder', title: 'Save clips to a folder of their own', fix: 'OBS is recording to a folder Reel can’t use, such as a whole drive or your home folder. In OBS: Settings, Output, Recording Path, pick a folder like Videos/OBS.' },
] as const;
export type ObsStepId = (typeof OBS_STEPS)[number]['id'];

/** The state each step clears: its step is done once Reel is past it. */
const BLOCKS: Record<ObsStepId, ObsState> = { open: 'notRunning', websocket: 'noWebsocket', password: 'badPassword', buffer: 'noBuffer', folder: 'badFolder' };

export type StepState = 'done' | 'now' | 'todo' | 'unknown';

export interface ObsView {
  /** null: Reel hasn't reported lately. */
  state: ObsState | null;
  bufferSec: number | null;
  steps: { id: ObsStepId; title: string; state: StepState; fix: string | null }[];
  /** The one line once it's working, e.g. "OBS ready, buffer 30 s". */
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
        ? `OBS ready${bufferSec ? `, buffer ${bufferSec} s` : ''}`
        : OBS_STEPS.find((s) => BLOCKS[s.id] === state)!.fix;
  return { state, bufferSec, steps, line };
}
