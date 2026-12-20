import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clips } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { clipForAction, deleteClip, isClipStaff, setClipClanHidden, setClipHidden, setClipPinned, setClipTitle } from '@/lib/clipFeed';
import { CLIP_PIN_MAX, cleanClipTitle, clanStaffMayAct } from '@/lib/clipFeedRules';
import { rateLimit } from '@/lib/rate-limit';
import { clipPinFits } from '@/lib/clipStorage';

export const dynamic = 'force-dynamic';

const PER_USER = { limit: 30, windowMs: 60_000 };
const ACTIONS = ['hide', 'show', 'clan-hide', 'clan-show', 'pin', 'unpin', 'rename'] as const;
type Action = (typeof ACTIONS)[number];

const noStore = { 'Cache-Control': 'private, no-store' };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

/**
 * POST /api/clips/:id/manage {action} — hide or show a clip (drizzle/0311).
 *   hide / show: its owner, off their profile and the clan feed (they still see it, marked).
 *   clan-hide / clan-show: the clan's moderators and up, off the clan's feed and public profiles. Never for a kept clip.
 *   pin / unpin: its owner, to the top of their profile's clips (drizzle/0332), CLIP_PIN_MAX at most.
 *   rename {title}: its owner; an empty title gives the caption back its headline.
 * DELETE /api/clips/:id/manage — its owner deletes it: the Discord message, then the clip.
 * Someone who may not act gets the same 404 as a clip that isn't there.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `clip-manage:${session.userId}`, PER_USER)).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  const body = (await request.json().catch(() => null)) as { action?: unknown; title?: unknown } | null;
  const action = ACTIONS.find((a) => a === body?.action) as Action | undefined;
  if (!action) return NextResponse.json({ error: 'Unknown action' }, { status: 400, headers: noStore });

  const clip = await clipForAction(id);
  if (!clip) return notFound();
  if (action === 'rename') {
    if (clip.userId !== session.userId) return notFound();
    const title = cleanClipTitle(body?.title);
    await setClipTitle(clip.id, title);
    return NextResponse.json({ ok: true, title }, { headers: noStore });
  }
  if (action === 'pin' || action === 'unpin') {
    if (clip.userId !== session.userId) return notFound();
    if (action === 'pin' && !clip.pinnedAt) {
      // Pins never expire, so they must fit the owner's clip storage (lib/clipStorage).
      const fits = await clipPinFits(clip);
      if (!fits.ok) return NextResponse.json({ error: fits.error }, { status: 409, headers: noStore });
    }
    if ((await setClipPinned(clip, action === 'pin')) === 'full') {
      return NextResponse.json({ error: `You can pin ${CLIP_PIN_MAX} clips. Unpin one first.` }, { status: 409, headers: noStore });
    }
  } else if (action === 'hide' || action === 'show') {
    if (clip.userId !== session.userId) return notFound();
    await setClipHidden(clip.id, action === 'hide');
  } else {
    // A kept clip (or any with no clan) is its player's own: clan staff have no say over it.
    if (!clanStaffMayAct(clip) || !(await isClipStaff(clip.clanId!, session.userId))) return notFound();
    // Hiding also deletes the archive copy (lib/clipFeed). Hidden either way; a failed archive delete
    // only asks to press again (the copy can't play while hidden).
    if ((await setClipClanHidden(clip.id, action === 'clan-hide', session.userId)) === 'error') {
      return NextResponse.json({ error: 'Hidden, but Discord didn’t delete the archive copy. Press hide again in a minute.' }, { status: 502, headers: noStore });
    }
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `clip-manage:${session.userId}`, PER_USER)).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  // A posted clip, or one of their own that never posted (a replay-only clip, a cut from a session):
  // its stored videos (the replay video too, lib/clipRenders) go with it either way.
  const clip = (await clipForAction(id)) ?? (await db.query.clips.findFirst({ where: and(eq(clips.id, id), eq(clips.userId, session.userId), isNull(clips.removedAt)) })) ?? null;
  if (!clip || clip.userId !== session.userId) return notFound();
  const result = await deleteClip(clip);
  if (result === 'error') {
    return NextResponse.json({ error: 'Discord didn’t delete it, try again in a minute.' }, { status: 502, headers: noStore });
  }
  return NextResponse.json({ ok: true, result }, { headers: noStore });
}
