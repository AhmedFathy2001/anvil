import type { Action, Node } from './nodes';
import { button, muted, row } from './nodes';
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
}

const reload = (asked: 'on' | 'off'): Action => ({ a: 'load', v: 'rec', args: { rec: asked === 'on' ? '1' : '0' }, into: REC_SLOT });

/** "12 min", "1 h 5 min": how long a recording has run. */
export function recRunning(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

export function recCard(s: RecState): Node {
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
      button('Start recording', { a: 'rec', on: true, then: reload('on') }, 'Starts recording now'),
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

/** The card in its slot, so Start and Stop redraw only it. */
export const recSlot = (s: RecState): Node => ({ t: 'slot', id: REC_SLOT, c: recCard(s) });
