// Clips in public: the clan feed's clips, a member's profile clips, and a fresh link to play one.
// The rules are lib/clipFeedRules (pure); this is the reading. No video is stored, ever: a clip plays
// from the Discord message it was posted as.

import { and, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clans, clips, events, type Clip } from '@/db/schema';
import { canSeeClan } from '@/lib/clanAccess';
import { characterHiddenFromViewer, viewerIsClanInsider } from '@/lib/clanInsider';
import { clipWebhookUrl } from '@/lib/clipStore';
import { parseClipMoments } from '@/lib/clipRules';
import {
  clipClanOpenToAll,
  clipClanViewable,
  clipEventIds,
  clipFeedKind,
  clipOnHiddenBoard,
  clipShown,
  publicClipCaption,
} from '@/lib/clipFeedRules';
import { getWebhookMessage } from '@/lib/discord';
import { isHiddenHost } from '@/lib/friendEventsSql';
import { isHiddenName, type HiddenNames } from '@/lib/rosterVisibility';
import { standingsHidden } from '@/lib/standingsVisibility';

/** One public clip, ready to draw (components/ClipCard). */
export interface FeedClip {
  id: number;
  rsn: string;
  /** ISO time the clip was saved: the moment, give or take the few seconds of reaction after it. */
  at: string;
  /** The feed kind it files under (clipFeedRules clipFeedKind). */
  kind: string;
  /** Caption lines (lib/clipRules clipCaption), as this viewer may see them: the anchor first. */
  caption: string[];
  /** The public playback route. */
  src: string;
}

export interface ClipViewer {
  playerId: number | null | undefined;
  userId: number | null | undefined;
}

/** May this viewer see this clan's clips, and are they inside it (names every character, every line)? */
export async function clanClipAccess(clanId: number, viewer: ClipViewer | null): Promise<{ viewable: boolean; insider: boolean }> {
  const clan = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { visibility: true, platformHidden: true } });
  if (!clan) return { viewable: false, insider: false };
  const facts = { visibility: clan.visibility, platformHidden: clan.platformHidden, hiddenHost: await isHiddenHost(clanId) };
  if (facts.hiddenHost) return { viewable: false, insider: false };
  // A seat or a staff grant, asked as members-only whatever the clan's setting, so a public clan the
  // platform has hidden is held to the same bar (lib/clanAddress mayAddressClan).
  const seatOrGrant = clipClanOpenToAll(facts)
    ? false
    : await canSeeClan({ clanId, visibility: 'members', playerId: viewer?.playerId, userId: viewer?.userId });
  const viewable = clipClanViewable(facts, seatOrGrant);
  const insider = viewable && viewer?.userId != null ? seatOrGrant || (await viewerIsClanInsider(clanId)) : false;
  return { viewable, insider };
}

/** Of these boards, the ones a clip must stay off public pages for: hidden standings right now, or practice. */
async function hiddenBoardsAmong(eventIds: number[]): Promise<Set<number>> {
  const out = new Set<number>();
  if (eventIds.length === 0) return out;
  const now = Date.now();
  // clan-scope: global -- the boards a clip's own moments name, read by id for their curtain.
  const rows = await db
    .select({ id: events.id, endDate: events.endDate, forceEndedAt: events.forceEndedAt, rules: events.rules, practice: events.practice })
    .from(events)
    .where(inArray(events.id, eventIds));
  for (const b of rows) if (b.practice || standingsHidden(b, now)) out.add(b.id);
  // A board that no longer exists names nothing; one we could not find is not hidden.
  return out;
}

/**
 * The owner is barred from the clip's clan (lib/clanBans), live ban only. Written with the tables
 * named in full: a bare column inside a correlated subquery binds to the inner table.
 */
const notClanBanned = sql`not exists (select 1 from "clan_bans" cb where cb."clan_id" = "clips"."clan_id" and cb."player_id" = "accounts"."player_id" and cb."lifted_at" is null)`;

