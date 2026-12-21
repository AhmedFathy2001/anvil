// Clips in public: the clan feed's clips, a member's profile clips, and a fresh link to play one.
// The rules are lib/clipFeedRules (pure); this is the reading. A clip plays from the site's own copy
// in object storage when it has one (lib/clipStorage, drizzle/0335), else from the Discord message it
// was posted as (clips from before the site kept videos).

import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clans, clipReplays, clips, events, type Clip } from '@/db/schema';
import { canSeeClan } from '@/lib/clanAccess';
import { clanGrant } from '@/lib/clanGrants';
import { atLeast } from '@/lib/clanRoles';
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
  isKeptClip,
  clanStaffMayAct,
  clipCaptionMatches,
  clipLikePattern,
  clipPosterUrl,
  clipActions,
  clipVisibleTo,
  CLIP_PIN_MAX,
  CLIP_RECHECK_MS,
  CLIP_SWEEP_BATCH,
  CLIP_SWEEP_GAP_MS,
  PROFILE_CLIPS_COUNT_CAP,
  PROFILE_CLIPS_PAGE,
  publicClipCaption,
  type ProfileClipQuery,
} from '@/lib/clipFeedRules';
import { deleteWebhookMessageState, readWebhookMessage, type PostedWebhookMessage } from '@/lib/discord';
import { deleteArchiveCopy, readArchiveCopy } from '@/lib/clipArchive';
import { clipCopies, copiesOutcome, FRESH_LINK_MS, type CopyKind, type CopyState } from '@/lib/clipArchiveRules';
import { log } from '@/lib/logger';
import { clipsBucket, presignedGet } from '@/lib/storage';
import { dropClipVideo } from '@/lib/clipStorage';
import { renderMedia } from '@/lib/clipRenders';
import { RENDER_QUEUE_ON } from '@/lib/clipRenderRules';
import { isHiddenHost } from '@/lib/friendEventsSql';
import { viewTotals } from '@/lib/contentViews';
import { recordingOn } from '@/lib/recordingSwitch';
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
  /** For the card's menu (lib/clipFeedRules clipActions), only what this viewer may do. */
  actions?: { hide: boolean; show: boolean; remove: boolean; clanHide: boolean; clanShow: boolean; pin?: boolean; unpin?: boolean; rename?: boolean };
  /** The owner's own title for it, when they gave one (drizzle/0332). */
  title?: string;
  /** Pinned by its owner to the top of their profile (drizzle/0332). Profile lists only. */
  pinned?: boolean;
  /** Shown to its owner only, on their own profile: they hid it, or the clan's staff did. */
  hidden?: boolean;
  clanHidden?: boolean;
  /** Its video expired to make room in its owner's storage (lib/clipStorage): the card stays, no video. */
  videoExpired?: boolean;
  /** Its scene replay's page, when it has one (and the viewer has the recording module): offered beside or in place of the video. */
  replay?: string;
  /** Its watch page (/replay/<id>), for a clip with a scene replay or an OBS video, when the viewer has the recording module. */
  page?: string;
  /** No video to play (posted without an OBS clip, lib/clipRenders): the card shows its poster still and the replay link. */
  noVideo?: boolean;
  /** Its replay video (drawn from the scene replay, lib/clipRenders), when one is kept: plays, and downloads with ?download=1. */
  renderSrc?: string;
  /** `src` plays the member's own OBS clip (false: the replay video is the clip). */
  obs?: boolean;
  /** Its owner may ask for its replay video (it has a scene replay and no replay video yet). */
  canRender?: boolean;
  /** Views so far (lib/contentViews), on a profile's Clips tab. */
  views?: number;
  /** Length of its scene replay, in seconds, when it has one (ticks x 0.6, the same as Browse). */
  seconds?: number;
}

export interface ClipViewer {
  playerId: number | null | undefined;
  userId: number | null | undefined;
}

