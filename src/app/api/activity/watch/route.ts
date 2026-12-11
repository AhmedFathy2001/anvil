import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { activityHome, takeScreen } from '@/lib/discordActivity';
import { callPick, inInstance, isInstanceId, mayWatchClip, parsePick, setCallPick, watchClips, type WatchPick } from '@/lib/discordActivityCall';
import { mayWatch, streamByKey } from '@/lib/liveStream';
import { clansOfPerson } from '@/lib/myClans';
import { rateLimitByKey } from '@/lib/rate-limit';

async function discordIdOf(userId: number): Promise<string | null> {
  const [u] = await db.select({ discordId: users.discordId }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.discordId ?? null;
}

type Viewer = { userId: number; playerId: number | null } | null;

/** Whether this viewer may watch `pick`: a stream on its own watch rule, a clip or replay on the clip feed's. */
async function mayOpen(pick: WatchPick, viewer: Viewer): Promise<boolean> {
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
  const clips = await watchClips([...(home.here ? [home.here.id] : []), ...mine.map((c) => c.id)], viewer);
  let launch: WatchPick | null = null;
  if (session) {
    const discordId = await discordIdOf(session.userId);
    const screen = discordId ? await takeScreen(discordId) : null;
    // A board or weekly launch (older buttons) has nothing of its own to show here: the list it is.
    if (screen?.kind === 'live') launch = { kind: 'live', ref: screen.key };
  }
  const pick = isInstanceId(instance) ? await callPick(instance) : null;
  const allowed = pick ? await mayOpen(pick, viewer) : false;
  return NextResponse.json({
    here: home.here ? { name: home.here.name } : null,
    live: home.live,
    clips,
    // What it is (a stream key can be a private link) only to someone who may watch it.
    call: pick ? (allowed ? { ...pick, allowed } : { kind: pick.kind, ref: '', allowed }) : null,
    launch,
    signedIn: !!session,
  });
}

/**
 * POST /api/activity/watch { instance, kind, ref }
 *
 * Point the whole call at something. Only someone Discord says is in this instance, and only at
 * something they may watch themselves (each follower is still checked on their own when it loads).
 */
export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  const session = await verifyUser().catch(() => null);
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const limit = await rateLimitByKey('activity-watch', String(session.userId), { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many switches. Wait a moment.' }, { status: 429 });
  const b = await request.json().catch(() => null);
  const pick = parsePick(b?.kind, b?.ref);
  if (!pick || !isInstanceId(b?.instance)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  if (!(await mayOpen(pick, { userId: session.userId, playerId: session.playerId ?? null }))) return NextResponse.json({ error: 'You can’t watch that one.' }, { status: 403 });
  const discordId = await discordIdOf(session.userId);
  if (!discordId || !(await inInstance(b.instance, discordId))) return NextResponse.json({ error: 'You’re not in this call.' }, { status: 403 });
  await setCallPick(b.instance, pick);
  return NextResponse.json({ ok: true });
}