const PUBLIC_CLIP = and(eq(clips.status, 'posted'), eq(clips.destKind, 'clan'), isNotNull(clips.messageId), isNotNull(clips.clanId), notClanBanned);

const CLIP_COLUMNS = {
  id: clips.id,
  clanId: clips.clanId,
  accountId: clips.accountId,
  status: clips.status,
  destKind: clips.destKind,
  messageId: clips.messageId,
  moments: clips.moments,
  saveAt: clips.saveAt,
  rsn: accounts.rsn,
};
type ClipListRow = { id: number; clanId: number | null; accountId: number; status: string; destKind: string | null; messageId: string | null; moments: unknown; saveAt: Date; rsn: string };

/** Rows → FeedClips, for viewers already answered per clan. */
async function toFeedClips(
  rows: ClipListRow[],
  per: (row: ClipListRow) => { viewable: boolean; insider: boolean; ownerHidden: boolean },
): Promise<FeedClip[]> {
  const parsed = rows.map((r) => ({ r, moments: parseClipMoments(r.moments) }));
  const hidden = await hiddenBoardsAmong([...new Set(parsed.flatMap((p) => clipEventIds(p.moments)))]);
  const out: FeedClip[] = [];
  for (const { r, moments } of parsed) {
    if (r.clanId == null) continue;
    const v = per(r);
    if (!clipShown({ clip: r, clanViewable: v.viewable, ownerHidden: v.ownerHidden, clanBanned: false, hiddenBoard: clipOnHiddenBoard(moments, hidden) })) continue;
    const caption = publicClipCaption(moments, r.rsn, v.insider);
    out.push({ id: r.id, rsn: r.rsn, at: r.saveAt.toISOString(), kind: clipFeedKind(moments[0]?.kind), caption, src: `/api/clips/${r.id}` });
  }
  return out;
}

/**
 * One page of the clan feed's clips, newest first: the clips saved in [from, before). `hidden` is the
 * feed's own hidden-name set (lib/clanInsider hiddenNamesForViewer), so a clip names no one the
 * page's moments wouldn't. `kinds`: the Lately filter's moment kinds, when one is picked.
 */
export async function clanFeedClips(
  clanId: number,
  viewer: ClipViewer | null,
  opts: { before: Date | null; from: Date | null; hidden: HiddenNames; kinds?: readonly string[]; limit?: number },
): Promise<FeedClip[]> {
  const access = await clanClipAccess(clanId, viewer);
  if (!access.viewable) return [];
  const limit = opts.limit ?? 20;
  const rows = await db
    .select(CLIP_COLUMNS)
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .where(
      and(
        // clan-scope: this clan -- clips posted to its own clips channel.
        eq(clips.clanId, clanId),
        PUBLIC_CLIP,
        opts.before ? lt(clips.saveAt, opts.before) : undefined,
        opts.from ? gte(clips.saveAt, opts.from) : undefined,
      ),
    )
    .orderBy(desc(clips.saveAt))
    .limit(opts.kinds ? limit * 3 : limit);
  const named = rows.filter((r) => !isHiddenName(opts.hidden, r.rsn));
  // The same per-account gate as the profile list and the play route (a renamed character's old
  // name is no longer in `hidden`), asked once per account on the page.
  const accountIds = [...new Set(named.map((r) => r.accountId))];
  const hiddenOwner = new Map(await Promise.all(accountIds.map(async (id) => [id, await characterHiddenFromViewer(clanId, id, access.insider)] as const)));
  const list = await toFeedClips(named, (r) => ({ ...access, ownerHidden: hiddenOwner.get(r.accountId) ?? true }));
  return (opts.kinds ? list.filter((c) => opts.kinds!.includes(c.kind)) : list).slice(0, limit);
}

/**
 * One character's public clips, newest first: posted to a clan's channel, from clans this viewer may
 * read. `clanId`: a clan's view of its member (/c/<clan>/members/<rsn>) shows that clan's clips only,
 * since a moment belongs to the clan it happened in; without it (/p/<rsn>) every clan the viewer may read.
 */
