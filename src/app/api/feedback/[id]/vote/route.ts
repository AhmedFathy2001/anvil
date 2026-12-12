import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { feedback, feedbackVotes } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { PLUGIN_REQUEST_KIND } from '@/lib/pluginRequestRules';
import { rateLimitByKey } from '@/lib/rate-limit';

// POST /api/feedback/<id>/vote — "me too" on a feature request or a plugin request (/replays/plugins);
// sending it again takes the vote back.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await verifyUser();
  if (!user) return NextResponse.json({ error: 'Sign in to vote.' }, { status: 401 });
  const rl = await rateLimitByKey('feedback-vote', String(user.userId), { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Slow down.' }, { status: 429 });

  const id = Number((await params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  // clan-scope: global -- a feature request is about Anvil, whichever clan it came from.
  const row = await db.query.feedback.findFirst({ where: eq(feedback.id, id), columns: { kind: true } });
  if (!row || (row.kind !== 'feature' && row.kind !== PLUGIN_REQUEST_KIND)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const removed = await db
    .delete(feedbackVotes)
    .where(and(eq(feedbackVotes.feedbackId, id), eq(feedbackVotes.userId, user.userId)))
    .returning({ id: feedbackVotes.id });
  if (removed.length === 0) {
    await db.insert(feedbackVotes).values({ feedbackId: id, userId: user.userId }).onConflictDoNothing();
  }
  return NextResponse.json({ ok: true, voted: removed.length === 0 });
}