/** May this viewer see this clan's clips, and are they inside it (names every character, every line)? */
export async function clanClipAccess(clanId: number, viewer: ClipViewer | null, opts: { web?: boolean } = {}): Promise<{ viewable: boolean; insider: boolean }> {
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
  // The site session's own answer only on a web request (`web: false` from a plugin: no cookies to read).
  const insider = viewable && viewer?.userId != null ? seatOrGrant || (opts.web !== false && (await viewerIsClanInsider(clanId))) : false;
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

const PUBLIC_CLIP = and(eq(clips.status, 'posted'), isNull(clips.removedAt), eq(clips.destKind, 'clan'), isNotNull(clips.messageId), isNotNull(clips.clanId), notClanBanned);

/**
 * A clip kept on Anvil with no Discord destination: the player's own, public on their profile unless
 * they hid it (profileVisible) and never on a clan feed. No clan gate: not a clan's clip, so the clan's
 * visibility and bans don't apply. Only a platform-banned player's are held back.
 */
const KEPT_CLIP = and(
  eq(clips.status, 'kept'),
  isNull(clips.removedAt),
  sql`not exists (select 1 from "players" kp where kp."id" = "accounts"."player_id" and kp."banned")`,
);

/** Clan clips and kept clips: what a profile and a clip's own page may show. */
const PUBLIC_OR_KEPT = or(PUBLIC_CLIP, KEPT_CLIP);

/** What a kept clip's viewer is told: nothing clan-shaped to gate on. */
const KEPT_ACCESS = { viewable: true, insider: false, ownerHidden: false };

/** Neither its owner nor the clan's staff hid it (drizzle/0311). */
const NOT_HIDDEN = and(isNull(clips.hiddenAt), isNull(clips.clanHiddenAt));
/** On a profile its owner also sees their own hidden ones (lib/clipFeedRules clipVisibleTo). */
const profileVisible = (viewer: ClipViewer | null) => (viewer?.userId != null ? or(NOT_HIDDEN, eq(clips.userId, viewer.userId)) : NOT_HIDDEN);

const CLIP_COLUMNS = {
  id: clips.id,
  clanId: clips.clanId,
  accountId: clips.accountId,
  userId: clips.userId,
  hiddenAt: clips.hiddenAt,
  clanHiddenAt: clips.clanHiddenAt,
  removedAt: clips.removedAt,
  status: clips.status,
  destKind: clips.destKind,
  messageId: clips.messageId,
  moments: clips.moments,
  saveAt: clips.saveAt,
  pinnedAt: clips.pinnedAt,
  title: clips.title,
  videoExpiredAt: clips.videoExpiredAt,
  // Tables named in full: a bare column inside a correlated subquery binds to the inner table.
  hasReplay: sql<boolean>`exists (select 1 from "clip_replays" cr where cr."clip_id" = "clips"."id" and cr."uploaded_at" is not null)`,
  // Its replay video is drawn and kept (lib/clipRenders).
  hasRender: sql<boolean>`exists (select 1 from "clip_renders" rr where rr."clip_id" = "clips"."id" and rr."status" = 'done' and rr."video_key" is not null)`,
  hasVideo: sql<boolean>`"clips"."video_key" is not null`,
  postVia: clips.postVia,
  rsn: accounts.rsn,
};
type ClipListRow = { id: number; clanId: number | null; accountId: number; userId: number; hiddenAt: Date | null; clanHiddenAt: Date | null; removedAt: Date | null; status: string; destKind: string | null; messageId: string | null; moments: unknown; saveAt: Date; pinnedAt: Date | null; title: string | null; videoExpiredAt: Date | null; hasReplay: boolean; hasRender: boolean; hasVideo: boolean; postVia: string | null; rsn: string };

/** Rows → FeedClips, for viewers already answered per clan. */
async function toFeedClips(
  rows: ClipListRow[],
  per: (row: ClipListRow) => { viewable: boolean; insider: boolean; ownerHidden: boolean },
  ctx: { where: 'feed' | 'profile'; viewerUserId: number | null; staffOf: ReadonlySet<number> },
): Promise<FeedClip[]> {
  const parsed = rows.map((r) => ({ r, moments: parseClipMoments(r.moments) }));
  // The recording module off for the viewer (lib/recordingSwitch): OBS clips only, with no scene replay,
  // replay video or "make one" on them.
  const recording = await recordingOn(ctx.viewerUserId ?? null);
  const { hidden, names } = await boardsAmong([...new Set(parsed.flatMap((p) => clipEventIds(p.moments)))]);
  const clanIds = [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null))];
  // clan-scope: global -- the names of the clans these clips were posted in, each already gated below.
  const clanNames = new Map(
    clanIds.length ? (await db.select({ id: clans.id, name: clans.name }).from(clans).where(inArray(clans.id, clanIds))).map((c) => [c.id, c.name] as const) : [],
  );
  const out: FeedClip[] = [];
  for (const { r, moments } of parsed) {
    const kept = isKeptClip(r);
    // A clip with no clan is only ever a kept one.
    if (r.clanId == null && !kept) continue;
    const v = kept ? KEPT_ACCESS : per(r);
    const mine = ctx.viewerUserId != null && r.userId === ctx.viewerUserId;
    if (
      !clipShown({
        clip: r,
        clanViewable: v.viewable,
        ownerHidden: v.ownerHidden,
        clanBanned: false,
        hiddenBoard: clipOnHiddenBoard(moments, hidden),
        kept: { removed: r.removedAt != null, hidden: r.hiddenAt != null, viewerIsOwner: mine },
      })
    )
      continue;
    const videos = clipVideos(r, mine);
    if (!recording && !videos.obs) continue;
    const vis = { removed: r.removedAt != null, hidden: r.hiddenAt != null, clanHidden: !kept && r.clanHiddenAt != null };
    if (!clipVisibleTo(vis, ctx.where, mine)) continue;
    const pinned = ctx.where === 'profile' && r.pinnedAt != null;
    const actions = {
      ...clipActions({ viewerIsOwner: mine, viewerIsClanStaff: clanStaffMayAct(r) && ctx.staffOf.has(r.clanId!), where: ctx.where, hidden: vis.hidden, clanHidden: vis.clanHidden }),
      // Pins are the owner's, on their own profile.
      ...(mine && ctx.where === 'profile' ? { pin: !pinned, unpin: pinned } : {}),
      ...(mine ? { rename: true } : {}),
    };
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
      clan: kept || r.clanId == null ? null : (clanNames.get(r.clanId) ?? null),
      board: anchorBoard,
      ...(Object.values(actions).some(Boolean) ? { actions } : {}),
      ...(pinned ? { pinned: true } : {}),
      ...(r.title ? { title: r.title } : {}),
      ...(mine && vis.hidden ? { hidden: true } : {}),
      ...(mine && vis.clanHidden ? { clanHidden: true } : {}),
      ...(r.videoExpiredAt ? { videoExpired: true } : {}),
      ...(r.hasReplay && recording ? { replay: `/replay/${r.id}` } : {}),
      ...((r.hasReplay || r.hasVideo) && recording ? { page: `/replay/${r.id}` } : {}),
      ...(!videos.obs && !videos.renderSrc && !r.videoExpiredAt ? { noVideo: true } : {}),
      ...(recording ? videos : { obs: videos.obs }),
    });
  }
  return out;
}

