/**
 * Running a live stream's chat and the stream itself, the rules (lib/liveMod has the database half):
 * the streamer's chat settings (slow mode, who may chat, blocked words), what a viewer is told when a
 * setting stops a line, who may change what (the streamer, their mods), the moderation log's words,
 * viewers' reports, and platform staff's actions on any stream. Pure: no database, so the routes, the
 * rail and the tests share it.
 *
 * Settings are the streamer's, kept across their streams (like their bans). The streamer and their
 * mods are never held back by them: slow mode, the chat mode and blocked words are for viewers.
 */
import type { HostRole } from '@/lib/liveHostRules';

// ── Slow mode ───────────────────────────────────────────────────────────────────────────────────

/** Seconds a viewer waits between lines. 0: off. */
export const SLOW_MODES = [0, 3, 10, 30] as const;
export type SlowMode = (typeof SLOW_MODES)[number];

export const slowLabel = (s: number): string => (s <= 0 ? 'Off' : `${s} s`);

export function readSlow(v: unknown): SlowMode | null {
  return (SLOW_MODES as readonly unknown[]).includes(v) ? (v as SlowMode) : null;
}

/** How long (ms) a viewer still waits under slow mode, given when they last spoke here. */
export function slowWait(lastMs: number | null | undefined, now: number, slowS: number): number {
  if (!slowS || lastMs == null) return 0;
  return Math.max(0, lastMs + slowS * 1000 - now);
}

/** "Slow mode: wait 7 s." */
export const slowMessage = (waitMs: number): string => `Slow mode: wait ${Math.max(1, Math.ceil(waitMs / 1000))} s.`;

// ── Who may chat ────────────────────────────────────────────────────────────────────────────────

/**
 * everyone: anyone signed in may chat, signed-out viewers read along. signed_in: signed-out viewers
 * don't see the chat at all. clan: only people in the stream's clan may chat. off: only the streamer
 * and their mods.
 */
export const CHAT_MODES = ['everyone', 'signed_in', 'clan', 'off'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

export const CHAT_MODE_LABELS: Record<ChatMode, string> = {
  everyone: 'Everyone',
  signed_in: 'Signed in',
  clan: 'Clan only',
  off: 'Off',
};

export const CHAT_MODE_HINTS: Record<ChatMode, string> = {
  everyone: 'Anyone signed in can chat. Signed-out viewers read along.',
  signed_in: 'Only signed-in viewers see the chat.',
  clan: 'Only people in your clan can chat. Everyone else reads.',
  off: 'Only you and your mods can chat.',
};

export const readChatMode = (v: unknown): ChatMode | null => ((CHAT_MODES as readonly unknown[]).includes(v) ? (v as ChatMode) : null);

export const CLAN_MODE_LOCKED = 'This stream was not started in a clan.';

/** The chat-mode picker for this stream: clan only needs a stream started in a clan (the current mode always shows). */
export function chatModeChoices(mode: ChatMode, hasClan: boolean): { value: ChatMode; label: string; disabled: boolean; why: string | null }[] {
  return CHAT_MODES.map((m) => {
    const why = m === 'clan' && !hasClan && mode !== 'clan' ? CLAN_MODE_LOCKED : null;
    return { value: m, label: CHAT_MODE_LABELS[m], disabled: why != null, why };
  });
}

export interface ChatViewer {
  signedIn: boolean;
  /** The streamer or one of their mods. */
  host: boolean;
  /** In the stream's clan (only asked under clan only). */
  insider: boolean;
}

/** May this viewer read the chat's lines? Only signed_in hides them, and never from the host. */
export const mayReadChat = (mode: ChatMode, v: Pick<ChatViewer, 'signedIn' | 'host'>): boolean => v.host || mode !== 'signed_in' || v.signedIn;

/** Why this viewer can't chat under the mode (null: the mode lets them). Signing in is asked for elsewhere. */
export function modeLock(mode: ChatMode, v: ChatViewer, hasClan: boolean): string | null {
  if (v.host) return null;
  if (mode === 'off') return 'Chat is off. Only the streamer and their mods can talk.';
  if (mode === 'clan' && (!hasClan || !v.insider)) return 'Chat is for the streamer’s clan only.';
  return null;
}

// ── Blocked words ───────────────────────────────────────────────────────────────────────────────

export const BLOCKED_WORDS_MAX = 50;
export const BLOCKED_WORD_MIN = 2;
export const BLOCKED_WORD_MAX = 30;

/**
 * The streamer's list as stored: trimmed, lower case, inner spaces collapsed, 2 to 30 characters,
 * no repeats, at most 50. Plain text only: matched as a substring, never as a pattern.
 */
export function cleanBlockedWords(v: unknown): { ok: true; words: string[] } | { ok: false; error: string } {
  if (!Array.isArray(v)) return { ok: false, error: 'Send a list of words.' };
  const words: string[] = [];
  for (const raw of v) {
    if (typeof raw !== 'string') return { ok: false, error: 'Words are text.' };
    const w = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!w) continue;
    if (w.length < BLOCKED_WORD_MIN || w.length > BLOCKED_WORD_MAX) return { ok: false, error: `Each word is ${BLOCKED_WORD_MIN} to ${BLOCKED_WORD_MAX} characters.` };
    if (!words.includes(w)) words.push(w);
  }
  if (words.length > BLOCKED_WORDS_MAX) return { ok: false, error: `Keep the list to ${BLOCKED_WORDS_MAX} words.` };
  return { ok: true, words };
}

