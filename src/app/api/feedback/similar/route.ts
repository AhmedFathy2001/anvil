import { NextResponse } from 'next/server';
import { and, count, desc, eq, ilike, inArray, ne, or } from 'drizzle-orm';

import { db } from '@/db';
import { feedback, feedbackVotes } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { similarityTerms } from '@/lib/feedbackForms';
import { rateLimitByKey } from '@/lib/rate-limit';

// GET /api/feedback/similar?q=… — feature requests that look like the one being typed, so a
// duplicate becomes a "me too" vote. Signed-in only: it shows what other people asked for.
// Only the request's one-line summary is returned, never its details or who sent it.
export async function GET(request: Request) {
  const user = await verifyUser();
  if (!user) return NextResponse.json({ items: [] });
  const rl = await rateLimitByKey('feedback-similar', String(user.userId), { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ items: [] });

  const q = new URL(request.url).searchParams.get('q') ?? '';
  const terms = similarityTerms(q);
  if (terms.length === 0) return NextResponse.json({ items: [] });

  // clan-scope: global -- feature requests are about Anvil, from every clan.
  const rows = await db
    .select({ id: feedback.id, subject: feedback.subject })
    .from(feedback)
    .where(and(eq(feedback.kind, 'feature'), ne(feedback.status, 'closed'), or(...terms.map((t) => ilike(feedback.subject, `%${t}%`)))))
    .orderBy(desc(feedback.createdAt))
    .limit(40);

  // Rank by how many of the typed words each one shares, then keep the best three.
  const scored = rows
    .map((r) => ({ ...r, score: terms.filter((t) => r.subject.toLowerCase().includes(t)).length }))
    .filter((r) => r.score >= Math.min(2, terms.length))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (scored.length === 0) return NextResponse.json({ items: [] });

  const ids = scored.map((r) => r.id);
  const [votes, mine] = await Promise.all([
    db.select({ id: feedbackVotes.feedbackId, n: count() }).from(feedbackVotes).where(inArray(feedbackVotes.feedbackId, ids)).groupBy(feedbackVotes.feedbackId),
    db.select({ id: feedbackVotes.feedbackId }).from(feedbackVotes).where(and(inArray(feedbackVotes.feedbackId, ids), eq(feedbackVotes.userId, user.userId))),
  ]);
  const voteCount = new Map(votes.map((v) => [v.id, Number(v.n)]));
  const mineSet = new Set(mine.map((m) => m.id));
  return NextResponse.json({
    items: scored.map((r) => ({ id: r.id, subject: r.subject, votes: (voteCount.get(r.id) ?? 0) + 1, voted: mineSet.has(r.id) })),
  });
}