export async function profileClips(accountId: number, viewer: ClipViewer | null, opts: { clanId?: number; limit?: number } = {}): Promise<FeedClip[]> {
  const limit = opts.limit ?? 6;
  const rows = await db
    .select(CLIP_COLUMNS)
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    // clan-scope: global -- one character's clips; each clan's are then shown only where it may be read.
    .where(and(eq(clips.accountId, accountId), PUBLIC_CLIP, opts.clanId != null ? eq(clips.clanId, opts.clanId) : undefined))
    .orderBy(desc(clips.saveAt))
    .limit(limit * 2);
  if (rows.length === 0) return [];
  const clanIds = [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null))];
  const answers = new Map(
    await Promise.all(
      clanIds.map(async (id) => {
        const access = await clanClipAccess(id, viewer);
        const ownerHidden = access.viewable ? await characterHiddenFromViewer(id, accountId, access.insider) : true;
        return [id, { ...access, ownerHidden }] as const;
      }),
    ),
  );
  const list = await toFeedClips(rows, (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? { viewable: false, insider: false, ownerHidden: true });
  return list.slice(0, limit);
}

/**
 * May this viewer play this clip through the public route? The same answer the feed and the profile
 * gave when they listed it: a posted clan clip, a clan they may read, an owner not hidden from them
 * or barred by the clan, no moment on a hidden or practice board.
 */
export async function publicClipFor(id: number, viewer: ClipViewer | null): Promise<Clip | null> {
  const [row] = await db
    .select({ clip: clips })
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    // clan-scope: global -- one clip by id; its own clan is checked below.
    .where(and(eq(clips.id, id), PUBLIC_CLIP))
    .limit(1);
  const clip = row?.clip;
  if (!clip || clip.clanId == null) return null;
  const access = await clanClipAccess(clip.clanId, viewer);
  if (!access.viewable) return null;
  const moments = parseClipMoments(clip.moments);
  const [ownerHidden, hidden] = await Promise.all([
    characterHiddenFromViewer(clip.clanId, clip.accountId, access.insider),
    hiddenBoardsAmong(clipEventIds(moments)),
  ]);
  return clipShown({ clip, clanViewable: true, ownerHidden, clanBanned: false, hiddenBoard: clipOnHiddenBoard(moments, hidden) }) ? clip : null;
}

// ── Playing one ──────────────────────────────────────────────────────────────────────────────────
//
// Discord's attachment links expire after about a day, so a play re-reads the message through the
// webhook that posted it, which hands back a fresh link. That link is kept a few minutes per clip,
// so a busy feed (or a page of seeks) reads each message once, not once per viewer.

const FRESH_MS = 5 * 60_000;
const FRESH_MAX = 500;
/** Least recently used first: a hit moves to the end, the front goes when full. */
const fresh = new Map<number, { url: string; until: number }>();

/** A playable link for a posted clip, or null when it is no longer on Discord. Ask only after the viewer's check. */
export async function freshClipUrl(clip: Clip, now = Date.now()): Promise<string | null> {
  const hit = fresh.get(clip.id);
  if (hit && hit.until > now) {
    fresh.delete(clip.id);
    fresh.set(clip.id, hit);
    return hit.url;
  }
  if (!clip.messageId) return null;
  const hook = await clipWebhookUrl(clip);
  const message = hook ? await getWebhookMessage(hook, clip.messageId) : null;
  const attachment = message?.attachments?.find((a) => a.filename === clip.filename) ?? message?.attachments?.[0];
  const url = attachment?.url ?? null;
  fresh.delete(clip.id);
  if (!url) return null;
  while (fresh.size >= FRESH_MAX) fresh.delete(fresh.keys().next().value!);
  fresh.set(clip.id, { url, until: now + FRESH_MS });
  return url;
}
