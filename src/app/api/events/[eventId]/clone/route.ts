import { parsePlaces } from '@/lib/competeRules';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { encodePlaces } from '@/lib/challengePrizes';
import { NextResponse } from 'next/server';
import { eventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { requireClan } from '@/lib/clanContext';
import { events, tiles, surveyQuestions } from '@/db/schema';
import { eq, asc } from 'drizzle-orm';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { meteredPlan } from '@/lib/creatorPlans';
import { PlanLimitError } from '@/lib/creatorPlansDb';
import { newInviteToken, withHostEventSlot } from '@/lib/friendEvents';
import { isFriendsHost } from '@/lib/friendEventRules';
import { track } from '@/lib/analytics';
import { refusePractice } from '@/lib/practiceGuard';

// Clone an event: copy its configuration, full tile board, and survey questions into a brand-new
// event, resetting everything run-specific — no teams/players/completions/submissions/sign-ups, no
// dates, draft back to 'none', tiles hidden again, per-tile reveal state cleared. For "run last
// month's bingo again" without going through save-as-template + create-from-template.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  // A real person runs the board; a system seat (no real user id) leaves it to the clan owner.
  const me = await verifyUser();
  const creatorId = me && me.userId > 0 ? me.userId : null;

  const { eventId } = await params;
  const sourceId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, sourceId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!Number.isFinite(sourceId)) {
    return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  }

  const source = await db.query.events.findFirst({ where: eq(events.id, sourceId) });
  if (!source) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  const clan = await requireClan();
  // A goals board is made by lib/goalBoards (one player, its character, the board cap), never copied here.
  if (isGoalsHost(clan)) return NextResponse.json({ error: 'A goals board has one player, its character, and is made from /goals.' }, { status: 400 });
  // A creator space on Free or Bronze runs one event at a time (lib/creatorPlans): a copy has no dates,
  // so it is live from the moment it exists — counted and inserted under the space's lock. A no-op
  // until FREEMIUM_ENFORCED is on; an ordinary clan is unchanged.
  let created: { id: number };
  try {
    [created] = await withHostEventSlot(clan, { clanId: clan.id, clanPlan: meteredPlan(clan) }, (tx) => tx
    .insert(events)
    .values({
      clanId: clan.id,
      // Whoever copies it runs the copy (lib/boardOwner); the fairness switch carries over.
      ownerUserId: creatorId,
      ownerOnly: source.ownerOnly,
      name: `${source.name} (copy)`,
      boardSize: source.boardSize,
      boardCols: source.boardCols,
      scoringMode: source.scoringMode,
      format: source.format,
      // Money/sign-up configuration carries over; the WINDOW does not (all deadlines cleared below
      // with the other dates), so the clone can't accidentally open sign-ups the moment it exists.
      signupFee: source.signupFee,
      guestSignupFee: source.guestSignupFee,
      addedPrizePool: source.addedPrizePool,
      maxAccountsPerPerson: source.maxAccountsPerPerson,
      accountSlotMode: source.accountSlotMode,
      feeMode: source.feeMode,
      placementPrizes: source.placementPrizes,
      // Game rules (reveal policy, scoring modifiers) are config, not run state — per-tile reveal
      // STATE lives on the tiles and is reset in the copy below.
      rules: source.rules,
      // The look carries over too. The copy points at the same uploaded files, which is why deleting
      // an event never deletes its icon or banner.
      iconUrl: source.iconUrl,
      bannerUrl: source.bannerUrl,
      bannerPosition: source.bannerPosition,
      // Everything run-specific starts fresh: no dates, draft idle, tiles hidden for private authoring.
      startDate: null,
      endDate: null,
      tilesRevealAt: null,
      signupOpensAt: null,
      signupDeadline: null,
      paymentDeadline: null,
      captainSelectionDeadline: null,
      draftStatus: 'none',
      tilesRevealed: 0,
      // A friends host's copy is private like every board it has, with a link of its own.
      ...(isFriendsHost(clan) ? { visibility: 'invited', entry: 'open', advertised: false, inviteToken: newInviteToken() } : {}),
    })
    .returning({ id: events.id }));
  } catch (e) {
    if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'plan' }, { status: 403 });
    throw e;
  }

  const sourceTiles = await db
    .select()
    .from(tiles)
    .where(eq(tiles.eventId, sourceId))
    .orderBy(asc(tiles.position));
  if (sourceTiles.length > 0) {
    const copyOf = (t: (typeof sourceTiles)[number]) => ({
        eventId: created.id,
        position: t.position,
        label: t.label,
        icon: t.icon,
        description: t.description,
        tileType: t.tileType,
        requiredAmount: t.requiredAmount,
        trackedStat: t.trackedStat,
        statType: t.statType,
        statGoal: t.statGoal,
        trackingMode: t.trackingMode,
        optional: t.optional,
        lottery: t.lottery,
        autoTrackDisabled: t.autoTrackDisabled,
        trackedItemIds: t.trackedItemIds,
        itemRequirements: t.itemRequirements,
        groupMode: t.groupMode,
        setsRequired: t.setsRequired,
        countMode: t.countMode,
        perKillCap: t.perKillCap,
        // Combos (lib/combo): the rule rides the parent; parts are re-pointed at the new parent below.
        comboRule: t.comboRule,
        // A race tile's easier option (lib/raceEase) stays one on the copy.
        easeLevel: t.easeLevel,
        capBy: t.capBy,
        coopCredit: t.coopCredit,
        coopMinMembers: t.coopMinMembers,
        acceptedSources: t.acceptedSources,
        sourceNpcs: t.sourceNpcs,
        targetNpcs: t.targetNpcs,
        timedActivity: t.timedActivity,
        timeThresholdSeconds: t.timeThresholdSeconds,
        partySize: t.partySize,
        minRaidLevel: t.minRaidLevel,
        partyTeamOnly: t.partyTeamOnly,
        conditions: t.conditions,
        compete: t.compete,
        scoring: t.scoring,
        // Points by place only: a coin prize is set and held again on the new board (lib/challengePrizes).
        places: encodePlaces(parsePlaces(t.places), null),
        firstOnly: t.firstOnly,
        pvpMinLootValue: t.pvpMinLootValue,
        category: t.category,
        region: t.region,
        points: t.points,
        effortConfig: t.effortConfig,
        // Reveal STATE is per-run: planned times from the old run make no sense on a new
        // schedule, and revealedAt/closedAt are stamps the reveal engine sets live.
        revealAt: null,
        revealedAt: null,
        closedAt: null,
        // The race route (lib/raceRoutes): the step copies; links are re-pointed at the copies below.
        raceStep: t.raceStep,
        raceNext: null,
      });
    // Board tiles first, then each combo's parts pointed at the copy of their parent.
    const board = sourceTiles.filter((t) => t.parentTileId == null);
    const parts = sourceTiles.filter((t) => t.parentTileId != null);
    const inserted = await db.insert(tiles).values(board.map(copyOf)).returning({ id: tiles.id });
    const newIdOf = new Map(board.map((t, i) => [t.id, inserted[i].id]));
    for (const t of board) {
      const links = Array.isArray(t.raceNext) ? t.raceNext.map((id) => newIdOf.get(id)).filter((id): id is number => id != null) : null;
      if (links && links.length) await db.update(tiles).set({ raceNext: links }).where(eq(tiles.id, newIdOf.get(t.id)!));
    }
    const partRows = parts
      .filter((p) => newIdOf.has(p.parentTileId!))
      .map((p) => ({ ...copyOf(p), parentTileId: newIdOf.get(p.parentTileId!)! }));
    if (partRows.length > 0) await db.insert(tiles).values(partRows);
  }

  const sourceQuestions = await db
    .select()
    .from(surveyQuestions)
    .where(eq(surveyQuestions.eventId, sourceId))
    .orderBy(asc(surveyQuestions.position));
  if (sourceQuestions.length > 0) {
    await db.insert(surveyQuestions).values(
      // Unscoped on purpose: cloning a board copies BOTH its forms. Carrying the stage is what
      // keeps them apart on the copy — without it every sign-up question would become a post-event
      // one, silently, on the clone.
      sourceQuestions.map((q) => ({
        eventId: created.id,
        stage: q.stage,
        position: q.position,
        type: q.type,
        prompt: q.prompt,
        options: q.options,
        required: q.required,
      })),
    );
  }

  track('event.cloned', { clanId: clan.id, props: { tiles: sourceTiles.length } });
  return NextResponse.json({ id: created.id, tiles: sourceTiles.length, surveyQuestions: sourceQuestions.length });
}
