import { MAX_BOARD_TILES, gridDims, gridLabel, storedBoardCols, validateGrid } from '@/lib/gridDims';
import { eventTypeRefusal } from '@/lib/eventTypeRollout';
import { formatKeyForBoard } from '@/lib/eventTypeRolloutRules';
import { notPractice } from '@/lib/practiceScope';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { NextResponse } from 'next/server';
import { MAX_ACCOUNTS_CAP, validAccountLimit } from '@/lib/accountCap';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { requireClan } from '@/lib/clanContext';
import { eventPresets, events, tiles } from '@/db/schema';
import { verifyEventCreator } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { isLiveEvent, meteredPlan } from '@/lib/creatorPlans';
import { PlanLimitError } from '@/lib/creatorPlansDb';
import { newInviteToken, withHostEventSlot } from '@/lib/friendEvents';
import { friendsInvitePath, isFriendsHost } from '@/lib/friendEventRules';
import { mergeEventRulesPatch, validateEventRules } from '@/lib/eventRules';
import { modeKeyFor } from '@/lib/eventModes';
import { mapRuleTileIds } from '@/lib/rulesTileIds';
import { insertTileCopies, parseTileSnapshot } from '@/lib/tileCopy';
import { isTeamFormation } from '@/lib/teamFormation';
import { DEFAULT_NEW_EVENT_PLACEMENT, isTeamPlacement, normaliseTeamCap, normaliseTeamCount } from '@/lib/teamPlacement';
import { isVisibility } from '@/lib/eventVisibility';
import { track } from '@/lib/analytics';
import { defaultAdvertisedForClan } from '@/lib/eventsDirectoryDb';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';

const CASH_POLICIES = ['host-holds', 'each-settles', 'clans-collect-host-pays'] as const;

export async function GET() {
  const clan = await requireClan();
  const allEvents = await db
    .select()
    .from(events)
    // Never a practice board (lib/practice).
    .where(and(eq(events.clanId, clan.id), notPractice()))
    .orderBy(desc(events.createdAt));
  // A friends event's invite link is the only key to it (lib/friendEvents): never in a list.
  return NextResponse.json(allEvents.map(({ inviteToken: _token, ...e }) => e));
}

