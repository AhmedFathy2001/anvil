// The "Recording and live (beta)" switch: the rules, with no database (lib/recordingSwitch reads and
// writes it). One platform switch turns the whole recording module off: replays and recordings, the
// studio, replay clips, live streams and their voice, Anvil Reel's own routes and the OBS setup page.
//
// OFF ON PRODUCTION, ON ON BETA, until staff set it. Production ships the module dark and root turns it
// on from /staff/recording; beta (the owner's preview) and local development have it on. Platform staff,
// and the people on the switch's allow-list, keep everything while it is off, to test it on production.

/** The platform_settings key: 'true' or 'false' once staff set it; absent, the environment's default. */
export const RECORDING_SETTING_KEY = 'recording_enabled';
/** People (users.id) who keep the module while it is off, besides platform staff: comma-separated. */
export const RECORDING_ALLOW_KEY = 'recording_allow_users';

/** The switch's name wherever staff see it. */
export const RECORDING_SWITCH_LABEL = 'Recording and live (beta)';

/** The JSON error a site API answers with (status 403) while the module is off for the caller. */
export const RECORDING_OFF = 'recording_off';

/** The audit log's event type for a change to the switch (lib/platformView lists platform_*). */
export const RECORDING_AUDIT_EVENT = 'platform_recording_switch';

/** How long a read of the switch is reused before the database is asked again. */
export const RECORDING_CACHE_MS = 30_000;

export interface RecordingEnv {
  NODE_ENV?: string;
  ANVIL_APEX_DOMAIN?: string;
  ANVIL_RELEASES_PUBLISH?: string;
  /** 'on' or 'off': overrides the environment's default (a self-hosted copy, a test). */
  ANVIL_RECORDING_DEFAULT?: string;
}

/**
 * The switch when staff haven't set it: ON on beta (lib/platformSettings isPreview's rule) and outside a
 * production build (local development, tests), OFF on production.
 */
export function recordingDefault(env: RecordingEnv = process.env): boolean {
  const forced = (env.ANVIL_RECORDING_DEFAULT || '').trim().toLowerCase();
  if (forced === 'on') return true;
  if (forced === 'off') return false;
  const apex = (env.ANVIL_APEX_DOMAIN || '').toLowerCase();
  if (apex.startsWith('beta.') || env.ANVIL_RELEASES_PUBLISH === 'off') return true;
  return env.NODE_ENV !== 'production';
}

/** The stored value ('true' / 'false'), else the environment's default. */
export function readRecordingSetting(raw: string | null | undefined, env: RecordingEnv = process.env): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  return recordingDefault(env);
}

/** The allow-list as stored: user ids, comma or space separated. Anything else is dropped. */
export function parseRecordingAllow(raw: string | null | undefined): number[] {
  const out = new Set<number>();
  for (const part of (raw ?? '').split(/[\s,]+/)) {
    if (!/^\d{1,10}$/.test(part)) continue;
    const n = Number(part);
    if (Number.isSafeInteger(n) && n > 0) out.add(n);
  }
  return [...out].slice(0, 200);
}

export function formatRecordingAllow(ids: readonly number[]): string | null {
  const list = parseRecordingAllow(ids.join(','));
  return list.length ? list.join(',') : null;
}

/**
 * Discover tips (lib/discoverRules, PR #1064) about Anvil Reel, going live and voice: left out while the
 * module is off for the person. Matched by key so a reworded tip stays out.
 */
export const RECORDING_TIP_KEYS: readonly string[] = ['reel-get', 'reel-live', 'reel-clips', 'reel-voice', 'reel-nudge', 'live'];

export function isRecordingTip(key: string): boolean {
  return RECORDING_TIP_KEYS.includes(key) || key.startsWith('reel-');
}

/**
 * Pages of the module (the app's own paths, before any /c/<slug> prefix). Navigation leaves these out
 * while the module is off; the pages themselves refuse with requireRecording().
 */
export const RECORDING_PATH_PREFIXES: readonly string[] = ['/live', '/replays', '/replay', '/reel', '/clip'];

export function isRecordingPath(path: string): boolean {
  const p = path.split(/[?#]/)[0];
  return RECORDING_PATH_PREFIXES.some((pre) => p === pre || p.startsWith(`${pre}/`));
}

/**
 * Setup guides (/guide/<page>) about the module: the clips guide is Anvil Reel's. Left out of the guide
 * index, its search and the sitemap while the module is off; the page itself 404s.
 */
export const RECORDING_GUIDE_PAGES: readonly string[] = ['clips'];

export function isRecordingGuide(page: string): boolean {
  return RECORDING_GUIDE_PAGES.includes(page);
}

/** Whether a site path (a guide in any language included) belongs to the module: for the sitemap. */
export function isRecordingSitePath(path: string): boolean {
  const p = path.split(/[?#]/)[0];
  if (isRecordingPath(p)) return true;
  const m = /^\/guide(?:\/[a-z]{2}(?:-[a-z]+)?)?\/([a-z-]+)$/.exec(p);
  return !!m && isRecordingGuide(m[1]);
}