/** Read the stored list back (a bad row is an empty list, never an error in chat). */
export function readBlockedWords(v: unknown): string[] {
  const c = cleanBlockedWords(Array.isArray(v) ? v.slice(0, BLOCKED_WORDS_MAX) : []);
  return c.ok ? c.words : [];
}

/** The first blocked word in a line, case-insensitive, as plain substrings; null when it's clean. */
export function blockedIn(body: string, words: readonly string[]): string | null {
  if (!words.length) return null;
  const b = body.toLowerCase().replace(/\s+/g, ' ');
  for (const w of words) if (w && b.includes(w)) return w;
  return null;
}

export const BLOCKED_MESSAGE = 'Your message has a word the streamer blocked.';

// ── The settings together ───────────────────────────────────────────────────────────────────────

export interface ChatSettings {
  slowS: SlowMode;
  mode: ChatMode;
  words: string[];
}

export const CHAT_SETTINGS_DEFAULT: ChatSettings = { slowS: 0, mode: 'everyone', words: [] };

/** A stored row (or none) as settings, anything odd falling back to the default. */
export function readChatSettings(row: { slowS: number; mode: string; words: unknown } | null | undefined): ChatSettings {
  if (!row) return { ...CHAT_SETTINGS_DEFAULT, words: [] };
  return { slowS: readSlow(row.slowS) ?? 0, mode: readChatMode(row.mode) ?? 'everyone', words: readBlockedWords(row.words) };
}

/**
 * What a viewer's line runs into, in order: the chat mode, slow mode, then a blocked word. The
 * streamer and their mods pass. `lastMs`: when this viewer last spoke on the stream.
 */
export function chatRuleCheck(
  set: ChatSettings,
  v: ChatViewer,
  hasClan: boolean,
  body: string,
  lastMs: number | null,
  now: number,
): { ok: true } | { ok: false; status: number; error: string } {
  if (v.host) return { ok: true };
  const lock = modeLock(set.mode, v, hasClan);
  if (lock) return { ok: false, status: 403, error: lock };
  const wait = slowWait(lastMs, now, set.slowS);
  if (wait > 0) return { ok: false, status: 429, error: slowMessage(wait) };
  if (blockedIn(body, set.words)) return { ok: false, status: 400, error: BLOCKED_MESSAGE };
  return { ok: true };
}

