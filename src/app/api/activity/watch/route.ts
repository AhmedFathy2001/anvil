import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { activityHome, takeScreen } from '@/lib/discordActivity';
import { callState, inInstance, instanceMember, isInstanceId, mayWatchClip, maySwitch, parsePick, saveCallState, watchClips, type WatchPick } from '@/lib/discordActivityCall';
import { isDiscordUserId } from '@/lib/discordActivityCallRules';
import { mayWatch, streamByKey } from '@/lib/liveStream';
import { clansOfPerson } from '@/lib/myClans';
import { rateLimitByKey } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';

async function discordIdOf(userId: number): Promise<string | null> {
  const [u] = await db.select({ discordId: users.discordId }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.discordId ?? null;
}

type Viewer = { userId: number; playerId: number | null } | null;

/** Whether this viewer may watch `pick`: a stream on its own watch rule, a clip or replay on the clip feed's. */
async function mayOpen(pick: WatchPick, viewer: Viewer): Promise<boolean> {
  // Streams and replays are the recording module's (lib/recordingSwitch): off for this viewer, neither opens.
  if (pick.kind !== 'clip' && !(await recordingOn(viewer?.userId ?? null))) return false;
  if (pick.kind === 'live') {
    const s = await streamByKey(pick.ref);
    return !!s && (await mayWatch(s, viewer?.userId ?? null, viewerIsClanInsider));
  }
  const id = Number(pick.ref);
  return Number.isSafeInteger(id) && id > 0 && (await mayWatchClip(id, viewer, pick.kind === 'replay'));
}

/**
 * GET /api/activity/watch?instance=<id>&guild=<id>
 *
 * What the Activity can show this viewer in this call: who is live (lib/discordActivity
 * activityHome), recent clips from this server's clan and their own, what the call is watching (lib/discordActivityCall) and whether this viewer may
 * see it, and, once, the stream a launch button asked for.
 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const guild = sp.get('guild');
  const instance = sp.get('instance');
  const session = await verifyUser().catch(() => null);
  const viewer: Viewer = session ? { userId: session.userId, playerId: session.playerId ?? null } : null;
  const home = await activityHome(guild && /^\d{5,25}$/.test(guild) ? guild : null, viewer, viewerIsClanInsider);
  const mine = viewer ? await clansOfPerson(viewer.playerId, viewer.userId).catch(() => []) : [];
  const recording = await recordingOn(viewer?.userId ?? null);
  const found = await watchClips([...(home.here ? [home.here.id] : []), ...mine.map((c) => c.id)], viewer);
  // Off (lib/recordingSwitch): clips' own videos only, no scene replays.
  const clips = recording ? found : found.filter((c) => c.video).map((c) => ({ ...c, replay: false }));
  let launch: WatchPick | null = null;
  const me = session ? await discordIdOf(session.userId) : null;
  if (me) {
    // A board or weekly launch (older buttons) has nothing of its own to show here: the list it is.
    const screen = await takeScreen(me);
    if (screen?.kind === 'live' && recording) launch = { kind: 'live', ref: screen.key };
  }
  let state = isInstanceId(instance) ? await callState(instance) : null;
  // The first one in the call to open it hosts it (once Discord says they're in the call).
  if (state && !state.host && me && isInstanceId(instance) && (await inInstance(instance, me))) {
    state = { ...state, host: me };
    await saveCallState(instance, state);
  }
  const pick = state?.pick ?? null;
  const allowed = pick ? await mayOpen(pick, viewer) : false;
  return NextResponse.json({
    here: home.here ? { name: home.here.name } : null,
    live: home.live,
    clips,
    // What it is (a stream key can be a private link) only to someone who may watch it.
    call: pick ? (allowed ? { ...pick, allowed } : { kind: pick.kind, ref: '', allowed }) : null,
    host: state?.host ?? null,
    anyone: state?.anyone ?? false,
    me,
    launch,
    signedIn: !!session,
    recording,
  });
}

/**
 * POST /api/activity/watch { instance, action, ... }
 *
 * - pick { kind, ref }: point the call at something. The host may (the first to pick becomes host when
 *   there is none), anyone may once the host allows it, and only at something they may watch
 *   themselves (each follower is still checked on their own when it loads).
 * - host { to }: hand hosting to someone in the call. The host may; so may anyone in the call once
 *   the host has left it (taking over).
 * - anyone { on }: the host lets everyone switch, or takes that back.
 * Only someone Discord says is in this instance.
 */
export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  const session = await verifyUser().catch(() => null);
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const limit = await rateLimitByKey('activity-watch', String(session.userId), { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many changes. Wait a moment.' }, { status: 429 });
  const b = await request.json().catch(() => null);
  const instance = b?.instance;
  if (!isInstanceId(instance)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const me = await discordIdOf(session.userId);
  if (!me || !(await inInstance(instance, me))) return NextResponse.json({ error: 'You’re not in this call.' }, { status: 403 });
  const state = await callState(instance);
  const action = b?.action ?? 'pick';

  if (action === 'pick') {
    const pick = parsePick(b?.kind, b?.ref);
    if (!pick) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    if (!maySwitch(state, me)) return NextResponse.json({ error: 'Only the host switches for the call.' }, { status: 403 });
    if (!(await mayOpen(pick, { userId: session.userId, playerId: session.playerId ?? null }))) return NextResponse.json({ error: 'You can’t watch that one.' }, { status: 403 });
    await saveCallState(instance, { ...state, pick, host: state.host ?? me });
    return NextResponse.json({ ok: true });
  }
  if (action === 'host') {
    const to = b?.to;
    if (!isDiscordUserId(to)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    // Taking over only on Discord's clear word that the host has left: an unanswered lookup is not that.
    const hostGone = !state.host || (state.host !== me && (await instanceMember(instance, state.host)) === 'no');
    if (state.host !== me && !hostGone) return NextResponse.json({ error: 'Only the host can hand over.' }, { status: 403 });
    if (to !== me && !(await inInstance(instance, to))) return NextResponse.json({ error: 'They’re not in this call.' }, { status: 403 });
    await saveCallState(instance, { ...state, host: to });
    return NextResponse.json({ ok: true });
  }
  if (action === 'anyone') {
    if (state.host !== me) return NextResponse.json({ error: 'Only the host can change that.' }, { status: 403 });
    await saveCallState(instance, { ...state, anyone: b?.on === true });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Bad request' }, { status: 400 });
}
