// Discover: one small tip at a time in the plugin panel, about Anvil Reel and the parts of the site a
// person hasn't used yet. Pure: no database (lib/discover reads and writes).
//
// The site decides everything. Whether someone has Anvil Reel comes from what the SITE has seen (a
// Reel sign-in, a recording, a stream), never from the Anvil plugin looking at the plugin manager.
// Tips are plain text plus at most one link to a page on this site; the Reel tip says where to find it
// in words, since the plugin can't open the Plugin Hub (and wouldn't advertise anyone else's plugin).
//
// Quiet by design: one tip, on the home page only, under everything else; hide one, or turn them all
// off. The after-a-moment nudge is off until staff turn it on, and shows at most once a day.

import { voiceOn } from '@/lib/voice/voiceDropped';

/** What the site knows about this person, for picking a tip. */
export interface DiscoverSignals {
  /** Anvil Reel is signed in (a live Reel token), or recorded or streamed in the last month. */
  hasReel: boolean;
  /** Has ever gone live on Anvil. */
  wentLive: boolean;
  /** Clips, recordings or streams kept for them: something on /replays. */
  hasClips: boolean;
  /** Set up live voice (replay_voice_prefs). */
  usedVoice: boolean;
  hasGoals: boolean;
  /** Signed up to any event. */
  joinedEvent: boolean;
  /** Opened a gear guide. */
  readGuides: boolean;
  /** A pet or notable drop in the last NUDGE_WINDOW_MS, as Anvil already reported it. */
  recentMoment: boolean;
}

export interface DiscoverPrefsState {
  off: boolean;
  hidden: string[];
  shift: number;
  lastNudgeAt: Date | null;
}

export const NO_PREFS: DiscoverPrefsState = { off: false, hidden: [], shift: 0, lastNudgeAt: null };

export interface DiscoverTip {
  key: string;
  title: string;
  body: string;
  /** The one how-to line, or ''. */
  how: string;
  /** A page on this site, or null. Code only: staff edit words, not where a tip goes. */
  path: string | null;
  linkLabel: string | null;
  enabled: boolean;
  /** Shown only right after a moment, instead of the day's tip (at most once a day). */
  nudge?: boolean;
}

/** Who a tip is for. Not editable: it's what makes a tip true. */
const WHEN: Record<string, (s: DiscoverSignals) => boolean> = {
  'reel-get': (s) => !s.hasReel,
  'reel-live': (s) => s.hasReel && !s.wentLive,
  'reel-clips': (s) => s.hasClips,
  // Voice is dropped (lib/voice/voiceDropped): never shown while it is off.
  'reel-voice': (s) => voiceOn() && s.hasReel && s.wentLive && !s.usedVoice,
  'reel-nudge': (s) => !s.hasReel && s.recentMoment,
  profile: () => true,
  hiscores: () => true,
  goals: (s) => !s.hasGoals,
  events: (s) => !s.joinedEvent,
  guides: (s) => !s.readGuides,
  live: (s) => !s.wentLive,
};

/**
 * The built-in tips, in the order the rotation walks them. Staff can reword and switch each off
 * (/staff/discover); a new one is added here, with its rule above.
 */
export const DISCOVER_TIPS: readonly DiscoverTip[] = [
  {
    key: 'reel-get',
    title: 'Get Anvil Reel',
    body: 'Save replays of your best moments and go live without OBS.',
    how: 'Search Anvil Reel in the Plugin Hub.',
    path: '/settings/in-game#get-more',
    linkLabel: 'What it does',
    enabled: true,
  },
  {
    key: 'reel-live',
    title: 'Go live from the game',
    body: 'Anvil Reel streams your game to Anvil. No OBS, and light on your connection.',
    how: 'Open the Anvil Reel panel and press Go live.',
    path: '/live',
    linkLabel: 'See who is live',
    enabled: true,
  },
  {
    key: 'reel-clips',
    title: 'Your clips',
    body: 'Your saved moments and recordings, ready to watch and share.',
    how: '',
    path: '/replays',
    linkLabel: 'Open your replays',
    enabled: true,
  },
  {
    key: 'reel-voice',
    title: 'Talk on your stream',
    body: 'Add your voice to your Anvil live stream, straight from the site.',
    how: '',
    path: '/live/voice',
    linkLabel: 'Set up voice',
    enabled: true,
  },
  {
    key: 'reel-nudge',
    title: 'Save moments like this',
    body: 'Anvil Reel keeps a replay of drops like that one, ready to watch and share.',
    how: 'Search Anvil Reel in the Plugin Hub.',
    path: '/settings/in-game#get-more',
    linkLabel: 'What it does',
    enabled: false,
    nudge: true,
  },
  {
    key: 'profile',
    title: 'Your profile',
    body: 'Your levels, kill counts, collection log and best drops on one page you can share.',
    how: '',
    path: '/profile',
    linkLabel: 'Open your profile',
    enabled: true,
  },
  {
    key: 'hiscores',
    title: 'Anvil hiscores',
    body: 'See where you rank against other players and clans, updated every week.',
    how: '',
    path: '/leaderboard',
    linkLabel: 'Open the hiscores',
    enabled: true,
  },
  {
    key: 'goals',
    title: 'Set yourself a goal',
    body: 'Pick a level, a kill count or a log page, and Anvil tracks it as you play.',
    how: 'Or add one from the You tab here.',
    path: '/goals',
    linkLabel: 'Goal boards',
    enabled: true,
  },
  {
    key: 'events',
    title: 'Join an event',
    body: 'Bingos, races and weekly competitions run by clans and streamers.',
    how: '',
    path: '/events',
    linkLabel: 'Find events',
    enabled: true,
  },
  {
    key: 'guides',
    title: 'Gear guides',
    body: 'Setups for bosses and raids, with a bank check before you head out.',
    how: '',
    path: '/guides',
    linkLabel: 'Browse guides',
    enabled: true,
  },
  {
    key: 'live',
    title: 'Watch players live',
    body: 'See who is streaming their game on Anvil right now.',
    how: '',
    path: '/live',
    linkLabel: 'Who is live',
    enabled: true,
  },
];