// ── Who may change what ─────────────────────────────────────────────────────────────────────────

export const MOD_ACTIONS = ['slow', 'mode', 'words', 'lift', 'addMod', 'removeMod'] as const;
export type ModAction = (typeof MOD_ACTIONS)[number];

/** The streamer does everything; their mods set slow mode and who may chat and lift bans; words and mods are the streamer's. */
export function mayModAct(role: HostRole | null, action: ModAction): boolean {
  if (role === 'owner') return true;
  if (role === 'mod') return action === 'slow' || action === 'mode' || action === 'lift';
  return false;
}

export const MOD_ACT_REFUSED: Record<'none' | 'owner', string> = {
  none: 'Only the streamer and their mods can do that.',
  owner: 'Only the streamer can do that.',
};

/** Most stream mods a streamer may name here (creator-space staff are counted apart). */
export const STREAM_MODS_MAX = 25;

// ── The moderation log ──────────────────────────────────────────────────────────────────────────

export const MOD_LOG_KINDS = ['delete', 'timeout', 'ban', 'lift', 'slow', 'mode', 'words', 'mod_add', 'mod_remove', 'end', 'poll_start', 'poll_end', 'poll_delete'] as const;
export type ModLogKind = (typeof MOD_LOG_KINDS)[number];

/** One log row in words: "Ana timed out Bob (5m)", "Ana set slow mode to 10 s". */
export function modLogLine(kind: string, actor: string, target: string | null, detail: string | null): string {
  const t = target ?? 'someone';
  switch (kind as ModLogKind) {
    case 'delete':
      return `${actor} removed a line from ${t}`;
    case 'timeout':
      return `${actor} timed out ${t}${detail ? ` for ${detail}` : ''}`;
    case 'ban':
      return `${actor} banned ${t}`;
    case 'lift':
      return `${actor} let ${t} chat again`;
    case 'slow':
      return `${actor} set slow mode to ${detail === '0' || !detail ? 'off' : `${detail} s`}`;
    case 'mode':
      return `${actor} set chat to ${CHAT_MODE_LABELS[readChatMode(detail) ?? 'everyone'].toLowerCase()}`;
    case 'words':
      return `${actor} changed the blocked words${detail ? ` (${detail})` : ''}`;
    case 'mod_add':
      return `${actor} made ${t} a mod`;
    case 'mod_remove':
      return `${actor} removed ${t} as a mod`;
    case 'end':
      return `${actor} ended the stream`;
    case 'poll_start':
      return `${actor} started a poll${detail ? `: ${detail}` : ''}`;
    case 'poll_end':
      return `${actor} ended the poll${detail ? `: ${detail}` : ''}`;
    case 'poll_delete':
      return `${actor} deleted the poll${detail ? `: ${detail}` : ''}`;
    default:
      return `${actor} did something`;
  }
}

export const MOD_LOG_PAGE = 60;