/**
 * The clip's two videos (lib/clipRenders): its replay video's own route when one is kept, and whether
 * `src` plays the member's OBS clip (else it is the replay video itself, or nothing yet). The card
 * offers the switch only when both are there.
 */
function clipVideos(r: Pick<ClipListRow, 'id' | 'hasRender' | 'hasReplay' | 'hasVideo' | 'postVia' | 'videoExpiredAt'>, mine: boolean): Pick<FeedClip, 'renderSrc' | 'obs' | 'canRender'> {
  const obs = r.postVia !== 'render' || r.hasVideo;
  const render = r.hasRender && !r.videoExpiredAt;
  // "Make a replay video" only while videos are queued at all (lib/clipRenderRules RENDER_QUEUE_ON).
  return { ...(render ? { renderSrc: `/api/clips/${r.id}/render` } : {}), obs, ...(RENDER_QUEUE_ON && mine && !render && r.hasReplay && obs ? { canRender: true } : {}) };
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
        NOT_HIDDEN,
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
  const staffOf = new Set<number>(viewer?.userId != null && (await isClipStaff(clanId, viewer.userId)) ? [clanId] : []);
  const list = await toFeedClips(named, (r) => ({ ...access, ownerHidden: hiddenOwner.get(r.accountId) ?? true }), { where: 'feed', viewerUserId: viewer?.userId ?? null, staffOf });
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

/** A profile's clips: clan clips and kept ones. A clan's own narrowed view of a member (`clanId`) shows the clan's clips only. */
const profileClipGate = (opts: { clanId?: number }) => (opts.clanId != null ? PUBLIC_CLIP : PUBLIC_OR_KEPT);

const NO_ACCESS = { viewable: false, insider: false, ownerHidden: true };

/** A profile's lists: hidden ones only to their owner; no clan-staff actions off the clan's own feed. */
const profileCtx = (viewer: ClipViewer | null) => ({ where: 'profile' as const, viewerUserId: viewer?.userId ?? null, staffOf: new Set<number>() });

/** Moderator or above in this clan: may hide a clip from the clan's feed. */
export async function isClipStaff(clanId: number, userId: number): Promise<boolean> {
  const grant = await clanGrant(clanId, userId);
  return !!grant && (grant.isOwner || atLeast(grant.role, 'moderator'));
}

/**
 * How many of one character's clips this viewer may see, for the profile's Clips tab label (capped at
 * PROFILE_CLIPS_COUNT_CAP). 0 hides the tab. The same gates as the list: nothing is counted that
 * the tab would not show.
 */
export async function profileClipCount(accountId: number, viewer: ClipViewer | null, opts: { clanId?: number } = {}): Promise<number> {
  return (await profileClipIndex(accountId, viewer, opts)).clips.length;
}

/**
 * Every clip of one character this viewer may see (up to PROFILE_CLIPS_COUNT_CAP), each with the
 * moments it was clipped for: the count for the tab, and what lib/clipMomentLinks matches the
 * Lately rows against. The same gates as the list.
 */
export async function profileClipIndex(
  accountId: number,
  viewer: ClipViewer | null,
  opts: { clanId?: number } = {},
): Promise<{ clips: FeedClip[]; anchors: Map<number, { kind: string; text: string; at: number }[]> }> {
  const rows = await db
    .select(CLIP_COLUMNS)
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    // clan-scope: global -- one character's clips; each clan's are then counted only where it may be read.
    .where(and(eq(clips.accountId, accountId), profileClipGate(opts), profileVisible(viewer), opts.clanId != null ? eq(clips.clanId, opts.clanId) : undefined))
    .orderBy(desc(clips.saveAt))
    .limit(PROFILE_CLIPS_COUNT_CAP);
  if (rows.length === 0) return { clips: [], anchors: new Map() };
  const answers = await profileAnswers(accountId, [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null))], viewer);
  const shown = await toFeedClips(rows, (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? NO_ACCESS, profileCtx(viewer));
  const ids = new Set(shown.map((c) => c.id));
  const anchors = new Map(
    rows.filter((r) => ids.has(r.id)).map((r) => [r.id, parseClipMoments(r.moments).map((m) => ({ kind: m.kind, text: m.text, at: m.at }))] as const),
  );
  return { clips: shown, anchors };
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
): Promise<{ clips: FeedClip[]; next: string | null; pinned?: FeedClip[] }> {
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
          profileClipGate(opts),
          profileVisible(viewer),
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
    const shown = await toFeedClips(rows, (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? NO_ACCESS, profileCtx(viewer));
    out.push(...shown.filter((c) => clipCaptionMatches(c.caption, query.q)));
    before = rows[rows.length - 1].saveAt;
    if (rows.length < batch) {
      before = null;
      break;
    }
  }
  const popular = query.sort === 'popular';
  let page = out.slice(0, limit);
  const more = out.length > limit || before != null;
  let next = more && page.length > 0 ? page[page.length - 1].at : null;
  if (popular) {
    // One list, most viewed first (ties newest first): no cursor, the cap bounds it.
    page = await withStats(out.slice(0, PROFILE_CLIPS_COUNT_CAP));
    page.sort((a, b) => (b.views ?? 0) - (a.views ?? 0) || b.at.localeCompare(a.at));
    next = null;
  } else {
    page = await withStats(page);
  }
  // The pins ride on the first page of the plain list; the list itself keeps its newest-first paging.
  if (query.before || query.q || query.kind) return { clips: page, next };
  const pinnedRows = await db
    .select(CLIP_COLUMNS)
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    // clan-scope: global -- the same character's clips, under the same gates as the page above.
    .where(and(eq(clips.accountId, accountId), profileClipGate(opts), profileVisible(viewer), isNotNull(clips.pinnedAt), opts.clanId != null ? eq(clips.clanId, opts.clanId) : undefined))
    .orderBy(desc(clips.pinnedAt))
    .limit(CLIP_PIN_MAX);
  const unknown = [...new Set(pinnedRows.map((r) => r.clanId).filter((c): c is number => c != null && !answers.has(c)))];
  for (const [id, a] of await profileAnswers(accountId, unknown, viewer)) answers.set(id, a);
  const pinned = await toFeedClips(pinnedRows, (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? NO_ACCESS, profileCtx(viewer));
  return { clips: page, next, pinned: await withStats(pinned) };
}

/** Views (lib/contentViews) and replay length on each clip of a list already gated for this viewer. */
async function withStats(list: FeedClip[]): Promise<FeedClip[]> {
  if (list.length === 0) return list;
  const ids = list.map((c) => c.id);
  const [views, lens] = await Promise.all([
    viewTotals('clip', ids).catch(() => new Map<number, number>()),
    db.select({ id: clipReplays.clipId, ticks: clipReplays.ticks }).from(clipReplays).where(inArray(clipReplays.clipId, ids)).catch(() => []),
  ]);
  const secs = new Map(lens.filter((l) => l.ticks != null && l.ticks > 0).map((l) => [l.id, Math.round(l.ticks! * 0.6)] as const));
  return list.map((c) => ({ ...c, views: views.get(c.id) ?? 0, ...(secs.has(c.id) ? { seconds: secs.get(c.id)! } : {}) }));
}

/**
 * A clip's own watch page (components/watch/ReplayWatch): the clip as the profile would draw it for this
 * viewer (same gates: publicClipFor, then the profile list's own checks), the streamer's ids for Follow,
 * and more of their clips under the same rules. Null when this viewer may not see it.
 */
export async function watchClipFor(id: number, viewer: ClipViewer | null): Promise<{ clip: FeedClip; accountId: number; userId: number; clanId: number | null; more: FeedClip[] } | null> {
  if (!(await publicClipFor(id, viewer))) return null;
  const [row] = await db
    .select(CLIP_COLUMNS)
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    // clan-scope: global -- one clip already gated by publicClipFor above.
    .where(eq(clips.id, id))
    .limit(1);
  if (!row) return null;
  const answers = row.clanId != null ? await profileAnswers(row.accountId, [row.clanId], viewer) : new Map<number, { viewable: boolean; insider: boolean; ownerHidden: boolean }>();
  const [clip] = await toFeedClips([row], (r) => (r.clanId != null ? answers.get(r.clanId) : undefined) ?? NO_ACCESS, profileCtx(viewer));
  if (!clip) return null;
  const page = await profileClipPage(row.accountId, viewer, { q: null, kind: null, before: null, sort: 'latest' }, { limit: 8 }).catch(() => null);
  return { clip, accountId: row.accountId, userId: row.userId, clanId: row.clanId, more: (page?.clips ?? []).filter((c) => c.id !== id).slice(0, 7) };
}

/** One of Anvil Reel's Clips rows (GET /api/reel/clips). */
export interface ReelClip {
  id: number;
  title: string;
  who: string;
  at: string;
  /** From its scene replay's ticks; null when it has none (an OBS clip alone). */
  seconds: number | null;
  kind: 'replay' | 'obs';
  /** A small JPEG still (GET /api/reel/clips/:id/thumb), when one is kept. */
  thumb: string | null;
  url: string;
}

/**
 * Anvil Reel's Clips tab: a page of clips, newest first, through the same gates as the clan feed and a
 * profile (toFeedClips: the clan readable by this viewer, the owner not hidden from them, no hidden
 * board, not removed or hidden). mine: the viewer's own; clan: the clans of the character they play;
 * explore: public clips only, asked as someone signed out (an open clan, and a clip cut from a live
 * stream only when that stream was public). A search reads the owner's name and the clip's own title,
 * never a caption (captions can name other players).
 */
export async function browseClips(
  scope: 'mine' | 'clan' | 'explore',
  viewer: (ClipViewer & { clanIds: readonly number[] }) | null,
  opts: { q: string; like: string; before: { ms: number; id: number } | null; limit: number },
): Promise<{ items: ReelClip[]; next: string | null }> {
  const asker: ClipViewer | null = scope === 'explore' ? null : viewer;
  const scopeWhere =
    scope === 'mine' && viewer?.userId != null
      ? // clan-scope: global -- the viewer's own clips; each clan's are then shown only where they may be read.
        and(eq(clips.userId, viewer.userId), profileVisible(viewer))
      : scope === 'clan' && viewer?.clanIds.length
        ? // clan-scope: the viewer's own clans -- clips posted to them.
          and(inArray(clips.clanId, [...viewer.clanIds]), NOT_HIDDEN, or(isNull(clips.visibility), inArray(clips.visibility, ['public', 'clan'])))
        : scope === 'explore'
          ? // clan-scope: global -- every clan's clips; only open clans' survive the gate below, asked as nobody.
            and(NOT_HIDDEN, or(isNull(clips.visibility), eq(clips.visibility, 'public')))
          : null;
  if (!scopeWhere) return { items: [], next: null };
  const access = new Map<number, { viewable: boolean; insider: boolean }>();
  const ownerHidden = new Map<string, boolean>();
  const out: { clip: FeedClip; saveMs: number }[] = [];
  let before = opts.before;
  const batch = opts.limit * 3;
  let exhausted = false;
  // A few batches at most: a page of a mostly-private history stops rather than reading it all.
  for (let round = 0; round < 4 && out.length <= opts.limit; round++) {
    const rows = await db
      .select(CLIP_COLUMNS)
      .from(clips)
      .innerJoin(accounts, eq(accounts.id, clips.accountId))
      .where(
        and(
          scopeWhere,
          // Kept clips are the player's own: never on a clan's list.
          scope === 'clan' ? PUBLIC_CLIP : PUBLIC_OR_KEPT,
          opts.q ? or(ilike(accounts.rsn, opts.like), ilike(clips.title, opts.like)) : undefined,
          before ? or(lt(clips.saveAt, new Date(before.ms)), and(eq(clips.saveAt, new Date(before.ms)), lt(clips.id, before.id))) : undefined,
        ),
      )
      .orderBy(desc(clips.saveAt), desc(clips.id))
      .limit(batch);
    for (const id of new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null && !access.has(c)))) {
      const a = await clanClipAccess(id, asker, { web: false });
      // Seated there with the character they play: inside it.
      access.set(id, { viewable: a.viewable, insider: a.insider || (a.viewable && asker != null && (viewer?.clanIds.includes(id) ?? false)) });
    }
    for (const r of rows) {
      const k = `${r.clanId}:${r.accountId}`;
      const a = r.clanId != null ? access.get(r.clanId) : undefined;
      if (r.clanId != null && a?.viewable && !ownerHidden.has(k)) ownerHidden.set(k, await characterHiddenFromViewer(r.clanId, r.accountId, a.insider));
    }
    const shown = await toFeedClips(
      rows,
      (r) => {
        const a = r.clanId != null ? access.get(r.clanId) : undefined;
        return a?.viewable ? { ...a, ownerHidden: ownerHidden.get(`${r.clanId}:${r.accountId}`) ?? true } : NO_ACCESS;
      },
      scope === 'mine' ? profileCtx(asker) : { where: 'feed', viewerUserId: asker?.userId ?? null, staffOf: new Set<number>() },
    );
    const at = new Map(rows.map((r) => [r.id, r.saveAt.getTime()]));
    out.push(...shown.map((clip) => ({ clip, saveMs: at.get(clip.id) ?? 0 })));
    if (rows.length < batch) {
      exhausted = true;
      break;
    }
    const last = rows[rows.length - 1];
    before = { ms: last.saveAt.getTime(), id: last.id };
  }
  const page = out.slice(0, opts.limit);
  const ids = page.map((p) => p.clip.id);
  const extra = ids.length
    ? await db
        .select({ id: clips.id, posterKey: clips.posterKey, ticks: clipReplays.ticks })
        .from(clips)
        .leftJoin(clipReplays, eq(clipReplays.clipId, clips.id))
        // clan-scope: global -- the clips already gated above, by id.
        .where(inArray(clips.id, ids))
    : [];
  const by = new Map(extra.map((e) => [e.id, e]));
  const items = page.map(({ clip }) => {
    const e = by.get(clip.id);
    return {
      id: clip.id,
      title: clip.title ?? clip.caption[0] ?? 'A clip',
      who: clip.rsn,
      at: clip.at,
      seconds: e?.ticks && e.ticks > 0 ? Math.round(e.ticks * 0.6) : null,
      kind: clip.obs ? ('obs' as const) : ('replay' as const),
      thumb: e?.posterKey ? `/api/reel/clips/${clip.id}/thumb` : null,
      url: `/replay/${clip.id}`,
    };
  });
  const lastShown = page[page.length - 1];
  // A full page: on from its last clip. Short of one with rows still unread: on from the last row read
  // (a page of hidden clips still moves on). Otherwise the end.
  const next = out.length > opts.limit && lastShown ? `${lastShown.saveMs}.${lastShown.clip.id}` : !exhausted && before ? `${before.ms}.${before.id}` : null;
  return { items, next };
}