export async function POST(request: Request) {
  const me = await verifyEventCreator();
  if (!me) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  // A real person runs the board; a system seat (no real user id) leaves it to the clan owner.
  // So does someone who may create but is not an admin: an organizer can hide the tiles from the rest of the
  // staff, and organizing only ever goes to admins (lib/boardOwner boardOwnerCandidates).
  const creatorId = me.userId > 0 && atLeast(me.role, 'admin') ? me.userId : null;

  const { name, boardSize, boardCols, tileLabels, tileIcons, scoringMode, format, maxAccountsPerPerson, accountSlotMode, feeMode, rules, startDate, endDate, teamFormation, cashPolicy, visibility, teamPlacement, teamCount, teamCap, presetId, useTemplateTiles } = await request.json();

  if (!name || !boardSize) {
    return NextResponse.json({ error: 'Name and boardSize are required' }, { status: 400 });
  }

  // Multi-clan knobs — all optional, defaulting to a single-clan drafted event exactly as before.
  //   teamFormation 'per_clan' makes each clan a team (the co-host shape); 'draft' is the default.
  //   cashPolicy / visibility only mean anything alongside per_clan, but are validated regardless.
  if (teamFormation !== undefined && !isTeamFormation(teamFormation)) {
    return NextResponse.json({ error: "teamFormation must be 'draft' or 'per_clan'" }, { status: 400 });
  }
  if (cashPolicy !== undefined && !(CASH_POLICIES as readonly string[]).includes(cashPolicy)) {
    return NextResponse.json({ error: 'Unknown cash policy' }, { status: 400 });
  }
  if (visibility !== undefined && !isVisibility(visibility)) {
    return NextResponse.json({ error: "visibility must be 'clan', 'invited' or 'public'" }, { status: 400 });
  }
  const resolvedFormation = isTeamFormation(teamFormation) ? teamFormation : 'draft';
  // One team per clan is a co-hosted board; a creator space has no clan to field (lib/creatorSpaces).
  // Bringing other clans in, or opening a board past this one, speaks for the clan: admins only.
  if (!atLeast(me.role, 'admin') && (resolvedFormation === 'per_clan' || (isVisibility(visibility) && visibility !== 'clan'))) {
    return NextResponse.json({ error: 'Only an admin can run an event with other clans. Create it for your own clan, or ask one of them.' }, { status: 403 });
  }
  if (resolvedFormation === 'per_clan') {
    const refused = await refuseForCreatorSpace();
    if (refused) return refused;
  }
  const resolvedCashPolicy = (CASH_POLICIES as readonly string[]).includes(cashPolicy) ? cashPolicy : 'host-holds';
  // A per-clan event is a cross-clan event by nature, so it defaults to 'invited' — the host and the
  // clans it invites, not the whole platform — unless the caller says otherwise.
  const resolvedVisibility = isVisibility(visibility) ? visibility : resolvedFormation === 'per_clan' ? 'invited' : 'clan';

  // Team placement (lib/teamPlacement): where a sign-up lands. A new team board defaults to
  // auto-balance; a per-clan board places by clan and keeps the pool ('draft'). A ladder is a personal
  // leaderboard: each sign-up gets a spot of their own, or nothing they do could score.
  if (teamPlacement !== undefined && !isTeamPlacement(teamPlacement)) {
    return NextResponse.json({ error: "teamPlacement must be 'auto', 'pick', 'draft' or 'solo'" }, { status: 400 });
  }
  const resolvedTeamCount = normaliseTeamCount(teamCount);
  if (resolvedTeamCount === 'invalid') {
    return NextResponse.json({ error: 'Number of teams must be a whole number from 2 to 50' }, { status: 400 });
  }
  const resolvedTeamCap = normaliseTeamCap(teamCap);
  if (resolvedTeamCap === 'invalid') {
    return NextResponse.json({ error: 'Players per team must be a whole number from 1 to 1000, or blank' }, { status: 400 });
  }

  if (format !== undefined && format !== 'bingo' && format !== 'tilerace' && format !== 'ladder') {
    return NextResponse.json({ error: "format must be 'bingo', 'tilerace' or 'ladder'" }, { status: 400 });
  }
  const resolvedFormat = format === 'tilerace' ? 'tilerace' : format === 'ladder' ? 'ladder' : 'bingo';
  const resolvedPlacement =
    resolvedFormation === 'per_clan'
      ? 'draft'
      : isTeamPlacement(teamPlacement)
        ? teamPlacement
        : resolvedFormat === 'ladder'
          ? 'solo'
          : DEFAULT_NEW_EVENT_PLACEMENT;

  if (scoringMode !== undefined && scoringMode !== 'tiles' && scoringMode !== 'points') {
    return NextResponse.json({ error: "scoringMode must be 'tiles' or 'points'" }, { status: 400 });
  }
  // A tile race is always scored by furthest tile reached; a ladder is always a points-scored task
  // list. Point-weighting otherwise applies to the bingo format only, so force accordingly.
  const resolvedScoringMode =
    resolvedFormat === 'tilerace' ? 'tiles' : resolvedFormat === 'ladder' ? 'points' : scoringMode === 'points' ? 'points' : 'tiles';

  // Multi-account enrollment knobs — all optional; the defaults reproduce one-account-per-person.
  let resolvedMaxAccounts = 1;
  if (maxAccountsPerPerson !== undefined) {
    if (!validAccountLimit(maxAccountsPerPerson)) {
      return NextResponse.json({ error: `maxAccountsPerPerson must be an integer from 1 to ${MAX_ACCOUNTS_CAP}, or 0 for no limit` }, { status: 400 });
    }
    resolvedMaxAccounts = maxAccountsPerPerson;
  }
  if (accountSlotMode !== undefined && accountSlotMode !== 'per-person' && accountSlotMode !== 'per-account') {
    return NextResponse.json({ error: "accountSlotMode must be 'per-person' or 'per-account'" }, { status: 400 });
  }
  if (feeMode !== undefined && feeMode !== 'per-person' && feeMode !== 'per-account') {
    return NextResponse.json({ error: "feeMode must be 'per-person' or 'per-account'" }, { status: 400 });
  }
  const resolvedAccountSlotMode = accountSlotMode === 'per-account' ? 'per-account' : 'per-person';
  const resolvedFeeMode = feeMode === 'per-account' ? 'per-account' : 'per-person';

  // Per-event game rules (reveal policy + scoring modifiers — lib/eventRules). Validated and
  // canonicalised; all-defaults stores NULL so classic events stay exactly as before. Reveal
  // policies ride on the points list shape, not the fixed N×N grid or the sequential race.
  // Started from a saved template: its rules come first, and what the form chose goes over them.
  const template = Number.isInteger(presetId)
    ? (await db.select().from(eventPresets).where(and(eq(eventPresets.id, presetId), eq(eventPresets.clanId, (await requireClan()).id))).limit(1))[0]
    : undefined;
  if (presetId != null && !template) return NextResponse.json({ error: 'That template is gone. Pick another, or start from a blank board.' }, { status: 404 });
  const rulesResult = validateEventRules(template?.rules ? mergeEventRulesPatch(template.rules, rules ?? {}) : rules);
  if ('error' in rulesResult) {
    return NextResponse.json({ error: rulesResult.error }, { status: 400 });
  }
  const resolvedRules = rulesResult.rules;
  if (resolvedRules && JSON.parse(resolvedRules).revealPolicy !== 'all') {
    // Reveal policies (incl. the ladder's rotation) ride the points-scored task-list shape — the
    // points bingo board or the ladder. Not the fixed N×N grid or the sequential race.
    const allowsReveal = (resolvedFormat === 'bingo' && resolvedScoringMode === 'points') || resolvedFormat === 'ladder';
    if (!allowsReveal) {
      return NextResponse.json(
        { error: 'Reveal policies require the points-scored bingo or ladder format.' },
        { status: 400 },
      );
    }
  }

  if (!Number.isInteger(boardSize) || boardSize < 1) {
    return NextResponse.json({ error: 'boardSize must be a positive integer' }, { status: 400 });
  }

  // A schedule at creation time. Optional — an event with no dates is a legitimate draft, and the
  // one that stays undated is exactly what the events list calls out as still being set up. Both
  // are ISO UTC strings, like every other date column.
  const parseWhen = (value: unknown, field: string): string | null | { error: string } => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
      return { error: `${field} must be a date` };
    }
    return new Date(value).toISOString();
  };
  const resolvedStart = parseWhen(startDate, 'startDate');
  if (resolvedStart && typeof resolvedStart === 'object') {
    return NextResponse.json({ error: resolvedStart.error }, { status: 400 });
  }
  const resolvedEnd = parseWhen(endDate, 'endDate');
  if (resolvedEnd && typeof resolvedEnd === 'object') {
    return NextResponse.json({ error: resolvedEnd.error }, { status: 400 });
  }
  if (resolvedStart && resolvedEnd && Date.parse(resolvedEnd) <= Date.parse(resolvedStart)) {
    return NextResponse.json({ error: 'The end has to come after the start.' }, { status: 400 });
  }

  // Three event shapes, all keyed off (format, scoringMode):
  //   • Classic bingo  (bingo + tiles)  → a grid: boardSize is the ROW count, optional boardCols the
  //     column count (absent = square), tiles = cols × rows (lib/gridDims).
  //   • Point Hunt  (bingo + points) → an arbitrary-length task list, boardSize IS the tile count.
  //   • Tile race      (tilerace)       → a linear track, boardSize IS the tile count.
  // Every shape is capped at MAX_BOARD_TILES tiles.
  const isClassicGrid = resolvedFormat === 'bingo' && resolvedScoringMode === 'tiles';
  let storedCols: number | null = null;
  let expectedTiles: number;
  if (isClassicGrid) {
    const grid = validateGrid(boardSize, boardCols);
    if (!grid.ok) return NextResponse.json({ error: grid.error }, { status: 400 });
    storedCols = storedBoardCols(grid.dims.cols, grid.dims.rows);
    expectedTiles = grid.dims.cols * grid.dims.rows;
  } else {
    if (boardSize > MAX_BOARD_TILES) {
      return NextResponse.json({ error: `Events are capped at ${MAX_BOARD_TILES} tiles.` }, { status: 400 });
    }
    expectedTiles = boardSize;
  }
  // tileLabels is optional — when omitted (the "blank create" path) we generate
  // placeholder labels and the user fills tiles in via the per-tile editor / CSV import.
  // A template's own tiles are written whole (lib/tileCopy), so there are no labels to check.
  const templateTiles = useTemplateTiles === true ? parseTileSnapshot(template?.board) : null;
  let resolvedLabels: string[];
  if (templateTiles) {
    resolvedLabels = templateTiles.filter((t) => t.parentTileId == null).map((t) => t.label);
  } else if (Array.isArray(tileLabels) && tileLabels.length > 0) {
    if (tileLabels.length !== expectedTiles) {
      const shape = isClassicGrid
        ? `${gridLabel(gridDims({ boardSize, boardCols: storedCols }))} grid`
        : resolvedFormat === 'tilerace'
          ? `${boardSize}-tile race`
          : `${boardSize}-tile Point Hunt board`;
      return NextResponse.json(
        { error: `Expected ${expectedTiles} tiles for a ${shape}, got ${tileLabels.length}` },
        { status: 400 },
      );
    }
    resolvedLabels = tileLabels;
  } else {
    resolvedLabels = Array.from({ length: expectedTiles }, (_, i) => `Tile ${i + 1}`);
  }

  const icons: (string | null)[] = Array.isArray(tileIcons) ? tileIcons : [];

  // Wrap the event + tiles inserts in a transaction so a partial failure can't
  // leave an event row with zero tiles (which then can't be edited from the
  // detail page because there's nothing to render). A previous schema drift on
  // the `tiles.accepted_sources` column produced exactly that orphan state for
  // event #8 — recoverable only via a manual backfill.
  const clan = await requireClan();
  // An event type staff are still trying on a few clans (lib/eventTypeRollout).
  const refused = await eventTypeRefusal(formatKeyForBoard({ format, scoringMode, rules: resolvedRules, teamPlacement }), clan.id);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  // A goals host's boards are made by lib/goalBoards (one player, its character), never here.
  if (isGoalsHost(clan)) return NextResponse.json({ error: 'A goals board has one player, its character, and is made from /goals.' }, { status: 400 });
  // A creator space that advertises itself on Anvil starts its new events advertised too
  // (anvilosrs.com/events). Only a starting position: the host flips it per event in settings.
  // A FRIENDS host (lib/friendEventRules) makes private boards only: invited-only, never advertised,
  // open to whoever holds the invite link — whatever the request asked for.
  const friends = isFriendsHost(clan);
  const advertised = friends ? false : await defaultAdvertisedForClan(clan);
  // A creator space on Free or Bronze runs one event at a time (lib/creatorPlans): counted and
  // inserted under the space's lock, so two creates at once cannot both pass. A no-op until
  // FREEMIUM_ENFORCED is on; an ordinary clan is unchanged (meteredPlan is null for it).
  const live = isLiveEvent({ startDate: resolvedStart as string | null, endDate: resolvedEnd as string | null, forceEndedAt: null });
  let event: typeof events.$inferSelect;
  try {
    // A friends host is judged by its owner's Supporter tier instead (lib/friendEvents withHostEventSlot):
    // a tier to create at all, its live limit, and the seats its overlapping events hold at once.
    event = await withHostEventSlot(clan, { clanId: clan.id, clanPlan: live ? meteredPlan(clan) : null }, async (tx) => {
    const [created] = await tx.insert(events).values({
      clanId: clan.id,
      // The admin who made it organizes it (lib/boardOwner).
      ownerUserId: creatorId,
      name, boardSize, boardCols: storedCols, scoringMode: resolvedScoringMode, format: resolvedFormat,
      maxAccountsPerPerson: resolvedMaxAccounts, accountSlotMode: resolvedAccountSlotMode, feeMode: resolvedFeeMode,
      rules: resolvedRules,
      teamFormation: resolvedFormation,
      teamPlacement: resolvedPlacement,
      teamCount: resolvedPlacement === 'auto' ? resolvedTeamCount : null,
      teamCap: resolvedPlacement === 'pick' ? resolvedTeamCap : null,
      cashPolicy: resolvedCashPolicy,
      visibility: friends ? 'invited' : resolvedVisibility,
      advertised,
      ...(friends ? { entry: 'open', inviteToken: newInviteToken() } : {}),
      startDate: resolvedStart as string | null,
      endDate: resolvedEnd as string | null,
    }).returning();
    const tileValues = resolvedLabels.map((label: string, index: number) => ({
      eventId: created.id,
      position: index,
      label,
      icon: icons[index] || null,
    }));
    const newIdOf = templateTiles ? await insertTileCopies(tx, templateTiles, created.id) : new Map<number, number>();
    if (!templateTiles) await tx.insert(tiles).values(tileValues);
    // A territory war's rules name its tiles by id: point the template's at the new ones.
    if (template?.rules) {
      const mapped = mapRuleTileIds(resolvedRules, (tileId) => newIdOf.get(tileId));
      if (mapped !== resolvedRules) {
        await tx.update(events).set({ rules: mapped }).where(eq(events.id, created.id));
        created.rules = mapped;
      }
    }
    return created;
  });
  } catch (e) {
    if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'plan' }, { status: 403 });
    throw e;
  }

  track('event.created', { clanId: clan.id, props: { format: resolvedFormat, fmt: resolvedPlacement === 'solo' ? 'solo' : modeKeyFor(resolvedFormat, resolvedScoringMode, resolvedRules), formation: resolvedFormation, placement: resolvedPlacement, tiles: resolvedLabels.length } });
  return NextResponse.json(
    friends && event.inviteToken ? { ...event, invitePath: friendsInvitePath(event.inviteToken) } : event,
    { status: 201 },
  );
}
