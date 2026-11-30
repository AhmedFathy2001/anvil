// Clips in public: the clan feed's clips, a member's profile clips, and a fresh link to play one.
// The rules are lib/clipFeedRules (pure); this is the reading. No video is stored, ever: a clip plays
// from the Discord message it was posted as.

import { and, desc, eq, gte, ilike, inArray, isNotNull, lt, sql } from 'drizzle-orm';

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
  clipCaptionMatches,
  clipLikePattern,
  clipPosterUrl,
  PROFILE_CLIPS_COUNT_CAP,
  PROFILE_CLIPS_PAGE,
  publicClipCaption,
  type ProfileClipQuery,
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
  /** A still of it (a redirect to Discord's media proxy frame); the card falls back to the video's own first frame. */
  poster: string;
  /** The clan it was posted in, and the board its anchor moment was on, when there is one. */
  clan?: string | null;
  board?: string | null;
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
  return (await boardsAmong(eventIds)).hidden;
}

/** These boards' curtain (hiddenBoardsAmong) and their names, for a card's caption. */
async function boardsAmong(eventIds: number[]): Promise<{ hidden: Set<number>; names: Map<number, string> }> {
  const out = new Set<number>();
  const names = new Map<number, string>();
  if (eventIds.length === 0) return { hidden: out, names };
  const now = Date.now();
  // clan-scope: global -- the boards a clip's own moments name, read by id for their curtain.
  const rows = await db
    .select({ id: events.id, name: events.name, endDate: events.endDate, forceEndedAt: events.forceEndedAt, rules: events.rules, practice: events.practice })
    .from(events)
    .where(inArray(events.id, eventIds));
  for (const b of rows) {
    if (b.practice || standingsHidden(b, now)) out.add(b.id);
    else names.set(b.id, b.name);
  }
  // A board that no longer exists names nothing; one we could not find is not hidden.
  return { hidden: out, names };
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
  const { hidden, names } = await boardsAmong([...new Set(parsed.flatMap((p) => clipEventIds(p.moments)))]);
  const clanIds = [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null))];
  // clan-scope: global -- the names of the clans these clips were posted in, each already gated below.
  const clanNames = new Map(
    clanIds.length ? (await db.select({ id: clans.id, name: clans.name }).from(clans).where(inArray(clans.id, clanIds))).map((c) => [c.id, c.name] as const) : [],
  );
  const out: FeedClip[] = [];
  for (const { r, moments } of parsed) {
    if (r.clanId == null) continue;
    const v = per(r);
    if (!clipShown({ clip: r, clanViewable: v.viewable, ownerHidden: v.ownerHidden, clanBanned: false, hiddenBoard: clipOnHiddenBoard(moments, hidden) })) continue;
    const caption = publicClipCaption(moments, r.rsn, v.insider);
    const anchorBoard = moments[0]?.eventId != null ? (names.get(moments[0].eventId) ?? null) : null;
    out.push({
      id: r.id,
      rsn: r.rsn,
      at: r.saveAt.toISOString(),
      kind: clipFeedKind(moments[0]?.kind),
      caption,
      src: `/api/clips/${r.id}`,
      poster: `/api/clips/${r.id}/poster`,
      clan: clanNames.get(r.clanId) ?? null,
      board: anchorBoard,
    });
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

/** Per clan, this viewer's answer for one character's clips (shared by the list, the count and the tab). */
async function profileAnswers(accountId: number, clanIds: number[], viewer: ClipViewer | null) {
  return new Map(
    await Promise.all(
      clanIds.map(async (id) => {
        const access = await clanClipAccess(id, viewer);
        const ownerHidden = access.viewable ? await characterHiddenFromViewer(id, accountId, access.insider) : true;
        return [id, { ...access, ownerHidden }] as const;
      }),
    ),
  );
}

const NO_ACCESS = { viewable: false, insider: false, ownerHidden: true };

/**
 * How many of one character's clips this viewer may see, for the profile's Clips tab label (capped at
 * PROFILE_CLIPS_COUNT_CAP). 0 hides the tab. The same gates as the list: nothing is counted that
 * the tab would not show.
 */
export async function profileClipCount(accountId: number, viewer: ClipViewer | null, opts: { clanId?: number } = {}): Promise<number> {
  const rows = await db
    .select(CLIP_COLUMNS)
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    // clan-scope: global -- one character's clips; each clan's are then counted only where it may be read.
    .where(and(eq(clips.accountId, accountId), PUBLIC_CLIP, opts.clanId != null ? eq(clips.clanId, opts.clanId) : undefined))
    .orderBy(desc(clips.saveAt))
    .limit(PROFILE_CLIPS_COUNT_CAP);
  if (rows.length === 0) return 0;
  const answers = await profileAnswers(accountId, [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null))], viewer);
  return (await toFeedClips(rows, (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? NO_ACCESS)).length;
}

