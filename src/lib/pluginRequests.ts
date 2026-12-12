/**
 * The plugin request queue, the database half (lib/pluginRequestRules has the rules). Requests are
 * feedback rows of kind 'plugin' with no clan (they are about Anvil itself); their votes are
 * feedback_votes, one per person. The list shows only the plugin's name, what was asked, its
 * screenshot, where it stands and its votes: never who asked, their contact or their context.
 */
import { and, eq, gte, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { feedback, feedbackVotes } from '@/db/schema';
import {
  PLUGIN_REQUEST_KIND,
  PLUGIN_REQUESTS_PER_DAY,
  pluginKey,
  pluginRequestStatus,
  sortPluginRequests,
  type PluginRequestInput,
  type PluginRequestRow,
  type PluginRequestStatus,
} from '@/lib/pluginRequestRules';

const shotOf = (attachments: string | null): string | null => {
  if (!attachments) return null;
  try {
    const list = JSON.parse(attachments);
    return Array.isArray(list) && typeof list[0] === 'string' ? list[0] : null;
  } catch {
    return null;
  }
};

/** Every open request, most votes first, with whether `viewerId` voted for each. */
export async function listPluginRequests(viewerId: number | null): Promise<PluginRequestRow[]> {
  // clan-scope: global -- plugin requests are about Anvil, never a clan's.
  const rows = await db
    .select({
      id: feedback.id,
      name: feedback.subject,
      want: feedback.body,
      attachments: feedback.attachments,
      status: feedback.status,
      createdAt: feedback.createdAt,
      votes: sql<number>`(select count(*)::int from ${feedbackVotes} where ${feedbackVotes.feedbackId} = ${feedback.id})`,
    })
    .from(feedback)
    .where(eq(feedback.kind, PLUGIN_REQUEST_KIND))
    .limit(500);
  const mine = new Set<number>();
  if (viewerId && rows.length) {
    const v = await db
      .select({ id: feedbackVotes.feedbackId })
      .from(feedbackVotes)
      .where(and(eq(feedbackVotes.userId, viewerId), inArray(feedbackVotes.feedbackId, rows.map((r) => r.id))));
    for (const r of v) mine.add(r.id);
  }
  return sortPluginRequests(
    rows.map((r) => ({ id: r.id, name: r.name, want: r.want, shot: shotOf(r.attachments), status: pluginRequestStatus(r.status), votes: Number(r.votes), voted: mine.has(r.id), createdAt: r.createdAt })),
  );
}

/**
 * Ask for a plugin. One already asked for (by its name, loosely) and still listed gets their vote
 * instead of a second row. At most PLUGIN_REQUESTS_PER_DAY new ones a person a day.
 */
export async function createPluginRequest(userId: number, v: PluginRequestInput): Promise<{ ok: true; id: number; existing: boolean } | { ok: false; status: number; error: string }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('plugin-request'), ${userId})`);
    // clan-scope: global -- plugin requests are about Anvil.
    const all = await tx.select({ id: feedback.id, name: feedback.subject, status: feedback.status }).from(feedback).where(eq(feedback.kind, PLUGIN_REQUEST_KIND)).limit(2000);
    const same = all.find((r) => pluginKey(r.name) === pluginKey(v.name) && pluginRequestStatus(r.status) !== 'closed');
    if (same) {
      await tx.insert(feedbackVotes).values({ feedbackId: same.id, userId }).onConflictDoNothing();
      return { ok: true as const, id: same.id, existing: true };
    }
    const since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
    // clan-scope: global -- one person's own plugin requests, which belong to no clan.
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(feedback)
      .where(and(eq(feedback.kind, PLUGIN_REQUEST_KIND), eq(feedback.userId, userId), gte(feedback.createdAt, since)));
    if (n >= PLUGIN_REQUESTS_PER_DAY) return { ok: false as const, status: 429, error: 'That’s plenty of requests for today. Vote for the ones already listed, or come back tomorrow.' };
    const [row] = await tx
      .insert(feedback)
      .values({
        clanId: null,
        kind: PLUGIN_REQUEST_KIND,
        subject: v.name,
        body: v.want,
        attachments: v.shot ? JSON.stringify([v.shot]) : null,
        userId,
        status: 'open',
        pageUrl: '/replays/plugins',
      })
      .returning({ id: feedback.id });
    // Asking counts as a vote.
    await tx.insert(feedbackVotes).values({ feedbackId: row.id, userId }).onConflictDoNothing();
    return { ok: true as const, id: row.id, existing: false };
  });
}

/** Staff: where a request stands. False when there is no such request. */
export async function setPluginRequestStatus(id: number, status: PluginRequestStatus): Promise<boolean> {
  // clan-scope: global -- plugin requests are about Anvil.
  const out = await db
    .update(feedback)
    .set({ status, updatedAt: sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')` })
    .where(and(eq(feedback.id, id), eq(feedback.kind, PLUGIN_REQUEST_KIND)))
    .returning({ id: feedback.id });
  return out.length > 0;
}