export const TIP_KEYS = new Set(DISCOVER_TIPS.map((t) => t.key));

export const TITLE_MAX = 60;
export const BODY_MAX = 160;
export const HOW_MAX = 100;

/** A pet or drop this recent can bring the nudge. */
export const NUDGE_WINDOW_MS = 30 * 60_000;
/** At most one nudge in this long. */
export const NUDGE_EVERY_MS = 24 * 60 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

/** Staff's edits laid over the built-in tips (an edit of an unknown key is ignored). */
export function mergeTips(edits: { key: string; title: string; body: string; how: string; enabled: boolean }[]): DiscoverTip[] {
  const byKey = new Map(edits.map((e) => [e.key, e]));
  return DISCOVER_TIPS.map((t) => {
    const e = byKey.get(t.key);
    return e ? { ...t, title: e.title || t.title, body: e.body || t.body, how: e.how, enabled: e.enabled } : { ...t };
  });
}

/** Is the nudge on screen now: a moment just happened, and none was shown in the last day (or this one still is). */
export function nudgeOpen(s: DiscoverSignals, lastNudgeAt: Date | null, now: number): { open: boolean; stamp: boolean } {
  if (!s.recentMoment) return { open: false, stamp: false };
  if (!lastNudgeAt) return { open: true, stamp: true };
  const since = now - lastNudgeAt.getTime();
  // The one it showed is still showing (the panel refreshes often): keep it, don't stamp again.
  if (since >= 0 && since < NUDGE_WINDOW_MS) return { open: true, stamp: false };
  if (since >= NUDGE_EVERY_MS) return { open: true, stamp: true };
  return { open: false, stamp: false };
}

export interface Pick {
  tip: DiscoverTip;
  /** How many tips are in the rotation now (for "Next tip"). */
  of: number;
  /** Stamp lastNudgeAt: this is a fresh nudge. */
  stampNudge: boolean;
}

/**
 * The one tip to show, or null. Off, hidden and switched-off tips never show; a nudge (when on and
 * due) goes first; otherwise the day picks from the tips that are true for this person, moved along
 * by their "Next tip" presses and by who they are (so not everyone sees the same tip on one day).
 */
export function pickTip(tips: readonly DiscoverTip[], s: DiscoverSignals, prefs: DiscoverPrefsState, userId: number, now: number): Pick | null {
  if (prefs.off) return null;
  const hidden = new Set(prefs.hidden);
  const fits = (t: DiscoverTip) => t.enabled && !hidden.has(t.key) && (WHEN[t.key]?.(s) ?? false);
  const nudge = tips.find((t) => t.nudge && fits(t));
  if (nudge) {
    const n = nudgeOpen(s, prefs.lastNudgeAt, now);
    if (n.open) return { tip: nudge, of: 1, stampNudge: n.stamp };
  }
  const pool = tips.filter((t) => !t.nudge && fits(t));
  if (!pool.length) return null;
  const day = Math.floor(now / DAY_MS);
  const i = (((day + userId + prefs.shift) % pool.length) + pool.length) % pool.length;
  return { tip: pool[i], of: pool.length, stampNudge: false };
}

/** A hidden list with `key` added (known keys only, no repeats). */
export function withHidden(hidden: string[], key: string): string[] {
  if (!TIP_KEYS.has(key) || hidden.includes(key)) return hidden;
  return [...hidden, key];
}

/** Staff's form → a clean edit, or why not. */
export function tipEditFrom(body: Record<string, unknown>): { ok: true; edit: { key: string; title: string; body: string; how: string; enabled: boolean } } | { ok: false; error: string } {
  const key = typeof body.key === 'string' ? body.key : '';
  if (!TIP_KEYS.has(key)) return { ok: false, error: 'No tip with that key.' };
  const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  const title = str(body.title);
  const text = str(body.body);
  const how = str(body.how);
  if (!title) return { ok: false, error: 'A tip needs a title.' };
  if (!text) return { ok: false, error: 'A tip needs a line of text.' };
  if (title.length > TITLE_MAX || text.length > BODY_MAX || how.length > HOW_MAX) return { ok: false, error: 'That is longer than the panel can show.' };
  // Text only in the panel: no addresses typed into a tip (the link is fixed in code).
  if (/https?:\/\/|www\./i.test(`${title} ${text} ${how}`)) return { ok: false, error: 'No links in tip text. Each tip already links to its page.' };
  return { ok: true, edit: { key, title, body: text, how, enabled: body.enabled !== false } };
}