/**
 * One page of the profile's Clips tab: this character's clips this viewer may see, newest first,
 * narrowed by the tab's search and kind. The database narrows by the anchor kind and a pattern on the
 * stored moments; the caption this viewer actually sees decides the search. `next` is the cursor for
 * "Load more" (the last card's time), null at the end.
 */
export async function profileClipPage(
  accountId: number,
  viewer: ClipViewer | null,
  query: ProfileClipQuery,
  opts: { clanId?: number; limit?: number } = {},
): Promise<{ clips: FeedClip[]; next: string | null }> {
  const limit = opts.limit ?? PROFILE_CLIPS_PAGE;
  const batch = limit * 3;
  const answers = new Map<number, { viewable: boolean; insider: boolean; ownerHidden: boolean }>();
  const out: FeedClip[] = [];
  let before = query.before;
  // A few batches at most: a search on a long history stops rather than reading it all.
  for (let round = 0; round < 4 && out.length <= limit; round++) {
    const rows = await db
      .select(CLIP_COLUMNS)
      .from(clips)
      .innerJoin(accounts, eq(accounts.id, clips.accountId))
      .where(
        and(
          // clan-scope: global -- one character's clips; each clan's are then shown only where it may be read.
          eq(clips.accountId, accountId),
          PUBLIC_CLIP,
          opts.clanId != null ? eq(clips.clanId, opts.clanId) : undefined,
          before ? lt(clips.saveAt, before) : undefined,
          query.kind ? sql`${clips.moments}->0->>'kind' = ${query.kind}` : undefined,
          query.q ? ilike(sql`${clips.moments}::text`, clipLikePattern(query.q)) : undefined,
        ),
      )
      .orderBy(desc(clips.saveAt))
      .limit(batch);
    if (rows.length === 0) break;
    const unknown = [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null && !answers.has(c)))];
    for (const [id, a] of await profileAnswers(accountId, unknown, viewer)) answers.set(id, a);
    const shown = await toFeedClips(rows, (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? NO_ACCESS);
    out.push(...shown.filter((c) => clipCaptionMatches(c.caption, query.q)));
    before = rows[rows.length - 1].saveAt;
    if (rows.length < batch) {
      before = null;
      break;
    }
  }
  const page = out.slice(0, limit);
  const more = out.length > limit || before != null;
  return { clips: page, next: more && page.length > 0 ? page[page.length - 1].at : null };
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
const fresh = new Map<number, { url: string; poster: string | null; until: number }>();

/**
 * A posted clip's fresh links: the video, and a still of it from Discord's media proxy (the same
 * message read gives both: the attachment's `proxy_url`). Null when it is no longer on Discord.
 * Ask only after the viewer's check.
 */
export async function freshClipMedia(clip: Clip, now = Date.now()): Promise<{ url: string; poster: string | null } | null> {
  const hit = fresh.get(clip.id);
  if (hit && hit.until > now) {
    fresh.delete(clip.id);
    fresh.set(clip.id, hit);
    return hit;
  }
  if (!clip.messageId) return null;
  const hook = await clipWebhookUrl(clip);
  const message = hook ? await getWebhookMessage(hook, clip.messageId) : null;
  const attachment = message?.attachments?.find((a) => a.filename === clip.filename) ?? message?.attachments?.[0];
  const url = attachment?.url ?? null;
  fresh.delete(clip.id);
  if (!url) return null;
  while (fresh.size >= FRESH_MAX) fresh.delete(fresh.keys().next().value!);
  const entry = { url, poster: clipPosterUrl(attachment?.proxy_url), until: now + FRESH_MS };
  fresh.set(clip.id, entry);
  return entry;
}

/** A playable link for a posted clip (freshClipMedia's video), or null when it is no longer on Discord. */
export async function freshClipUrl(clip: Clip, now = Date.now()): Promise<string | null> {
  return (await freshClipMedia(clip, now))?.url ?? null;
}
