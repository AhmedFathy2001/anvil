// The "Recording and live (beta)" switch (lib/recordingSwitchRules): whether the recording module is
// open to this person, read once per RECORDING_CACHE_MS rather than per request, and the gates every page,
// route and job of the module calls.
//
//   Pages        await requireRecording()              notFound() when off for the viewer
//   Site APIs    const off = await recordingApiGate(); if (off) return off;    403 { error: 'recording_off' }
//   Plugin APIs  if (!(await recordingOn(userId))) …   each answers so the plugin backs off quietly
//   Jobs         if (!(await recordingSwitchOn())) …   the switch alone: no viewer, no bypass
//
// recordingOn(viewer) is true when the switch is on, or the viewer is platform staff or on the switch's
// allow-list. Leave `viewer` out inside a request to use the signed-in person.

import { eq, sql } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { NextResponse } from 'next/server';

import { db } from '@/db';
import { verifyUser } from '@/lib/auth';
import { clanAuditLog, users } from '@/db/schema';
import { log } from '@/lib/logger';
import { getPlatformSetting, setPlatformSetting } from '@/lib/platformSettings';
import {
  RECORDING_ALLOW_KEY,
  RECORDING_AUDIT_EVENT,
  RECORDING_CACHE_MS,
  RECORDING_OFF,
  RECORDING_SETTING_KEY,
  formatRecordingAllow,
  parseRecordingAllow,
  readRecordingSetting,
  recordingDefault,
} from '@/lib/recordingSwitchRules';

export { RECORDING_OFF, RECORDING_SWITCH_LABEL, isRecordingTip, isRecordingPath, isRecordingGuide, isRecordingSitePath } from '@/lib/recordingSwitchRules';

export interface RecordingSwitchState {
  /** The switch as it stands: the stored value, else the environment's default. */
  on: boolean;
  /** What staff stored, or null when never set (the default applies). */
  stored: boolean | null;
  /** This environment's default (ON on beta, OFF on production). */
  byDefault: boolean;
  /** Who keeps the module while it is off, besides platform staff. */
  allow: number[];
}

let cache: { state: RecordingSwitchState; at: number } | null = null;

/** The switch, cached for RECORDING_CACHE_MS. `fresh` reads the database (staff pages, right after a change). */
export async function recordingSwitch(fresh = false): Promise<RecordingSwitchState> {
  const now = Date.now();
  if (!fresh && cache && now - cache.at < RECORDING_CACHE_MS) return cache.state;
  const [raw, allowRaw] = await Promise.all([getPlatformSetting(RECORDING_SETTING_KEY), getPlatformSetting(RECORDING_ALLOW_KEY)]);
  const stored = raw === 'true' ? true : raw === 'false' ? false : null;
  const state: RecordingSwitchState = { on: readRecordingSetting(raw), stored, byDefault: recordingDefault(), allow: parseRecordingAllow(allowRaw) };
  cache = { state, at: now };
  return state;
}

/** The switch alone, for work no person asked for (cron, render workers, retention). */
export async function recordingSwitchOn(): Promise<boolean> {
  return (await recordingSwitch()).on;
}

const staffCache = new Map<number, { staff: boolean; at: number }>();
const STAFF_TTL_MS = 5 * 60_000;

/** Holds any platform role (support and up), live from the row, cached a few minutes per person. */
async function platformStaff(userId: number): Promise<boolean> {
  const hit = staffCache.get(userId);
  if (hit && Date.now() - hit.at < STAFF_TTL_MS) return hit.staff;
  // clan-scope: global -- a platform role is not a clan's.
  const row = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { platformRole: true } });
  const staff = !!row?.platformRole && row.platformRole !== 'none';
  if (staffCache.size > 10_000) staffCache.clear();
  staffCache.set(userId, { staff, at: Date.now() });
  return staff;
}

export type RecordingViewer = number | { userId: number } | null | undefined;

async function viewerId(viewer: RecordingViewer, useSession: boolean): Promise<number | null> {
  if (typeof viewer === 'number') return viewer > 0 ? viewer : null;
  if (viewer && typeof viewer === 'object') return viewer.userId > 0 ? viewer.userId : null;
  if (viewer === null || !useSession) return null;
  try {
    const u = await verifyUser();
    return u?.userId && u.userId > 0 ? u.userId : null;
  } catch {
    // Outside a request (a job): nobody.
    return null;
  }
}

/**
 * Is the recording module open to this person? The switch on, or they are platform staff, or on the
 * allow-list. `viewer` left out: the signed-in person of this request; `null`: nobody (the switch alone).
 */
export async function recordingOn(viewer?: RecordingViewer): Promise<boolean> {
  const state = await recordingSwitch();
  if (state.on) return true;
  const id = await viewerId(viewer, viewer === undefined);
  if (id == null) return false;
  if (state.allow.includes(id)) return true;
  return platformStaff(id).catch(() => false);
}

/** Page guard: notFound() while the module is off for the viewer. */
export async function requireRecording(viewer?: RecordingViewer): Promise<void> {
  if (!(await recordingOn(viewer))) notFound();
}

/** The answer a site API gives while the module is off for the caller. */
export function recordingOffResponse(): NextResponse {
  return NextResponse.json({ error: RECORDING_OFF }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Route guard for the site's own APIs: null when open, else the 403 { error: 'recording_off' } to return.
 *
 *   const off = await recordingApiGate();
 *   if (off) return off;
 */
export async function recordingApiGate(viewer?: RecordingViewer): Promise<NextResponse | null> {
  return (await recordingOn(viewer)) ? null : recordingOffResponse();
}

/**
 * Turn the switch on or off, and set who keeps it while off. Audit-logged as a platform action
 * (/staff/audit); the push server hears it and, turned off, closes every live voice room at once
 * (staff reconnect with fresh tickets).
 */
export async function setRecordingSwitch(opts: { on?: boolean; allow?: readonly number[]; actorUserId: number; actorRole: string }): Promise<RecordingSwitchState> {
  const before = await recordingSwitch(true);
  if (typeof opts.on === 'boolean') await setPlatformSetting(RECORDING_SETTING_KEY, opts.on ? 'true' : 'false');
  if (opts.allow) await setPlatformSetting(RECORDING_ALLOW_KEY, formatRecordingAllow(opts.allow));
  cache = null;
  const after = await recordingSwitch(true);
  await db
    .insert(clanAuditLog)
    .values({
      clanId: null,
      eventType: RECORDING_AUDIT_EVENT,
      actorUserId: opts.actorUserId,
      oldValue: JSON.stringify({ on: before.on, stored: before.stored, allow: before.allow }),
      newValue: JSON.stringify({ on: after.on, stored: after.stored, allow: after.allow }),
      notes: `platform ${opts.actorRole}`,
    })
    .catch((err: unknown) => log.warn('recording-switch.audit-failed', { message: (err as Error).message }));
  if (before.on !== after.on) {
    await db
      .execute(sql`select pg_notify('anvil_push', ${JSON.stringify({ k: 'recording', on: after.on })})`)
      .catch((err: unknown) => log.warn('recording-switch.notify-failed', { message: (err as Error).message }));
  }
  return after;
}

/** Tests: forget the cached switch and staff roles. */
export function forgetRecordingCache(): void {
  cache = null;
  staffCache.clear();
}
