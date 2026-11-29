import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { clips } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { clipWebhookUrl } from '@/lib/clipStore';
import { getWebhookMessage } from '@/lib/discord';

export const dynamic = 'force-dynamic';

/**
 * GET /api/profile/clips/:id — one of the caller's posted clips, as a redirect to its video.
 *
 * The video lives only in Discord, and Discord's attachment links expire after about a day. So each
 * play re-reads the message through the webhook that posted it, which hands back a fresh link. That
 * link is kept here for a few minutes, so a page of clips doesn't read the same message again on
 * every seek.
 */
const CACHE_MS = 5 * 60_000;
const fresh = new Map<number, { url: string; until: number }>();

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const now = Date.now();
  const clip = await db.query.clips.findFirst({ where: and(eq(clips.id, id), eq(clips.userId, session.userId), eq(clips.status, 'posted')) });
  if (!clip?.messageId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const cached = fresh.get(id);
  let url = cached && cached.until > now ? cached.url : null;
  if (!url) {
    const hook = await clipWebhookUrl(clip);
    const message = hook ? await getWebhookMessage(hook, clip.messageId) : null;
    const attachment = message?.attachments?.find((a) => a.filename === clip.filename) ?? message?.attachments?.[0];
    url = attachment?.url ?? null;
    if (!url) return NextResponse.json({ error: 'That clip is no longer on Discord.' }, { status: 410 });
    if (fresh.size > 500) fresh.clear();
    fresh.set(id, { url, until: now + CACHE_MS });
  }
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}