export async function setClipTitle(id: number, title: string | null): Promise<void> {
  await db.update(clips).set({ title }).where(eq(clips.id, id));
}

/** Pin or unpin a clip on its character's profile. 'full': CLIP_PIN_MAX are pinned already. */
export async function setClipPinned(clip: Clip, pinned: boolean): Promise<'ok' | 'full'> {
  if (!pinned) {
    await db.update(clips).set({ pinnedAt: null }).where(eq(clips.id, clip.id));
    return 'ok';
  }
  if (clip.pinnedAt) return 'ok';
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(clips)
    // clan-scope: global -- one character's own pins.
    .where(and(eq(clips.accountId, clip.accountId), isNotNull(clips.pinnedAt), isNull(clips.removedAt)));
  if (n >= CLIP_PIN_MAX) return 'full';
  await db.update(clips).set({ pinnedAt: new Date() }).where(eq(clips.id, clip.id));
  return 'ok';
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
    .where(and(eq(clips.id, id), PUBLIC_OR_KEPT, profileVisible(viewer)))
    .limit(1);
  const clip = row?.clip;
  if (!clip) return null;
  if (isKeptClip(clip)) {
    // The player's own: no clan gate. Hidden is already out above unless the viewer is the owner.
    const moments = parseClipMoments(clip.moments);
    const hidden = await hiddenBoardsAmong(clipEventIds(moments));
    const mine = viewer?.userId != null && clip.userId === viewer.userId;
    return clipShown({ clip, clanViewable: true, ownerHidden: false, clanBanned: false, hiddenBoard: clipOnHiddenBoard(moments, hidden), kept: { removed: clip.removedAt != null, hidden: clip.hiddenAt != null, viewerIsOwner: mine } }) ? clip : null;
  }
  if (clip.clanId == null) return null;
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
// webhook that posted it, which hands back a fresh link. That link is kept ~20 hours per clip, so a
// busy feed (or a page of seeks) reads each message about once a day, not once per viewer.
//
// Two copies (lib/clipArchive): the clan's or personal one first, then Anvil's archive copy. A clip
// is gone only when both are.

const FRESH_MS = FRESH_LINK_MS;
const FRESH_MAX = 2000;
/** Least recently used first: a hit moves to the end, the front goes when full. */
const fresh = new Map<number, { url: string; poster: string | null; until: number }>();

/**
 * A posted clip's fresh links: the video, and a still of it from Discord's media proxy (the same
 * message read gives both: the attachment's `proxy_url`). Null when it is no longer on Discord.
 * Ask only after the viewer's check.
 */
/** How long a signed link to a kept clip video or poster works. */
export const CLIP_LINK_TTL_S = 600;

/**
 * The site's own copy (drizzle/0335), kept in the PRIVATE clips bucket (S3_CLIPS_BUCKET, no public
 * domain), as short-lived signed links (lib/storage presignedGet), never a public URL: every play
 * passes the viewer's check first (publicClipFor, or the owner's locker route),
 * so hiding, deleting, a ban or a lost seat shuts the video off within CLIP_LINK_TTL_S, with no CDN
 * copy to outlive it. Range requests work on the signed link. 'expired': the quota took it. Null: the
 * site never kept this one (older clips), so Discord is asked.
 */
export async function storedClipMedia(clip: Pick<Clip, 'videoKey' | 'posterKey' | 'videoExpiredAt'>): Promise<{ url: string; poster: string | null } | 'expired' | null> {
  // The PRIVATE clips bucket (lib/storage clipsBucket): no public domain serves its keys.
  const bucket = clip.videoKey ? clipsBucket() : null;
  if (clip.videoKey && bucket) {
    const [url, poster] = await Promise.all([
      presignedGet(clip.videoKey, CLIP_LINK_TTL_S, bucket),
      clip.posterKey ? presignedGet(clip.posterKey, CLIP_LINK_TTL_S, bucket) : null,
    ]);
    return { url, poster };
  }
  return clip.videoExpiredAt ? 'expired' : null;
}

export async function freshClipMedia(clip: Clip, now = Date.now()): Promise<{ url: string; poster: string | null } | null> {
  const r = await clipMedia(clip, now);
  return r.state === 'ok' ? r.media : null;
}

type CopyRead = { state: 'ok'; message: PostedWebhookMessage; filename: string | null } | { state: 'gone' | 'error' };

async function readCopy(clip: Clip, kind: CopyKind): Promise<CopyRead> {
  if (kind === 'archive') {
    const r = await readArchiveCopy(clip);
    return r.state === 'ok' ? { ...r, filename: clip.archiveFilename } : r;
  }
  const hook = clip.messageId ? await clipWebhookUrl(clip) : null;
  // The webhook it posted through is no longer set anywhere: nothing can read that message again.
  if (!hook || !clip.messageId) return { state: 'gone' };
  const r = await readWebhookMessage(hook, clip.messageId);
  return r.state === 'ok' ? { ...r, filename: clip.filename } : r;
}

/**
 * freshClipMedia, saying why there is none: 'gone' (every copy's message or webhook is no more, and
 * the clip has just been marked removed) or 'error' (Discord couldn't answer; nothing changes).
 */
export async function clipMedia(
  clip: Clip,
  now = Date.now(),
): Promise<{ state: 'ok'; media: { url: string; poster: string | null } } | { state: 'gone' | 'error' | 'expired' }> {
  const stored = await storedClipMedia(clip);
  if (stored === 'expired') return { state: 'expired' };
  if (stored) return { state: 'ok', media: stored };
  // Posted with its replay video rather than an OBS clip (lib/clipRenders): the site's own copy is the
  // clip. Not drawn yet (or not kept): try again later, never "gone" (its message may not have it yet).
  if (clip.postVia === 'render') {
    const r = await renderMedia(clip.id);
    return r ? { state: 'ok', media: r } : { state: 'error' };
  }
  const hit = fresh.get(clip.id);
  if (hit && hit.until > now) {
    fresh.delete(clip.id);
    fresh.set(clip.id, hit);
    return { state: 'ok', media: hit };
  }
  fresh.delete(clip.id);
  const states: CopyState[] = [];
  for (const kind of clipCopies(clip)) {
    const read = await readCopy(clip, kind);
    if (read.state !== 'ok') {
      states.push(read.state);
      continue;
    }
    const attachment = read.message.attachments?.find((a) => a.filename === read.filename) ?? read.message.attachments?.[0];
    // The message is there but its video isn't (edited away): that copy is as good as gone.
    if (!attachment?.url) {
      states.push('gone');
      continue;
    }
    while (fresh.size >= FRESH_MAX) fresh.delete(fresh.keys().next().value!);
    const entry = { url: attachment.url, poster: clipPosterUrl(attachment.proxy_url), until: now + FRESH_MS };
    fresh.set(clip.id, entry);
    return { state: 'ok', media: entry };
  }
  const outcome = copiesOutcome(states);
  if (outcome === 'gone' && states.length > 0) await markClipRemoved(clip.id, 'every-copy-gone');
  return { state: outcome === 'ok' ? 'error' : outcome };
}

/** Out of every list for good (it still counts toward its owner's clip limit: the post happened). */
export async function markClipRemoved(id: number, why: string): Promise<void> {
  fresh.delete(id);
  await db.update(clips).set({ removedAt: new Date() }).where(and(eq(clips.id, id), isNull(clips.removedAt)));
  log.info('clips.removed', { id, why });
}

/** A playable link for a posted clip (freshClipMedia's video), or null when it is no longer on Discord. */
export async function freshClipUrl(clip: Clip, now = Date.now()): Promise<string | null> {
  return (await freshClipMedia(clip, now))?.url ?? null;
}

// ── Hide, show, delete (drizzle/0311) ────────────────────────────────────────────────────────────

/** A posted clan clip, or a kept one, by id, not removed: what the card's menu acts on. */
export async function clipForAction(id: number): Promise<Clip | null> {
  // clan-scope: global -- one clip by id; who may act on it is checked by the caller.
  const clip = await db.query.clips.findFirst({ where: and(eq(clips.id, id), inArray(clips.status, ['posted', 'kept']), isNull(clips.removedAt)) });
  return clip ?? null;
}

export async function setClipHidden(id: number, hidden: boolean): Promise<void> {
  await db.update(clips).set({ hiddenAt: hidden ? new Date() : null }).where(eq(clips.id, id));
}

/**
 * The clan's staff hide (or show again) a clip. Hiding also deletes its archive copy (lib/clipArchive)
 * and forgets it, so site moderation can't be undone by the archive: a hidden clip never falls back to
 * it (lib/clipArchiveRules clipCopies) and is never copied there again while hidden. The clan's own
 * copy stays, so "show" still works. 'error': hidden, but Discord didn't delete the archive copy.
 */
export async function setClipClanHidden(id: number, hidden: boolean, byUserId: number): Promise<'ok' | 'error'> {
  await db
    .update(clips)
    .set(hidden ? { clanHiddenAt: new Date(), clanHiddenBy: byUserId } : { clanHiddenAt: null, clanHiddenBy: null })
    .where(eq(clips.id, id));
  fresh.delete(id);
  if (!hidden) return 'ok';
  const clip = await db.query.clips.findFirst({ where: eq(clips.id, id) });
  if (!clip?.archiveMessageId) return 'ok';
  if ((await deleteArchiveCopy(clip)) === 'error') return 'error';
  await db
    .update(clips)
    .set({ archiveMessageId: null, archiveWebhookId: null, archiveChannelId: null, archiveAttachmentId: null, archiveFilename: null })
    .where(eq(clips.id, id));
  return 'ok';
}

/**
 * Delete both of the clip's Discord messages (its clan or personal copy through the webhook that
 * posted it, then the archive copy), then mark it removed and forget the references. 'unreachable':
 * no copy's webhook is known any more, so nothing could be deleted from here; the clip is still
 * removed from Anvil. 'error': Discord refused or didn't answer; nothing changes, and a second try
 * is safe (a message already gone counts as deleted).
 */
export async function deleteClip(clip: Clip): Promise<'deleted' | 'unreachable' | 'error'> {
  const hook = clip.messageId ? await clipWebhookUrl(clip) : null;
  // The site's own copy goes first: it is ours to delete whatever Discord says.
  await dropClipVideo(clip, { expired: false });
  let reached = false;
  if (hook && clip.messageId) {
    if ((await deleteWebhookMessageState(hook, clip.messageId)) === 'error') return 'error';
    reached = true;
  }
  const archive = await deleteArchiveCopy(clip);
  if (archive === 'error') return 'error';
  if (archive === 'deleted') reached = true;
  await markClipRemoved(clip.id, reached ? 'owner-delete' : 'owner-delete-unreachable');
  await db
    .update(clips)
    .set({ messageId: null, webhookId: null, archiveMessageId: null, archiveWebhookId: null, archiveChannelId: null, archiveAttachmentId: null })
    .where(eq(clips.id, clip.id));
  return reached ? 'deleted' : 'unreachable';
}

// ── The sweep ────────────────────────────────────────────────────────────────────────────────────

let sweeping = false;
let lastSweep = 0;

/**
 * Re-ask Discord about posted clips not checked in CLIP_RECHECK_MS, a small batch at most once an hour
 * per process, spaced out. A clip whose message is gone is marked removed; a Discord error changes
 * nothing (the clip is asked again next run). Detached from the lifecycle tick: never holds it up.
 */
export async function runClipSweep(nowMs: number = Date.now()): Promise<{ checked: number; removed: number }> {
  if (sweeping || nowMs - lastSweep < 60 * 60_000) return { checked: 0, removed: 0 };
  sweeping = true;
  lastSweep = nowMs;
  let checked = 0;
  let removed = 0;
  try {
    const due = await db
      .select()
      .from(clips)
      // clan-scope: global -- the platform's own upkeep of posted clips, by age of the last check.
      .where(
        and(
          eq(clips.status, 'posted'),
          isNull(clips.removedAt),
          isNotNull(clips.messageId),
          // The site keeps (or kept) its video: it plays from there, whatever happens on Discord.
          isNull(clips.videoKey),
          // Posted with its replay video (lib/clipRenders): the site's copy too, and the message may not have it yet.
          or(isNull(clips.postVia), ne(clips.postVia, 'render')),
          isNull(clips.videoExpiredAt),
          or(isNull(clips.checkedAt), lt(clips.checkedAt, new Date(nowMs - CLIP_RECHECK_MS))),
        ),
      )
      .orderBy(sql`${clips.checkedAt} asc nulls first`, asc(clips.id))
      .limit(CLIP_SWEEP_BATCH);
    for (const clip of due) {
      const r = await clipMedia(clip, Date.now());
      checked++;
      if (r.state === 'gone') removed++;
      if (r.state !== 'error') await db.update(clips).set({ checkedAt: new Date() }).where(eq(clips.id, clip.id));
      await new Promise((res) => setTimeout(res, CLIP_SWEEP_GAP_MS));
    }
  } finally {
    sweeping = false;
  }
  if (checked) log.info('clips.sweep', { checked, removed });
  return { checked, removed };
}
