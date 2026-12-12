import { LIVE_VISIBILITY_LABELS, delayLabel, type LiveVisibility } from '@/lib/liveStreamRules';

import type { Action, Node } from './nodes';
import { button, muted, row, text } from './nodes';
import { chip, section } from './sections';

/**
 * The You tab's recording and streaming card, under the profile card and the activity streak. Both are the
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
  /** The newest session paused for no activity (lib/replaySessionRules SESSION_IDLE_STOP_MS): nothing is kept until they play again. */
  paused?: boolean;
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
  live: { key: string; startedAtMs: number; viewers?: number } | null;
  /** Just pressed: Go live or End stream. */
  asked: 'on' | 'off' | null;
  /** Also go live when I record. */
  withRec: boolean;
  /** The plugin can hide the stream from the panel (hasBrbAction). */
  brb?: boolean;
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

const SETTINGS = '/settings/posts#posts-clips';

/**
 * The one slim card for recording and streaming. Idle: one row, Record and Go live, and a small
 * settings button (right-click it for your replays). Running: one line each, a chip with how long
 * (and who is watching a stream), the time opening it on Anvil, and Stop. Clips off: one muted line
 * and the settings button. What each does is in its tooltip, not in paragraphs. Pure.
 */
export function recCard(s: RecState): Node {
  const settings = settingsButton(s.stream);
  if (!s.clipsOn) return section([row(muted('Clips are off: nothing records.', { tip: 'Turn on Clips in your Anvil settings to record sessions and go live' }), undefined, settings, { gap: 6 })]);
  const rec = recordingNow(s);
  const st = s.stream ? streamNow(s.stream, s.now) : null;
  const lines: Node[] = [];
  if (rec.on && s.paused && s.asked !== 'on') {
    lines.push(row(row(chip('Paused', 'gold'), undefined, text('no activity for 25 min', 'muted', { font: 'small' }), { gap: 6 }), undefined, stopRec(), { gap: 6 }));
    lines.push(muted('Nothing is saved while you are away. Recording carries on as soon as you play again.', { font: 'small' }));
  } else if (rec.on) lines.push(runningRow(chip('Recording', 'coral'), recRunning(s.now - rec.since), rec.open, 'This recording on Anvil', stopRec()));
  if (st?.on) {
    const watching = st.viewers != null ? `, ${st.viewers} watching` : '';
    lines.push(runningRow(chip('Live', 'purple'), `${recRunning(s.now - st.since)}${watching}`, st.watch, 'Your stream on Anvil, as viewers see it', s.stream?.brb ? row(hideScreen(), undefined, endLive(), { gap: 6 }) : endLive()));
  }
  const idle = [rec.on ? null : recordButton(), st && !st.on ? goLiveButton(s.stream!) : null].filter((n): n is Node => !!n);
  if (idle.length) lines.push(row(idle.length > 1 ? row(idle[0], undefined, idle[1], { gap: 6 }) : idle[0], undefined, settings, { gap: 6 }));
  return section(lines, { gap: 6 });
}

/** The stream half alone (what it shows inside recCard), for the stream's own tests. */
export function streamCard(st: StreamCardState, now: number): Node {
  return recCard({ clipsOn: true, live: null, asked: 'off', localAt: 0, now, stream: st });
}

function recordingNow(s: RecState): { on: boolean; since: number; open: Action | null } {
  const local = s.localAt ?? null;
  const on = s.asked === 'on' || (s.asked == null && (local != null ? local > 0 : !!s.live));
  const live = s.asked === 'off' ? null : s.live;
  return { on, since: local ? local : (live?.startedAtMs ?? s.now), open: live ? { a: 'site', path: `/replay/session/${live.id}` } : null };
}

function streamNow(st: StreamCardState, now: number): { on: boolean; since: number; viewers: number | null; watch: Action | null } {
  const local = st.localAt;
  const on = st.asked === 'on' || (st.asked == null && (local != null ? local > 0 : !!st.live));
  const live = st.asked === 'off' ? null : st.live;
  return { on, since: local ? local : (live?.startedAtMs ?? now), viewers: live?.viewers ?? null, watch: live ? { a: 'site', path: `/live/${live.key}` } : null };
}

/** A running thing on one line: its chip, how long (opening it on Anvil when it is there yet), Stop. */
function runningRow(chipNode: Node, how: string, open: Action | null, openTip: string, stop: Node): Node {
  const time = text(how, 'muted', { font: 'small', ...(open ? { on: open, tip: openTip } : { tip: 'Reaches Anvil within a minute' }) });
  return row(row(chipNode, undefined, time, { gap: 6 }), undefined, stop, { gap: 6 });
}

const recordButton = (): Node =>
  button('Record', { a: 'rec', on: true, then: reload('on') }, 'Record what you play as one replay to cut clips from on Anvil. A red dot in game shows while it runs.');
const stopRec = (): Node => button('Stop', { a: 'rec', on: false, then: reload('off') }, 'Stops the recording now', 'outline');

function goLiveButton(st: StreamCardState): Node {
  const how = `${delayLabel(st.delay)}, ${LIVE_VISIBILITY_LABELS[st.visibility].toLowerCase()}.`;
  const withRec = st.withRec ? ' Starts with every recording too.' : '';
  return button('Go live', { a: 'rec', on: true, live: true, then: reload('on', true) }, `Let others watch your game on Anvil as it happens, no streaming software needed. ${how}${withRec}`, 'outline');
}
const endLive = (): Node => button('Stop', { a: 'rec', on: false, live: true, then: reload('off', true) }, 'Ends the stream now', 'outline');
const hideScreen = (): Node =>
  button('Hide screen', { a: 'brb' }, 'Hides your game from viewers at once (they see Be right back) until you press it again. Also on the LIVE box and the hotkey in the plugin settings.', 'outline');

/** The small settings button: stream and recording settings; right-click for your replays. */
function settingsButton(stream: StreamCardState | undefined): Node {
  return {
    ...button('…', { a: 'site', path: SETTINGS }, `${stream ? 'Stream and recording' : 'Recording'} settings. Right-click for your replays.`, 'plain'),
    menu: [
      { label: 'My replays', on: { a: 'site', path: '/replays' } },
      { label: stream ? 'Stream settings' : 'Recording settings', on: { a: 'site', path: SETTINGS } },
    ],
  };
}

/** The card in its slot, so Start and Stop redraw only it. */
export const recSlot = (s: RecState): Node => ({ t: 'slot', id: REC_SLOT, c: recCard(s) });
