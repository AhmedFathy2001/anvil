import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { contentViewTotals, contentViews } from '@/db/schema';
import { requireSecret } from '@/lib/env';
import { signViewToken, VIEW_TOKEN_TTL_MS, viewDay, type ViewKind } from '@/lib/contentViewRules';

/**
 * Views of watch pages, the database half (lib/contentViewRules has the rules). A view is one insert
 * that does nothing when the viewer was already counted today, and one upsert of the item's total when
 * it was new: two small writes per viewer per item per day, never one per poll or frame.
 */

/** The secret views are signed and salted with: the player-session secret, under its own label (lib/contentViewRules). */
export function viewSecret(): string {
  return requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret');
}

/** A ticket for a watch page to hand its browser (components/ViewCounter). Only for a viewer the page has let watch. */
export function viewTicket(kind: ViewKind, id: number, owner: number | null, now = Date.now()): string {
  return signViewToken(viewSecret(), {
    kind,
    id,
    owner,
    exp: now + VIEW_TOKEN_TTL_MS,
  });
}

/** Count one view (the caller checked the ticket and the rules). True when it was new for today. */
export async function recordView(kind: ViewKind, itemId: number, viewer: string, now = Date.now()): Promise<boolean> {
  const at = new Date(now);
  const added = await db
    .insert(contentViews)
    .values({ kind, itemId, day: viewDay(now), viewer, seenAt: at })
    .onConflictDoNothing()
    .returning({ kind: contentViews.kind });
  if (!added.length) return false;
  await db
    .insert(contentViewTotals)
    .values({ kind, itemId, views: 1, lastAt: at })
    .onConflictDoUpdate({
      target: [contentViewTotals.kind, contentViewTotals.itemId],
      set: { views: sql`${contentViewTotals.views} + 1`, lastAt: at },
    });
  return true;
}

/** Each item's views so far (0 for none), one query for a page of cards. */
export async function viewTotals(kind: ViewKind, ids: readonly number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const list = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0);
  if (!list.length) return out;
  const rows = await db
    .select({ id: contentViewTotals.itemId, views: contentViewTotals.views })
    .from(contentViewTotals)
    .where(and(eq(contentViewTotals.kind, kind), inArray(contentViewTotals.itemId, list)));
  for (const r of rows) out.set(r.id, r.views);
  return out;
}

/** One item's views so far. */
export async function viewTotal(kind: ViewKind, id: number): Promise<number> {
  return (await viewTotals(kind, [id])).get(id) ?? 0;
}

/** The most-viewed items of a kind since `sinceDay` (inclusive), most first: [id, views]. */
export async function mostViewedSince(kind: ViewKind, sinceDay: string, limit: number): Promise<[number, number][]> {
  const n = sql<number>`count(*)::int`;
  const rows = await db
    .select({ id: contentViews.itemId, n })
    .from(contentViews)
    .where(and(eq(contentViews.kind, kind), gte(contentViews.day, sinceDay)))
    .groupBy(contentViews.itemId)
    .orderBy(desc(n))
    .limit(limit);
  return rows.map((r) => [r.id, r.n]);
}

/** The most-viewed items of a kind ever, most first: [id, views]. */
export async function mostViewedEver(kind: ViewKind, limit: number): Promise<[number, number][]> {
  const rows = await db
    .select({ id: contentViewTotals.itemId, n: contentViewTotals.views })
    .from(contentViewTotals)
    .where(eq(contentViewTotals.kind, kind))
    .orderBy(desc(contentViewTotals.views))
    .limit(limit);
  return rows.map((r) => [r.id, r.n]);
}

/** Views of these items since `sinceDay`, for ranking a list already gated: id → views. */
export async function viewsSince(kind: ViewKind, ids: readonly number[], sinceDay: string): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const list = [...new Set(ids)];
  if (!list.length) return out;
  const n = sql<number>`count(*)::int`;
  const rows = await db
    .select({ id: contentViews.itemId, n })
    .from(contentViews)
    .where(and(eq(contentViews.kind, kind), gte(contentViews.day, sinceDay), inArray(contentViews.itemId, list)))
    .groupBy(contentViews.itemId);
  for (const r of rows) out.set(r.id, r.n);
  return out;
}