/** How long ago a log row was, short: "now", "4 min", "2 h", "3 d". */
export function agoShort(atMs: number, now: number): string {
  const m = Math.floor(Math.max(0, now - atMs) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

/** "12 min left", "3 h left", "2 d left", "Banned" for a ban (until null). */
export function timeLeftLabel(until: number | null, now: number): string {
  if (until == null) return 'Banned';
  const ms = Math.max(0, until - now);
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `${min} min left`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h left`;
  return `${Math.round(h / 24)} d left`;
}

// ── Viewer reports ──────────────────────────────────────────────────────────────────────────────

export const STREAM_REPORT_REASONS = ['harassment', 'hate', 'sexual', 'spam', 'cheating', 'other'] as const;
export type StreamReportReason = (typeof STREAM_REPORT_REASONS)[number];

export const STREAM_REPORT_LABELS: Record<StreamReportReason, string> = {
  harassment: 'Harassment or bullying',
  hate: 'Hate or slurs',
  sexual: 'Sexual content',
  spam: 'Spam or scams',
  cheating: 'Cheating or real-world trading',
  other: 'Something else',
};

export const REPORT_NOTE_MAX = 300;

export function readReport(body: unknown): { ok: true; reason: StreamReportReason; note: string | null; lineId: number | null } | { ok: false; error: string } {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const reason = (STREAM_REPORT_REASONS as readonly unknown[]).includes(b.reason) ? (b.reason as StreamReportReason) : null;
  if (!reason) return { ok: false, error: 'Pick a reason.' };
  if (b.note != null && typeof b.note !== 'string') return { ok: false, error: 'The note is text.' };
  const note = typeof b.note === 'string' ? b.note.trim().replace(/\s+/g, ' ') : '';
  if (note.length > REPORT_NOTE_MAX) return { ok: false, error: `Keep the note under ${REPORT_NOTE_MAX} characters.` };
  if (reason === 'other' && !note) return { ok: false, error: 'Say what is wrong.' };
  const lineId = b.lineId == null ? null : typeof b.lineId === 'number' && Number.isInteger(b.lineId) && b.lineId > 0 && b.lineId <= 2_147_483_647 ? b.lineId : -1;
  if (lineId === -1) return { ok: false, error: 'That line is gone.' };
  return { ok: true, reason, note: note || null, lineId };
}

// ── Platform staff ──────────────────────────────────────────────────────────────────────────────

export const STAFF_LIVE_ACTIONS = ['end', 'hide', 'unhide', 'suspend', 'unsuspend', 'resolve', 'dismiss'] as const;
export type StaffLiveAction = (typeof STAFF_LIVE_ACTIONS)[number];

/**
 * The two staff levels (lib/clanRoles PlatformRole): support reads the page and dismisses a report
 * that needs nothing; ending, hiding, suspending and resolving a report with an action are staff's.
 */
export function staffLiveMay(role: string | null | undefined, action: StaffLiveAction): boolean {
  if (role === 'staff' || role === 'root') return true;
  return role === 'support' && action === 'dismiss';
}

export const SUSPEND_PERIODS = ['1d', '7d', '30d', 'forever'] as const;
export type SuspendPeriod = (typeof SUSPEND_PERIODS)[number];

export const SUSPEND_LABELS: Record<SuspendPeriod, string> = { '1d': 'A day', '7d': 'A week', '30d': '30 days', forever: 'Until lifted' };

/** When a suspension of this period ends (null: until staff lift it). */
export function suspendUntil(p: SuspendPeriod, now: number): Date | null {
  const days = p === '1d' ? 1 : p === '7d' ? 7 : p === '30d' ? 30 : null;
  return days == null ? null : new Date(now + days * 86_400_000);
}

export const readSuspendPeriod = (v: unknown): SuspendPeriod | null => ((SUSPEND_PERIODS as readonly unknown[]).includes(v) ? (v as SuspendPeriod) : null);

export const STAFF_REASON_MIN = 3;
export const STAFF_REASON_MAX = 300;

/** Staff's reason, required for the actions a streamer feels: trimmed, 3 to 300 characters. */
export function readStaffReason(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const r = v.trim().replace(/\s+/g, ' ');
  return r.length >= STAFF_REASON_MIN && r.length <= STAFF_REASON_MAX ? r : null;
}

/** Is a suspension in force now? */
export const suspended = (s: { until: Date | null } | null | undefined, now: number): boolean => !!s && (s.until == null || s.until.getTime() > now);

/** What Reel and the site tell a suspended streamer. */
export function suspendedMessage(until: Date | null): string {
  return until == null ? 'Live is turned off on your account by Anvil staff.' : `Live is turned off on your account by Anvil staff until ${until.toISOString().slice(0, 16).replace('T', ' ')} UTC.`;
}

/** Shown to the streamer and mods once staff end the stream. */
export const STAFF_ENDED = 'Anvil staff ended this stream.';
