/**
 * The plugin request queue (/replays/plugins), the pure half: people ask for a RuneLite plugin to show
 * in replays and live streams, others vote, staff mark where each stands. Requests are rows of the
 * feedback table (kind 'plugin', lib/pluginRequests) and their votes feedback_votes, so the staff
 * inbox (/staff/feedback) sees them too. The status column keeps the feedback words: open is
 * "Requested", resolved is "Shipped", closed is hidden from the list (a duplicate, or not possible).
 * No database here: tested in tests/plugin-requests.
 */

import { hasPlatformRole, type PlatformRole } from '@/lib/clanRoles';

export const PLUGIN_REQUEST_KIND = 'plugin';

/**
 * Who may mark where a request stands: platform staff who can write (lib/platformAccess CAN_WRITE),
 * never read-only support.
 */
export const PLUGIN_REQUEST_STATUS_ROLE: PlatformRole = 'staff';
export const canSetPluginRequestStatus = (role: string | null | undefined): boolean => hasPlatformRole(role, PLUGIN_REQUEST_STATUS_ROLE);

/** Where a request stands, as the feedback row's status stores it. */
export const PLUGIN_REQUEST_STATUSES = ['open', 'planned', 'in_progress', 'resolved', 'closed'] as const;
export type PluginRequestStatus = (typeof PLUGIN_REQUEST_STATUSES)[number];

export const PLUGIN_REQUEST_STATUS_LABELS: Record<PluginRequestStatus, string> = {
  open: 'Requested',
  planned: 'Planned',
  in_progress: 'In progress',
  resolved: 'Shipped',
  closed: 'Closed',
};

export const isPluginRequestStatus = (v: unknown): v is PluginRequestStatus => typeof v === 'string' && (PLUGIN_REQUEST_STATUSES as readonly string[]).includes(v);

/** A stored status read back (a staff edit elsewhere may write another word): unknown reads as Requested. */
export const pluginRequestStatus = (v: unknown): PluginRequestStatus => (isPluginRequestStatus(v) ? v : 'open');

export const PLUGIN_NAME_MAX = 60;
export const PLUGIN_WANT_MAX = 500;
/** New requests one person may send a day (votes are separate and unlimited, one per request). */
export const PLUGIN_REQUESTS_PER_DAY = 5;

/**
 * Text as plain words: tags and control characters gone, runs of spaces one, trimmed and capped. React
 * escapes what it draws anyway; this keeps stored rows clean for every other reader (the staff inbox,
 * exports).
 */
export function plainText(raw: unknown, max: number, multiline = false): string {
  if (typeof raw !== 'string') return '';
  let s = raw.replace(/<[^>]*>/g, '').replace(/[<>]/g, '');
  s = s.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ');
  s = multiline ? s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  return s.trim().slice(0, max).trim();
}

/** A name compared loosely: "NPC Indicators" and "npc-indicators" are one plugin. */
export const pluginKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '');

export interface PluginRequestInput {
  name: string;
  want: string;
  /** A screenshot (one /api/feedback/upload stored), or null. */
  shot: string | null;
}

/** A request as sent, checked: a plugin name, what they want shown, an optional screenshot of ours. */
export function cleanPluginRequest(raw: unknown, isOurMedia: (url: string) => boolean): { ok: true; value: PluginRequestInput } | { ok: false; error: string } {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const name = plainText(o.name, PLUGIN_NAME_MAX);
  const want = plainText(o.want, PLUGIN_WANT_MAX, true);
  if (name.length < 2) return { ok: false, error: 'Name the plugin.' };
  if (want.length < 5) return { ok: false, error: 'Say what you want to see from it in replays.' };
  let shot: string | null = null;
  if (typeof o.shot === 'string' && o.shot.trim()) {
    if (!isOurMedia(o.shot.trim())) return { ok: false, error: 'That screenshot didn’t upload. Try adding it again.' };
    shot = o.shot.trim();
  }
  return { ok: true, value: { name, want, shot } };
}

export interface PluginRequestRow {
  id: number;
  name: string;
  want: string;
  shot: string | null;
  status: PluginRequestStatus;
  votes: number;
  /** The viewer voted for it. */
  voted: boolean;
  /** When it was asked (for ties). */
  createdAt: string;
}

/** The list as shown: closed ones left out, most votes first, then the oldest ask first. */
export function sortPluginRequests<T extends Pick<PluginRequestRow, 'status' | 'votes' | 'createdAt' | 'id'>>(rows: readonly T[]): T[] {
  return rows
    .filter((r) => r.status !== 'closed')
    .slice()
    .sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
}
