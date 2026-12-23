import { isGoalsHost } from '@/lib/goalBoardRules';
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
import { mapRuleTileIds } from '@/lib/rulesTileIds';
import { insertTileCopies } from '@/lib/tileCopy';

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
      // How teams are made: without these a Solo board's copy waited for the host to draft it, and a
      // clan against clan one lost its team per clan. The clans themselves are invited again.
      teamFormation: source.teamFormation,
      teamPlacement: source.teamPlacement,
      teamCount: source.teamCount,
      teamCap: source.teamCap,
      cashPolicy: source.cashPolicy,
      ...(source.teamFormation === 'per_clan' ? { visibility: source.visibility } : {}),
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
    const newIdOf = await insertTileCopies(db, sourceTiles, created.id);
    // A territory war's regions and pools name tiles by id: point them at the copies.
    const rules = mapRuleTileIds(source.rules, (tileId) => newIdOf.get(tileId));
    if (rules !== source.rules) await db.update(events).set({ rules }).where(eq(events.id, created.id));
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
