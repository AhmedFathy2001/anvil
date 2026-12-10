import { LIVE_VISIBILITY_LABELS, delayLabel, type LiveVisibility } from '@/lib/liveStreamRules';

import type { Action, Node } from './nodes';
import { button, col, muted, row } from './nodes';
import { chip, section, title } from './sections';

/**
 * The You tab's session recording card, at the top of the tab: Start and Stop recording. Both are the
 * plugin's own `rec` action: the plugin starts or stops at once (its red REC box shows) and then saves
 * Record session on Anvil, and this card reloads with what was asked. A plugin that reports its own
 * recording (`recAt`, when it started) is the truth; else the newest session still taking parts. Pure.
 */

export const REC_SLOT = 'rec';

export interface RecState {
  /** The Clips switch: without it the plugin keeps no tape, so nothing records. */
  clipsOn: boolean;
  /** The newest session still taking parts (lib/replaySessionRules sessionLive), if any. */
  live: { id: number; startedAtMs: number } | null;
  /** Just pressed in this panel: what the plugin was told, ahead of the site seeing it. */
  asked: 'on' | 'off' | null;
  /** The plugin's own recording: when it started (ms), 0 when none; null from a plugin that doesn't say. */
  localAt?: number | null;
  now: number;
  /** Live streaming, for a plugin that can (hasLiveAction): absent, the card shows recording only. */
  stream?: StreamCardState;
}

export interface StreamCardState {
  /** The plugin's own stream: when it went live (ms), 0 when not; null from a plugin that doesn't say. */
  localAt: number | null;
  /** The newest stream of this person still running, for its watch link. */
  live: { key: string; startedAtMs: number } | null;
  /** Just pressed: Go live or End stream. */
  asked: 'on' | 'off' | null;
  /** Also go live when I record. */
  withRec: boolean;
  delay: number;
  visibility: LiveVisibility;
}

const reload = (asked: 'on' | 'off', live = false): Action => ({ a: 'load', v: 'rec', args: live ? { live: asked === 'on' ? '1' : '0' } : { rec: asked === 'on' ? '1' : '0' }, into: REC_SLOT });

/** "12 min", "1 h 5 min": how long a recording has run. */
export function recRunning(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Recording and, for a plugin that streams, the live stream under it. */
export function recCard(s: RecState): Node {
  const rec = recordingCard(s);
  return s.stream && s.clipsOn ? col([rec, streamCard(s.stream, s.now)], { gap: 8 }) : rec;
}

/**
 * The live stream half: Go live, or LIVE with how long, its delay and who may watch, End stream and
 * Watch. Go live and End stream are the plugin's own `rec` action with `live`: it starts or stops at
 * once (its purple LIVE box shows) and this card reloads. Pure.
 */
export function streamCard(st: StreamCardState, now: number): Node {
  const local = st.localAt;
  const on = st.asked === 'on' || (st.asked == null && (local != null ? local > 0 : !!st.live));
  const how = `${delayLabel(st.delay)}, ${LIVE_VISIBILITY_LABELS[st.visibility].toLowerCase()}.`;
  if (!on) {
    return section([
      title('Live stream'),
      muted(`Let others watch your game on Anvil as it happens, no streaming software needed. ${how}${st.withRec ? ' Starts with every recording too.' : ''}`, { wrap: true }),
      row(
        button('Go live', { a: 'rec', on: true, live: true, then: reload('on', true) }, 'Starts streaming now'),
        undefined,
        button('Stream settings', { a: 'site', path: '/settings/posts#posts-clips' }, 'Who may watch, and the delay', 'outline'),
        { gap: 6 },
      ),
    ]);
  }
  const live = st.asked === 'off' ? null : st.live;
  const since = local ? local : (live?.startedAtMs ?? now);
  return section([
    row(title('Live stream'), undefined, chip('Live', 'purple'), { gap: 6 }),
    muted(`Live for ${recRunning(now - since)}. ${how}`, { wrap: true }),
    row(
      button('End stream', { a: 'rec', on: false, live: true, then: reload('off', true) }, 'Ends the stream now'),
      undefined,
      live ? button('Watch', { a: 'site', path: `/live/${live.key}` }, 'Your stream on Anvil, as viewers see it', 'outline') : undefined,
      { gap: 6 },
    ),
  ]);
}

function recordingCard(s: RecState): Node {
  if (!s.clipsOn) {
    return section([
      title('Session recording'),
      muted('Turn on Clips in your Anvil settings to record sessions.', { wrap: true }),
      button('Open Clips settings', { a: 'site', path: '/settings/posts#posts-clips' }, undefined, 'outline'),
    ]);
  }
  const local = s.localAt ?? null;
  const recording = s.asked === 'on' || (s.asked == null && (local != null ? local > 0 : !!s.live));
  if (!recording) {
    return section([
      title('Session recording'),
      muted('Record what you play as one replay to cut clips from on Anvil. A red dot in game shows while it runs.', { wrap: true }),
      row(button('Start recording', { a: 'rec', on: true, then: reload('on') }, 'Starts recording now'), undefined, myReplays(), { gap: 6 }),
    ]);
  }
  const live = s.asked === 'off' ? null : s.live;
  const since = local ? local : (live?.startedAtMs ?? s.now);
  return section([
    row(title('Session recording'), undefined, chip('Recording', 'coral'), { gap: 6 }),
    muted(`Running for ${recRunning(s.now - since)}.${live ? '' : ' The first part reaches Anvil within a minute.'}`, { wrap: true }),
    row(
      button('Stop', { a: 'rec', on: false, then: reload('off') }, 'Stops the recording now'),
      undefined,
      live ? button('Open', { a: 'site', path: `/replay/session/${live.id}` }, 'This session on Anvil', 'outline') : undefined,
      { gap: 6 },
    ),
  ]);
}

/** "My replays": the player's recordings, replay clips and streams on Anvil (app/replays). */
const myReplays = (): Node => button('My replays', { a: 'site', path: '/replays' }, 'Your recordings, replay clips and streams on Anvil', 'outline');

/** The card in its slot, so Start and Stop redraw only it. */
export const recSlot = (s: RecState): Node => ({ t: 'slot', id: REC_SLOT, c: recCard(s) });
