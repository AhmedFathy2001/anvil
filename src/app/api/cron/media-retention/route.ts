import { NextResponse } from 'next/server';
import { timingSafeStrEqual } from '@/lib/auth';
import { eventsDueForPurge, purgeEventMedia } from '@/lib/eventMediaRetention';
import { eventsNeedingNotice, sendPurgeNotice } from '@/lib/eventMediaNotice';
import { huntsDueForPurge, huntsNeedingNotice, purgeHuntMedia, sendHuntPurgeNotice } from '@/lib/huntMediaRetention';
import { log } from '@/lib/logger';
import { purgeStreams } from '@/lib/liveStream';
import { sweepAssets } from '@/lib/replayAssets';
import { purgeOldSessions } from '@/lib/replaySession';
import { purgeVoice } from '@/lib/voice/voiceStore';
import { pruneReplayProblems } from '@/lib/replayProblems';
import { recordingSwitchOn } from '@/lib/recordingSwitch';

// Daily: remind clans ahead of deletion (lib/eventMediaNotice), then delete the proof images of
// events (and item hunts' drop screenshots, lib/huntMediaRetention) past their date (lib/eventMediaRetention) — 90 days after the end, and never sooner than a
// week after the first reminder. Recorded replay sessions go 90 days after they started (lib/replaySession; clips cut from them stay). Live streams stopped and played out lose their batches (lib/liveStream), the rows going after 30 days. `?dryRun=1` lists the reminders and deletions it WOULD make.

const CRON_SECRET = process.env.CRON_SECRET;

export const maxDuration = 300;

export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production' && !CRON_SECRET) {
    return NextResponse.json({ error: 'Server misconfigured: CRON_SECRET is required in production' }, { status: 500 });
  }
  const authHeader = request.headers.get('authorization');
  const hasValidSecret = !!CRON_SECRET && timingSafeStrEqual(authHeader ?? '', `Bearer ${CRON_SECRET}`);
  // Local dev only. In production a missing secret is a 500 above, never an open door.
  const devBypass = process.env.NODE_ENV !== 'production' && !CRON_SECRET && request.headers.get('x-vercel-cron') === '1';
  if (!hasValidSecret && !devBypass) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';
  const now = new Date();
  const notices = [];
  for (const e of await eventsNeedingNotice(now)) {
    notices.push(await sendPurgeNotice(e, now, { dryRun }));
  }
  const due = await eventsDueForPurge(now);
  const results = [];
  for (const e of due) {
    const r = await purgeEventMedia(e.id, { dryRun });
    if (r) results.push({ ...r, purgeAt: e.purgeAt.toISOString() });
  }
  // Item hunts and Boss Rushes: their drop screenshots, on the same rules (lib/huntMediaRetention).
  const huntNotices = [];
  for (const h of await huntsNeedingNotice(now)) huntNotices.push(await sendHuntPurgeNotice(h, now, { dryRun }));
  const hunts = [];
  for (const h of await huntsDueForPurge(now)) {
    const r = await purgeHuntMedia(h.id, { dryRun });
    if (r) hunts.push({ ...r, purgeAt: h.purgeAt.toISOString() });
  }
  // The recording module's own retention runs only while its switch is on (lib/recordingSwitch): off, it
  // starts no new work, and what staff record meanwhile waits for the switch.
  const recording = await recordingSwitchOn();
  const sessions = recording ? await purgeOldSessions(now, { dryRun }) : { sessions: 0, skipped: 'recording_off' as const };
  const streams = recording ? await purgeStreams(now, { dryRun }) : { batches: 0, skipped: 'recording_off' as const };
  // Voice tracks left without a session or clip (deleted, or the session's 90 days ran out), with their objects.
  const voice = !recording ? null : await purgeVoice(now, { dryRun }).catch((e: unknown) => {
    log.warn('media-retention.voice-failed', {}, e);
    return null;
  });
  // Shared info box images and plugin settings no tape has named for a session's 90 days and a week (lib/replayAssets).
  const tapeAssets = !recording ? null : await sweepAssets(now, { dryRun }).catch((e: unknown) => {
    log.warn('media-retention.tape-assets-failed', {}, e);
    return null;
  });
  // Replay rendering problems and viewers' reports of them (with screenshots): 30 days (lib/replayProblems).
  const replayProblems = !recording ? null : await pruneReplayProblems(now, { dryRun }).catch((e: unknown) => {
    log.warn('media-retention.replay-problems-failed', {}, e);
    return null;
  });
  const files = results.reduce((t, r) => t + r.files, 0) + hunts.reduce((t, r) => t + r.files, 0);
  log.info('media-retention.tick', { dryRun, notices: notices.length + huntNotices.length, events: results.length, hunts: hunts.length, files, sessions: sessions.sessions, streamBatches: streams.batches });
  return NextResponse.json({ success: true, dryRun, notices, huntNotices, events: results.length, hunts, files, results, sessions, streams, voice, tapeAssets, replayProblems });
}
