import { NextResponse, after } from 'next/server';
import { refuseForeignCharacter } from '@/lib/pluginForeign';

import { eventForPluginRequest, eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { requireClan } from '@/lib/clanContext';
import { db } from '@/db';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { isRaceHidden } from '@/lib/raceHideAhead';
import { submissions, tiles, teams, eventParticipants, events, users, eventStartProofs, proofUploads, completions } from '@/db/schema';
import { eq, and, sql, inArray, isNull } from 'drizzle-orm';
import { verifyAdmin, verifyAdminOrModerator, verifyUser, verifyCaptain, verifyPlayer, verifyPluginTokenOnEvent, resolveTeamMembership } from '@/lib/auth';
import { decideDeleteAccess, decideSubmitAccess, teamCredentialCovers } from '@/lib/submissionAccess';
import { atLeast } from '@/lib/clanRoles';
import { resolveTeamManagement } from '@/lib/teamStaff';
import { syncDropTileCompletion, countTileProgress } from '@/lib/submissions';
import { capEligible, capGoalForSlot, capIndex, decodeCapTileId, parseCapBy } from '@/lib/tileCaps';
import { decidePing, tilePingMax } from '@/lib/pingMax';
import { caTaskAlreadyCounted, caTaskKey, countProgress, itemAlreadyCounted, memberProgress } from '@/lib/countProgress';
import { itemCap, parseCountMode } from '@/lib/collectionSets';
import { clogItemFromProof, clogSlotRefusal, clogTileSpec, decideClogSlot, decideClogSlotByName } from '@/lib/clogTiles';
import { exactUnlockId } from '@/lib/clogUnlock';
import { clogOwnedBefore } from '@/lib/clogTileCredit';
import { parseJsonArray } from '@/lib/tileKinds';
import { parseCoopCredit } from '@/lib/coopRuns';
import { isIndividualMode } from '@/lib/statTracking';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { removeSubmission } from '@/lib/submissionRemoval';
import { applyCreditAmount, creditInEvent, withTrail } from '@/lib/submissionAmount';
import { TEAM_PROGRESS_TILE_TYPES, emitTeamProgress } from '@/lib/chatFeed';
import { isManagedMediaUrl } from '@/lib/storage';
import { isDraftInProgress } from '@/lib/eventReadiness';
import { assertEventEditable } from '@/lib/eventLock';
import { parseEventRules } from '@/lib/eventRules';
import { startProofGate, NO_START_PROOF_FLAG, START_PROOF_REQUIRED_CODE } from '@/lib/startProof';
import { eventHasStarted } from '@/lib/completionGate';
import { track } from '@/lib/analytics';
import { replayOutsideLab } from '@/lib/lab';
import { parseProofClaims, captureFlag, PROOF_IMAGE_MISMATCH_FLAG, PROVENANCE_REQUIRED_FROM } from '@/lib/proofStamp';
import { encodePendingProof, parseProofKey, proofDueAt, publicSubmission } from '@/lib/proofAfter';
import { stampAndPost } from '@/lib/proofFinish';
import { parseStamp } from '@/lib/dbTime';
import { isStandingsStaff, standingsScopeForRequest } from '@/lib/standingsAccess';
import { playerSubmission } from '@/lib/clientRows';
import { parseAttachments } from '@/lib/proofAttachments';
import { addAttachments, adoptDrafts, attachmentsFor, ownsAttachmentImages } from '@/lib/proofAttachmentsDb';
import { suggestSetItem } from '@/lib/setCreditItem';
import { claimUploads } from '@/lib/uploadClaims';
import { raceProofBlockFor } from '@/lib/raceRoutesDb';
import { worldModeIgnored, worldModeOf } from '@/lib/worldModeRequest';
import { provenClanSlug } from '@/lib/requestHeaderProof';
import { decideFactClaim, parseFactIds } from '@/lib/pluginFacts/factIds';
import { claimTileFacts, tileFactIds, type FactOwner } from '@/lib/pluginFacts/factIdStore';
import { isJudged } from '@/lib/pluginFacts/judged';
import { parseEncounter } from '@/lib/gearRules';
import { parseRunFacts } from '@/lib/competeScore';
import { isCompeteMeasure } from '@/lib/competeRules';
import { conditionedForPlugin } from '@/lib/tileConditionsCheck';
import { TOA_READS_DISAGREE_FLAG, TOA_UNCONFIRMED_FLAG } from '@/lib/toaPartyReads';

/** Thrown inside the credit's transaction to roll it back: one of its fact ids was already taken. */
class FactsTaken extends Error {}

/** What the plugin may say it inferred (submissions.flaggedReason). Anything else is ignored. */
// 'unverified_counter': credited off an in-game signal nobody has checked yet (lib/gameCounters,
// COUNTER_TARGETS confirmed:false) — it counts, staff spot-check it.
// 'toa_reads_disagree' (lib/toaPartyReads): the party's fresh Invocations-tab reads named different
// sets, so the invocations changed in the lobby; the run passed on the newest read, staff take a look.
// 'toa_unconfirmed': no read added up to the level entered; best effort, it counts and staff check it.
const INFERRED_FLAGS = new Set(['inferred_duplicate_pet', 'inferred_duplicate_scroll', 'unverified_counter', TOA_READS_DISAGREE_FLAG, TOA_UNCONFIRMED_FLAG]);

/** Kinds whose ping counts kills/laps/games one at a time. Gains and loot values are not counts. */
const PING_CAPPED_KINDS = new Set(['kill', 'lap', 'pvp', 'deathless', 'raid', 'lms']);

// The same combat task or finished-page proof again (the plugin says it as "Not counted: <tile> — …").
const ALREADY_COUNTED = 'already counted for this tile';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);

  // Whose event is this, and may this caller see it? Ids are global and this one came from the URL.
  // Proofs are the board's contents: an invite-only board's are not for whoever guesses its id.
  const scopedEvent = await readableEventForRequest(request, eId);
  if (!scopedEvent) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // HIDDEN STANDINGS: without a team filter this returns every team's rows, so while the curtain is
  // down a non-staff caller gets their own team(s) only — whatever filter they asked for.
  const standingsScope = await standingsScopeForRequest(request, scopedEvent);
  const { searchParams } = new URL(request.url);
  const teamIdFilter = searchParams.get('teamId');
  const tileIdFilter = searchParams.get('tileId');
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '0', 10) || 0, 0), 500);
  const offset = Math.max(parseInt(searchParams.get('offset') || '0', 10) || 0, 0);

  // The tiles this caller may see — proofs of a hidden tile are as much a leak as the tile itself.
  const eventTiles = await tilesForViewer(
    scopedEvent,
    await db.query.tiles.findMany({ where: eq(tiles.eventId, eId) }),
  ).then((list) => list.filter((t) => !isRaceHidden(t)));
  const tileIds = eventTiles.map((t) => t.id);

  if (tileIds.length === 0) {
    return NextResponse.json([]);
  }

  // Get submissions for this event's tiles with optional filters
  const conditions = [inArray(submissions.tileId, tileIds)];
  if (standingsScope.hidden) {
    const own = [...standingsScope.ownTeamIds];
    if (own.length === 0) return NextResponse.json([]);
    conditions.push(inArray(submissions.teamId, own));
  }
  if (teamIdFilter) {
    conditions.push(eq(submissions.teamId, parseInt(teamIdFilter, 10)));
  }
  if (tileIdFilter) {
    // A combo's proof is its parts' (lib/combo): the parts ride along with it.
    const wanted = parseInt(tileIdFilter, 10);
    const ids = [wanted, ...eventTiles.filter((t) => t.parentTileId === wanted).map((t) => t.id)];
    conditions.push(inArray(submissions.tileId, ids));
  }
  const filtered = limit > 0
    ? await db.select().from(submissions).where(and(...conditions))
        .orderBy(submissions.createdAt).limit(limit).offset(offset)
    : await db.select().from(submissions).where(and(...conditions))
        .orderBy(submissions.createdAt);

  // Join player names (uploader and credit)
  const allPlayers = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, eId));
  const playerMap = new Map(allPlayers.map((p) => [p.id, p.name]));

  // This event's own staff keep every proof field — it is their integrity evidence. Everyone else
  // (the public on an open board, players, another team) gets the row without the raw evidence
  // columns (lib/clientRows playerSubmission).
  const viewer = await verifyUser();
  const eventStaff = viewer ? await isStandingsStaff(scopedEvent, viewer.userId) : false;

  const extras = await attachmentsFor(filtered.map((s) => s.id));
  // Staff only: a credit on an item set tile that names no item counts toward nothing. Offer the
  // piece its chat lines name so staff can link it in one click (lib/setCreditItem).
  const setReqs = new Map<number, { itemId: number; name: string }[]>();
  if (eventStaff) {
    for (const t of eventTiles) {
      if (!t.itemRequirements) continue;
      try {
        const parsed = JSON.parse(t.itemRequirements) as { itemId: number; name: string }[];
        if (Array.isArray(parsed) && parsed.length > 0) setReqs.set(t.id, parsed);
      } catch {
        /* not a set */
      }
    }
  }
  const linked = new Map<string, Set<number>>();
  for (const s of filtered) {
    if (s.itemId == null || !setReqs.has(s.tileId)) continue;
    const key = `${s.tileId}:${s.teamId}`;
    linked.set(key, (linked.get(key) ?? new Set()).add(s.itemId));
  }
  const suggested = (s: (typeof filtered)[number]) => {
    const reqs = setReqs.get(s.tileId);
    if (!reqs || s.itemId != null || s.goal != null) return {};
    return { unlinkedItem: true, suggestedItemId: suggestSetItem(s.proofFacts, reqs, linked.get(`${s.tileId}:${s.teamId}`)) };
  };
  const result = filtered.map((s) => ({
    ...(eventStaff ? publicSubmission(s) : playerSubmission(publicSubmission(s))),
    ...suggested(s),
    attachments: extras.get(s.id) ?? [],
    uploaderName: s.playerId ? playerMap.get(s.playerId) || 'Unknown' : null,
    creditPlayerName: s.creditPlayerId ? playerMap.get(s.creditPlayerId) || 'Unknown' : null,
  }));

  return NextResponse.json(result);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const receivedAt = Date.now();
  const rl = await rateLimit(request, 'submissions', { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many submissions — slow down.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  //
  // THE CLAN COMES FROM THE EVENT, not from the address. It used to be `requireClan()` first, which
  // reads the address alone — so on the canonical address, which names no clan, this 404'd before it
  // ever looked at the event, and the plugin's main job (filing a drop) simply did not work there.
  // The event is scoped for us either way, and an event knows which clan owns it, so asking the
  // address a second time was never adding a check — only a way to fail.
  //
  // A co-host's address answers too, for its members' plugins only (lib/eventScope): the roles a
  // cookie session carries there are the co-host's, and mean nothing on the host's event.
  const scoped = await eventForPluginRequest(request, eId);
  if (!scoped) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const { event: scopedEvent, viaCohost } = scoped;
  // A replayed scenario from the dev client credits lab boards only (lib/lab).
  const replay = await replayOutsideLab(request, scopedEvent.id);
  if (replay) return replay;
  // A kill or drop on a game-mode world (Leagues, Deadman, hardcore, …) is another save's, never
  // this board's (lib/worldModeRequest) — unless the board counts that mode (rules.worldModes).
  // Only the plugin stamps the world; a web upload is untouched.
  const otherSave = worldModeIgnored(request, parseEventRules(scopedEvent.rules).worldModes);
  if (otherSave) return otherSave;
  const clan = { id: scopedEvent.clanId };
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const { tileId: rawTileId, teamId, amount, imageUrl, note, creditPlayerId, itemId: rawItemId, durationSeconds, coopGroup, coopPartySize, inferred, proof, attachments: rawAttachments, proofKey: rawProofKey, factIds: rawFactIds, gearValue: rawGearValue, encounter: rawEncounter, runFacts: rawRunFacts } = await request.json();

  // CAPPED counter tiles (lib/tileCaps): the plugin config hands out VIRTUAL negative tile ids for a
  // tile's cap counters (slots 1..n). Every plugin build credits them like any kill tile, so they
  // arrive here as an ordinary kill ping on a negative id — decoded back to the tile and stored with
  // `goal` = 'cap:N', which keeps them out of the tile's own count (energy is not searches).
  const capRef = Number.isInteger(rawTileId) && rawTileId < 0 ? decodeCapTileId(rawTileId) : null;
  const tileId: number = capRef ? capRef.tileId : rawTileId;
  if (!tileId || !teamId || !Number.isInteger(tileId) || !Number.isInteger(teamId) || tileId < 1 || teamId < 1) {
    return NextResponse.json({ error: 'tileId and teamId are required and must be positive integers' }, { status: 400 });
  }

  // Validate amount. The tight per-type cap is enforced after the tile is loaded — value
  // tiles carry a haul's gp value in `amount` (tens of millions), everything else a count.
  const submitAmount = amount ?? 1;
  if (!Number.isInteger(submitAmount) || submitAmount < 1 || submitAmount > 2_147_483_647) {
    return NextResponse.json({ error: 'amount must be a positive integer' }, { status: 400 });
  }

  // Validate note
  if (note !== undefined && note !== null) {
    if (typeof note !== 'string' || note.trim().length > 500) {
      return NextResponse.json({ error: 'note must be a string of at most 500 characters' }, { status: 400 });
    }
  }

  // Extra screenshots and links (lib/proofAttachments): the web form's before/after, a clip.
  const extrasParsed = parseAttachments(rawAttachments, isManagedMediaUrl);
  if (!extrasParsed.ok) return NextResponse.json({ error: extrasParsed.error }, { status: 400 });

  // Check auth. Legacy captain/player cookies + plugin bearer token still work; the
  // unified My Team page authenticates via the Discord web session (membership), which is
  // already scoped to this team so it can't be used to submit for another team.
  // A plugin playing somebody else's character (or one its login let go of) files nothing for it —
  // not for that character, and not as its login either (lib/pluginForeign). A web request carries
  // no bearer and passes straight through.
  const foreign = await refuseForeignCharacter(request);
  if (foreign) return foreign;
  const isAdmin = viaCohost ? false : await verifyAdmin();
  const captainCookie = viaCohost ? null : await verifyCaptain();
  const playerCookie = viaCohost ? null : await verifyPlayer();
  // THIS board's seat for the character, not only its live pick: a character on two live boards has
  // one drop credit both, so a newer plugin posts board B's tiles here directly. No seat here keeps
  // the live pick, and the team check below refuses it as before.
  const pluginToken = await verifyPluginTokenOnEvent(request, eId);
  // A mode-only board (rules.mainGameOff): what the plugin sends from the main game is another save's
  // here, exactly as a mode's is elsewhere. A web upload names no world and is left to staff.
  if (pluginToken && !worldModeOf(request) && parseEventRules(scopedEvent.rules).mainGameOff) {
    return NextResponse.json({ ok: true, ignored: 'world-mode', mode: 'Main game' }, { status: 202 });
  }
  // The web session is looked up whenever no other credential already covers this team — a stale
  // cookie for some other team must not hide a real membership of this one (lib/submissionAccess).
  const webMembership =
    !viaCohost && !isAdmin && !teamCredentialCovers(teamId, captainCookie, playerCookie, pluginToken)
      ? await resolveTeamMembership(eId, teamId)
      : null;

  // Non-admin must be on the correct team: each credential counts only for its own team, any one
  // that fits grants, and the ones for another team are dropped so nothing below credits them.
  let captain = captainCookie;
  let player = playerCookie;
  let pluginAuth = pluginToken;
  let membership = webMembership;
  if (!isAdmin) {
    const access = decideSubmitAccess(teamId, { captain, player, pluginAuth, membership });
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
    ({ captain, player, pluginAuth, membership } = access);
  }

  // FACT IDS (lib/pluginFacts/factIds): the facts route names the plugin facts this credit is made
  // of. One already in on this tile is never filed twice: answered as accepted, nothing stored.
  // Plugin only, and remembered under the token's own person and character, never a body's word.
  const factIds = pluginAuth?.userId != null ? parseFactIds(rawFactIds) : [];
  const owner: FactOwner | null = factIds.length ? { userId: pluginAuth!.userId!, accountId: pluginAuth!.accountId } : null;
  const factReplay = async () => {
    const seen = owner ? await tileFactIds(owner, factIds, rawTileId) : new Set<string>();
    const claim = decideFactClaim(factIds.length, seen.size);
    if (claim === 'duplicate') return NextResponse.json({ ok: true, duplicate: true, completed: false });
    // Some of its facts are in and some are not: nothing is filed, the facts route sends it back.
    if (claim === 'mixed') return NextResponse.json({ error: 'Part of this was already counted', factsSeen: [...seen] }, { status: 409 });
    return null;
  };
  const replayed = await factReplay();
  if (replayed) return replayed;

  // Get event and check start date
  const event = await db.query.events.findFirst({
    where: eq(events.id, eId),
  });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  // A revealed board is still read-only until the whistle. This applies to admins too: the manual
  // completion route already refuses pre-start board surgery, and accepting proof here would let it
  // sit invisibly then auto-complete the tile on the first post-start ping.
  if (!eventHasStarted(event)) {
    return NextResponse.json({ error: 'Event has not started yet' }, { status: 400 });
  }
  // Start safeguard belt: the lifecycle cron holds an unready event's startDate in the future, but
  // between the start moment and the next tick the date can briefly read as passed — never accept a
  // member submission while the team roster is literally mid-draft.
  if (!isAdmin && isDraftInProgress(event.draftStatus)) {
    return NextResponse.json({ error: 'The draft is still in progress — the event has not started yet.' }, { status: 400 });
  }

  // Verify tile belongs to event and is a drop tile
  const tile = await db.query.tiles.findFirst({
    where: and(eq(tiles.id, tileId), eq(tiles.eventId, eId)),
  });
  if (!tile) {
    return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  }
  // TILE RACE: a person cannot file proof on a tile their team has not reached (lib/raceRoutes
  // raceProofBlock). The completion gate already refuses the CREDIT, but the proof itself used to be
  // stored: the tile then read "complete" under a Locked banner, and the stored count would credit
  // by itself the moment the road got there. The plugin is not refused here on purpose: it reports
  // what happened in game when it happened, and its evidence waits on the gate (or is banked) as
  // before. Staff are let through so they can correct a board, the same as on completions.
  if (!isAdmin && !pluginAuth) {
    const raceBlock = await raceProofBlockFor(event, tile, teamId);
    if (raceBlock) return NextResponse.json({ error: raceBlock, code: 'race-locked' }, { status: 409 });
  }
  // What this row credits: null = the tile's own count; 'cap:N' = one of its cap counters.
  const capBy = capEligible(tile) ? parseCapBy(tile.capBy) : [];
  const goalValue = capRef ? capGoalForSlot(capBy, capRef.slot) : null;
  if (capRef && !goalValue) {
    return NextResponse.json({ error: 'That cap counter is not on this tile' }, { status: 404 });
  }
  const isCap = goalValue != null;
  // A cap counter is a count of something else — never which item it was.
  let itemId = isCap ? null : rawItemId;
  if (tile.tileType !== 'clog' && tile.tileType !== 'drop' && tile.tileType !== 'kill' && tile.tileType !== 'lap' && tile.tileType !== 'pvp' && tile.tileType !== 'gain' && tile.tileType !== 'timed' && tile.tileType !== 'deathless' && tile.tileType !== 'raid' && tile.tileType !== 'diary' && tile.tileType !== 'ca' && tile.tileType !== 'lms' && tile.tileType !== 'value' && tile.tileType !== 'valuetotal') {
    return NextResponse.json({ error: 'Submissions are only for drop, kill, lap, PvP, gain, timed, deathless, raid, diary, CA, LMS, value, or collection log tiles' }, { status: 400 });
  }
  // Count-based tiles keep the old anti-typo ceiling; value tiles legitimately carry gp figures.
  if ((isCap || (tile.tileType !== 'value' && tile.tileType !== 'valuetotal')) && submitAmount > 10000) {
    return NextResponse.json({ error: 'amount must be an integer between 1 and 10000' }, { status: 400 });
  }

  // Image/proof rules. Drops and timed clears always need a screenshot. Kill tiles auto-detected by
  // the plugin may arrive as lightweight count-only pings (no image) — the proof screenshot lands on
  // the submission that completes the tile. Count-only is gated to the plugin token, so manual web /
  // captain submissions still require proof. When present, an image must be one of our managed
  // media hosts (the configured R2/S3 base or Vercel Blob) to keep Discord embeds off phishy hosts.
  // A conditioned tile (lib/tileConditions) counts only what the SITE judged: a raid tile's clears,
  // a start count, a ToA level. The facts route files those after judging them (lib/pluginFacts/
  // judged); a plugin posting straight here, screenshot or not, never gets them judged, so it is
  // refused. A web upload is a person's claim with a picture, reviewed like any other.
  if (pluginToken && conditionedForPlugin(tile) && !isJudged(request)) {
    return NextResponse.json({ error: 'This tile counts only clears and kills the site has checked. Update the Anvil plugin.' }, { status: 403 });
  }
  const isPluginKillPing = !!pluginAuth && ( tile.tileType === 'kill' || tile.tileType === 'lap' || tile.tileType === 'pvp' || tile.tileType === 'gain' || tile.tileType === 'deathless' || tile.tileType === 'lms' || tile.tileType === 'value' || tile.tileType === 'valuetotal' || (tile.tileType === 'raid' && isJudged(request)));
  // CREDIT FIRST, PROOF AFTER (lib/proofAfter): a plugin credit whose screenshot follows under this
  // key counts as one with a screenshot for every rule below — and is reversed if it never arrives
  // (lib/proofFinish sweepOverdueProofs), so the client gains nothing by never sending it.
  const pendingKey = pluginAuth && !(typeof imageUrl === 'string' && imageUrl.trim()) ? parseProofKey(rawProofKey) : null;
  let imageUrlValue: string | null = null;
  if (imageUrl != null && typeof imageUrl === 'string' && imageUrl.trim()) {
    let imageUrlParsed: URL;
    try {
      imageUrlParsed = new URL(imageUrl.trim());
    } catch {
      return NextResponse.json({ error: 'imageUrl must be a valid URL' }, { status: 400 });
    }
    if (!isManagedMediaUrl(imageUrlParsed.toString())) {
      return NextResponse.json(
        { error: 'imageUrl must be an uploaded proof URL — upload via /api/upload first' },
        { status: 400 },
      );
    }
    imageUrlValue = imageUrl.trim();
  } else if (!isPluginKillPing && !pendingKey && !(isAdmin && !pluginToken)) {
    // A clan admin on the site may add a credit with no picture: a correction for something the
    // plugin missed. It is filed like any other row, under the admin's name, and says what it is.
    return NextResponse.json({ error: 'Image is required for submissions' }, { status: 400 });
  }
  const staffAdjustment = !imageUrlValue && !pendingKey && !isPluginKillPing && isAdmin && !pluginToken;
  const hasShot = !!imageUrlValue || !!pendingKey;

  // Shared-kill fingerprint: what the client could see of its company at kill time (lib/coopRuns
  // correlates reports of the SAME kill from it). Plugin-only — a web submitter has nothing to
  // report — and clamped hard because it's client-supplied.
  let coopGroupJson: string | null = null;
  let coopPartySizeValue: number | null = null;
  if (pluginAuth) {
    if (Array.isArray(coopGroup)) {
      const names = coopGroup
        .filter((n: unknown): n is string => typeof n === 'string')
        .map((n) => n.trim().toLowerCase().replace(/\s+/g, ' '))
        .filter((n) => n.length > 0 && n.length <= 12)
        .slice(0, 50);
      if (names.length > 0) coopGroupJson = JSON.stringify([...new Set(names)]);
    }
    if (Number.isInteger(coopPartySize) && coopPartySize > 1 && coopPartySize <= 100) {
      coopPartySizeValue = coopPartySize;
    }
  }

  // Timed tiles carry a completion duration instead of a count. Validate it up front so the
  // value reaching the DB is always a sane positive integer (seconds, capped at 24h).
  let durationSecondsValue: number | null = null;
  if (tile.tileType === 'timed') {
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 86400) {
      return NextResponse.json(
        { error: 'durationSeconds is required for timed tiles and must be an integer between 1 and 86400' },
        { status: 400 },
      );
    }
    durationSecondsValue = durationSeconds;
  } else if (isJudged(request) && Number.isInteger(durationSeconds) && durationSeconds >= 1 && durationSeconds <= 86400) {
    // A kill tile timing its fights (a survival rule, 'longest'): the fight's length as the site judged it.
    durationSecondsValue = durationSeconds;
  }

  // Verify team belongs to event
  const team = await db.query.teams.findFirst({
    where: and(eq(teams.id, teamId), eq(teams.eventId, eId)),
  });
  if (!team) {
    return NextResponse.json({ error: 'Team not found in this event' }, { status: 404 });
  }

  // Determine uploader playerId. Resolved BEFORE the over-submission guards below because a Solo
  // ("any one member") tile measures the SUBMITTER's own count, not the team's — so the guards need
  // to know who this submission will be credited to.
  let uploaderId: number | null = null;
  if (player) {
    uploaderId = player.playerId;
  } else if (pluginAuth) {
    uploaderId = pluginAuth.playerId;
  } else if (membership) {
    // Discord web session — attribute to the user's own player row on this team
    // (a captain-only with no player row stays unattributed, like the captain path).
    uploaderId = membership.playerId;
  } else if (captain) {
    // Captain submitting - they are the uploader
    // Find captain's player record if they have one
    const captainPlayer = await db.query.eventParticipants.findFirst({
      where: and(eq(eventParticipants.teamId, captain.teamId), eq(eventParticipants.eventId, eId)),
    });
    uploaderId = captainPlayer?.id || null;
  }

  // Validate creditPlayerId if provided - must be on the same team
  const resolvedCreditPlayerId: number | null = creditPlayerId || null;
  if (resolvedCreditPlayerId) {
    const creditPlayer = await db.query.eventParticipants.findFirst({
      where: and(eq(eventParticipants.id, resolvedCreditPlayerId), eq(eventParticipants.teamId, teamId)),
    });
    if (!creditPlayer) {
      return NextResponse.json({ error: 'Credit player must be on the same team' }, { status: 400 });
    }
  }
  // Who this submission counts FOR (lib/countProgress owns the same rule server-side).
  const submitterCreditId = resolvedCreditPlayerId ?? uploaderId;

  // STARTING SHOT belt (lib/startProof). On an event that requires one, a credit from a player who
  // never filed a shot is either flagged for review or refused outright, per the host's setting.
  //
  // Only drop/kill/timed-shaped credits pass through here — stat and KC tiles are swept by the
  // stats engine against a baseline taken at start, so pre-stacking is already neutralised for
  // them and there is nothing for this gate to add.
  let flaggedReason: string | null = null;
  if (!isAdmin) {
    const startProofCfg = parseEventRules(event.rules).startProof;
    if (startProofCfg && event.startProofDrawnAt) {
      const proof = submitterCreditId
        ? await db.query.eventStartProofs.findFirst({
            where: and(eq(eventStartProofs.eventId, eId), eq(eventStartProofs.playerId, submitterCreditId)),
          })
        : null;
      const gate = startProofGate(startProofCfg, event, proof);
      if (gate === 'reject') {
        return NextResponse.json(
          {
            error: 'Upload your starting shot first — open the Anvil site (My Team) and follow the starting-shot card.',
            code: START_PROOF_REQUIRED_CODE,
          },
          { status: 409 },
        );
      }
      if (gate === 'flag') flaggedReason = NO_START_PROOF_FLAG;
    }
  }
  // INFERRED ITEM (plugin only). A duplicate pet or champion's scroll gives no item and no name, only
  // "a funny feeling"; the plugin works out which one from what was just killed or trained. (Same
  // channel: 'unverified_counter', a count off a not-yet-checked in-game signal.) The
  // credit counts, but staff get a look — the same soft hold as a missing starting shot, which wins
  // if both apply since it is the stronger reason.
  if (pluginAuth && !flaggedReason && typeof inferred === 'string' && INFERRED_FLAGS.has(inferred)) {
    flaggedReason = inferred;
  }

  // PROVENANCE (lib/proofStamp). The image was uploaded by a separate request; a plugin proof whose
  // picture did not come in through the same user's plugin token is flagged — including a stamped
  // copy (via 'stamp') posted back as if fresh. A row missing entirely counts once provenance has
  // been recorded long enough that no honest retry predates it. This flag wins over the softer
  // reasons above: a client can choose to send `inferred`, and must not be able to mask this with it.
  const upload = imageUrlValue
    ? await db.query.proofUploads.findFirst({ where: eq(proofUploads.url, imageUrlValue) })
    : null;
  // SOMEONE ELSE'S FILE IS REFUSED, not just flagged. The 90-day media purge deletes a proof's file
  // with its event, so a proof pointing at another person's upload (another clan's proof, a banner)
  // would get that file deleted. Web: the picture must be this person's own upload. Plugin: an upload
  // on record as another person's never comes from an honest plugin, which uploads its own frame
  // first; nor does one with no record at all once records have been kept long enough.
  if (imageUrlValue && !pluginAuth) {
    const webUserId = (await verifyUser())?.userId ?? null;
    if (!upload || upload.via !== 'web' || (upload.userId ?? null) !== webUserId) {
      return NextResponse.json({ error: 'Upload the screenshot here yourself, then submit it' }, { status: 400 });
    }
  }
  if (pluginAuth && imageUrlValue) {
    // Every upload since PROVENANCE_REQUIRED_FROM has a record whatever the plugin version (the upload
    // route writes it), so past that date a picture with none is not an honest plugin's.
    if (upload ? upload.userId != null && upload.userId !== pluginAuth.userId : receivedAt >= PROVENANCE_REQUIRED_FROM) {
      return NextResponse.json({ error: 'Upload the screenshot through Anvil, then submit it' }, { status: 403 });
    }
  }
  const claims = pluginAuth && hasShot ? parseProofClaims(proof) : null;
  if (pluginAuth && imageUrlValue) {
    const foreign = upload
      ? upload.via !== 'plugin' || upload.userId == null || upload.userId !== pluginAuth.userId
      : claims != null || receivedAt >= PROVENANCE_REQUIRED_FROM;
    if (foreign) flaggedReason = PROOF_IMAGE_MISMATCH_FLAG;
  }
  if (claims) {
    const start = parseStamp(event.startDate);
    flaggedReason = flaggedReason ?? captureFlag(claims, receivedAt, start);
  }

  // COUNT-ONLY PINGS ARE SMALL (lib/pingMax). The plugin coalesces a ~2.5s burst into one image-less
  // ping, so a real one carries a handful of kills at most; anything bigger needs its screenshot.
  // Without this a single forged ping could claim the 10,000-kill ceiling and finish any kill tile in
  // one request. Clamped to 10 and flagged so staff can see the claim — not refused, because a refused
  // ping is requeued by the plugin and would come straight back.
  //
  // A tile whose targets step by more than 10 per real action (one game's energy, one sword's
  // reputation) has that action as its ceiling instead, derived HERE from the tile's own targets —
  // never from the client. Above it the ping still counts in full, flagged 'over_action_max'.
  // A timed clear is one run whatever amount the caller sent — Barracuda Trials rank tiles count
  // runs toward requiredAmount, so a stray amount must never stand in for several runs.
  let creditedAmount: number = tile.tileType === 'timed' ? 1 : amount || 1;
  let creditNote: string | null = note || null;
  if (staffAdjustment) creditNote = `[Staff] ${creditNote ?? 'Added without a screenshot'}`;
  // A cap counter's ping follows the same rule, its ceiling off that one counter.
  if (isPluginKillPing && !hasShot && PING_CAPPED_KINDS.has(tile.tileType)) {
    const capAt = capIndex(goalValue);
    const pingTargets: string[] = !isCap
      ? (tile.tileType === 'kill' || tile.tileType === 'lap' ? parseJsonArray<string>(tile.targetNpcs) : [])
      : capAt != null && capBy[capAt] ? [capBy[capAt]] : [];
    const ping = decidePing(creditedAmount, tilePingMax(pingTargets));
    if (ping.flag) {
      creditNote = `${creditNote ? `${creditNote} ` : ''}[claimed ${creditedAmount} without a screenshot]`.slice(0, 500);
      creditedAmount = ping.amount;
      flaggedReason = flaggedReason ?? ping.flag;
    }
  }

  // A clog screenshot that replaced the bare row the live unlock push made for the same slot.
  let clogSuperseded = false;

  // Per-item tracking validation
  const tileItemRequirements = tile.itemRequirements ? JSON.parse(tile.itemRequirements) as { itemId: number; name: string; requiredAmount: number; group?: string | null }[] : null;

  if (isCap) {
    // A cap counter's guards. The tile's own checks (the requiredAmount remainder) don't apply: this
    // row never counts toward requiredAmount. A finished tile takes no more cap credit.
    const done = await db.query.completions.findFirst({
      where: and(eq(completions.tileId, tileId), eq(completions.teamId, teamId)),
      columns: { id: true },
    });
    if (done) {
      return NextResponse.json({ error: 'Tile already complete' }, { status: 400 });
    }
  } else if (tileItemRequirements) {
    // Per-item mode: require itemId
    if (!itemId) {
      return NextResponse.json({ error: 'itemId is required for per-item tracked tiles' }, { status: 400 });
    }
    const requirement = tileItemRequirements.find((r: { itemId: number }) => r.itemId === itemId);
    if (!requirement) {
      return NextResponse.json({ error: 'itemId is not tracked by this tile' }, { status: 400 });
    }
    // Check per-item over-submission
    const itemSubmissions = await db
      .select({ total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), eq(submissions.itemId, itemId), isNull(submissions.goal)));
    const itemTotal = Number(itemSubmissions[0]?.total ?? 0);
    const submitAmount = amount || 1;
    // A tile needing N sets can use a set's piece N times over (Ahrim's twice) — lib/collectionSets.
    const cap = itemCap(requirement, tile.groupMode, tile.setsRequired);

    if (itemTotal >= cap) {
      return NextResponse.json({ error: `${requirement.name} already at required amount (${cap})` }, { status: 400 });
    }
    if (itemTotal + submitAmount > cap && !isAdmin) {
      const remaining = cap - itemTotal;
      return NextResponse.json({ error: `Can only submit ${remaining} more ${requirement.name}` }, { status: 400 });
    }
  } else if (tile.tileType === 'value' && tile.requiredAmount) {
    // Value tiles: each submission is an independent haul, not a cumulative count — a 90m
    // haul on a 5m tile is the whole point. Only refuse once a qualifying haul completed it.
    const bestHaul = await db
      .select({ best: sql<number | null>`MAX(${submissions.amount})` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));
    if ((bestHaul[0]?.best ?? 0) >= tile.requiredAmount) {
      return NextResponse.json({ error: 'Tile already complete' }, { status: 400 });
    }
  } else if (tile.tileType === 'valuetotal' && tile.requiredAmount && !isCompeteMeasure(tile.compete)) {
    // Aggregate loot value: hauls sum toward the target, and the final haul may overshoot
    // (a 10m key can finish a "collect 20m" tile from 15m) — so no remainder cap here.
    // (A Most loot contest has no goal to reach: every haul is a result all event, lib/competeRules.)
    const collected = await db
      .select({ total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));
    if (Number(collected[0]?.total ?? 0) >= tile.requiredAmount) {
      return NextResponse.json({ error: 'Tile already complete' }, { status: 400 });
    }
  } else if (tile.tileType === 'clog') {
    // COLLECTION-LOG TILES (lib/clogTiles). A credit is one slot: an item on the tile's pages that the
    // member's log didn't hold when the event started and that this tile hasn't counted for them yet.
    // The plugin names the item (its unlock line) in the proof's banner; a web upload picks it.
    const spec = clogTileSpec(tile);
    const creditKey = submitterCreditId ?? 0;
    const tileSubs = await db
      .select({ id: submissions.id, playerId: submissions.playerId, creditPlayerId: submissions.creditPlayerId, amount: submissions.amount, itemId: submissions.itemId, imageUrl: submissions.imageUrl, proofKey: submissions.proofKey })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));
    const mine = tileSubs.filter((r) => (r.creditPlayerId ?? r.playerId ?? 0) === creditKey && r.itemId != null);
    const counted = new Set(mine.map((r) => r.itemId!));
    const member = submitterCreditId
      ? await db.query.eventParticipants.findFirst({ where: eq(eventParticipants.id, submitterCreditId), columns: { accountId: true } })
      : null;
    // From a game-mode world the board counts, the account's stored log is the MAIN save's and says
    // nothing about that one; the unlock is the proof the slot is new there (lib/clogTileCredit).
    // Only for the plugin: a web upload is always checked against the stored log, whatever it claims.
    // (A mode the board doesn't count never gets this far: worldModeIgnored above answers 202.)
    const before = pluginAuth && worldModeOf(request)
      ? new Set<number>()
      : await clogOwnedBefore(member?.accountId ?? null, event, counted);
    // The plugin names the exact slot it read (a red decorative sword, not the white): taken only when it
    // really is one of the slots carrying the unlock line's name, else the name decides (lib/clogUnlock).
    if (pluginAuth && itemId) {
      const lineName = clogItemFromProof(claims);
      if (lineName && exactUnlockId(lineName, Number(itemId)) == null) itemId = null;
    }
    const name = pluginAuth && !itemId ? clogItemFromProof(claims) : null;
    // WHOLE-PAGE PROOF: on a 'complete' tile, a screenshot that names no slot (a web upload of the
    // finished page, or the plugin's capture of the page opened in game) is the proof a finished page
    // waits for (lib/clogTiles clogPageProof). It counts no slot itself.
    const pageProof = spec.mode === 'complete' && hasShot && !itemId
      && !(name && decideClogSlotByName(name, spec, new Set(), new Set()).ok);
    if (pageProof) {
      // One page proof per member is all the tile ever reads, and the plugin captures a finished page
      // each time it is opened: a second one from the plugin while the first is live is refused.
      if (pluginAuth && tileSubs.some((r) => (r.creditPlayerId ?? r.playerId ?? 0) === creditKey && r.itemId == null && (r.imageUrl || r.proofKey))) {
        return NextResponse.json({ error: ALREADY_COUNTED }, { status: 400 });
      }
      itemId = null;
      creditedAmount = 1;
    } else {
      if (!itemId && !name) {
        return NextResponse.json({ error: 'Pick which collection log item this is.' }, { status: 400 });
      }
      // Without an image a row could be a screenshot-less replay of a slot already counted; the
      // "already counted" check below is the guard, so a duplicate never adds a second slot.
      const verdict = itemId
        ? decideClogSlot({ candidates: [Number(itemId)], spec, ownedBefore: before, counted })
        : decideClogSlotByName(name!, spec, before, counted);
      if (!verdict.ok) {
        // The live unlock push (lib/clogTileCredit) may have credited this slot already, with no image.
        // The screenshot that follows it is the same slot's proof: it replaces that row, not adds one.
        const uncounted = itemId ? null : decideClogSlotByName(name!, spec, before, new Set());
        const resolved = itemId ? Number(itemId) : uncounted?.ok ? uncounted.itemId : null;
        const bare = verdict.reason === 'already-counted' && hasShot && resolved != null
          ? mine.find((r) => r.itemId === resolved && !r.imageUrl)
          : undefined;
        if (!bare) return NextResponse.json({ error: clogSlotRefusal(verdict.reason) }, { status: 400 });
        await db.delete(submissions).where(eq(submissions.id, bare.id));
        itemId = resolved;
        clogSuperseded = true;
      } else {
        itemId = verdict.itemId;
      }
      creditedAmount = 1;
      if (!clogSuperseded && spec.mode === 'slots') {
        const soloTile = isIndividualMode(tile.trackingMode);
        const now = soloTile ? memberProgress(tileSubs, submitterCreditId, 'slots') : countProgress(tileSubs, tile.trackingMode, 'slots').current;
        // Counted by screenshot-less unlock pushes (lib/clogTileCredit) but not complete: the first screenshot
        // is what completes it (lib/submissions proofBlocked), so it is taken even past the count.
        const unproven = hasShot && !tileSubs.some((r) => r.imageUrl || r.proofKey);
        if (now >= spec.required && !unproven) {
          return NextResponse.json({ error: soloTile ? 'You have already reached this tile’s count' : 'Tile already complete' }, { status: 400 });
        }
      }
    }
  } else if (tile.requiredAmount && !isCompeteMeasure(tile.compete)) {
    // (A competitive tile has no count to fill: every run is a result, lib/competeRules.)
    // Count tiles. Team Total caps against the team's summed progress; Solo caps against the
    // SUBMITTER's own — otherwise the first member to reach the count would lock everyone else out
    // of a tile that each of them is supposed to be racing independently.
    const tileSubs = await db
      .select({
        playerId: submissions.playerId,
        creditPlayerId: submissions.creditPlayerId,
        amount: submissions.amount,
        itemId: submissions.itemId,
        note: submissions.note,
      })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));
    const soloTile = isIndividualMode(tile.trackingMode);
    // A combat task counts once per tile (per member on a Solo tile): "Repeat completion" re-fires it.
    const caTask = tile.tileType === 'ca' ? caTaskKey(creditNote) : null;
    if (caTask && caTaskAlreadyCounted(tileSubs, caTask, tile.trackingMode, submitterCreditId ?? null)) {
      return NextResponse.json({ error: ALREADY_COUNTED }, { status: 400 });
    }
    // "Different items only" pool: a repeat adds nothing, so refuse it rather than store a drop
    // that silently doesn't count. Needs the item to tell; an itemless upload counts as new.
    const distinctPool = tile.tileType === 'drop' && parseCountMode(tile.countMode) === 'distinct';
    // Which item it was is the whole point of a distinct pool, so it must be named — and be one of
    // the tile's own items, or any id would count as "different".
    if (distinctPool) {
      const pool = new Set(parseJsonArray<number>(tile.trackedItemIds));
      if (!itemId || !pool.has(itemId)) {
        return NextResponse.json(
          { error: 'This tile counts DIFFERENT items, so pick which of its items you got.' },
          { status: 400 },
        );
      }
    }
    if (distinctPool && itemId && itemAlreadyCounted(tileSubs, itemId, tile.trackingMode, submitterCreditId ?? null)) {
      return NextResponse.json(
        { error: 'That item already counts toward this tile — it needs DIFFERENT items, so a repeat adds nothing.' },
        { status: 400 },
      );
    }
    const coopTile = parseCoopCredit(tile.coopCredit) === 'per-kill' || (tile.coopMinMembers ?? 0) > 0;
    // A CAPPED counter (lib/tileCaps): what counts is the capped figure, so raw searches past the goal
    // are expected (energy short) — no remainder cap — and once the capped count is there a proof
    // screenshot is still taken: a count lifted over the line by a cap ping is held until one of the
    // tile's own rows carries proof, and refusing it would hold the tile forever.
    if (capBy.length > 0) {
      const all = await db
        .select({ playerId: submissions.playerId, creditPlayerId: submissions.creditPlayerId, amount: submissions.amount, goal: submissions.goal })
        .from(submissions)
        .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId)));
      const capped = soloTile
        ? memberProgress(all, submitterCreditId, null, capBy)
        : countProgress(all, tile.trackingMode, null, capBy).current;
      if (capped >= tile.requiredAmount && !hasShot) {
        return NextResponse.json(
          { error: soloTile ? 'You have already reached this tile’s count' : 'Tile already complete' },
          { status: 400 },
        );
      }
    }
    const currentTotal = capBy.length > 0 ? 0 : coopTile
      // Shared-kill tiles count RUNS, not submissions: a teammate reporting the same kill adds
      // nothing to the total, so guarding on the raw sum would refuse the report that proves it
      // was shared. Guard on the credited figure (lib/coopRuns) and let the run absorb it.
      ? (await countTileProgress(tileId, teamId, tile.trackingMode, tile)).current
      : soloTile
        ? memberProgress(tileSubs, submitterCreditId, distinctPool ? 'distinct' : null)
        : countProgress(tileSubs, tile.trackingMode, distinctPool ? 'distinct' : null).current;
    // A new item on a distinct pool is worth exactly 1, whatever the stack.
    const submitAmount = distinctPool ? 1 : creditedAmount;

    if (currentTotal >= tile.requiredAmount) {
      return NextResponse.json(
        { error: soloTile ? 'You have already reached this tile’s count' : 'Tile already complete' },
        { status: 400 },
      );
    }
    // The remainder cap doesn't apply to a shared-kill tile: a second teammate reporting the same
    // kill doesn't overshoot anything (their report merges into the run), and refusing it would
    // throw away the very evidence that the kill was shared.
    if (!coopTile && capBy.length === 0 && currentTotal + submitAmount > tile.requiredAmount && !isAdmin) {
      const remaining = tile.requiredAmount - currentTotal;
      return NextResponse.json({ error: `Can only submit ${remaining} more (tile needs ${tile.requiredAmount}, has ${currentTotal})` }, { status: 400 });
    }
  }

  // Extras are a web thing, and their screenshots must be the sender's own uploads (the media purge
  // deletes attachment files — lib/proofAttachmentsDb ownsAttachmentImages).
  const webActor = pluginAuth || isCap ? null : await verifyUser();
  const extraItems = webActor ? extrasParsed.items : [];
  if (extraItems.length && !(await ownsAttachmentImages(extraItems, webActor!.userId))) {
    return NextResponse.json({ error: 'Upload screenshots here yourself before attaching them' }, { status: 400 });
  }
  // File the pictures under this event (lib/uploadClaims) — what the media purge goes by.
  await claimUploads([...(upload && imageUrlValue ? [imageUrlValue] : []), ...extraItems.filter((a) => a.kind === 'image').map((a) => a.url)], eId);

  const row: typeof submissions.$inferInsert = {
    tileId,
    teamId,
    playerId: uploaderId,
    creditPlayerId: resolvedCreditPlayerId,
    amount: creditedAmount,
    imageUrl: imageUrlValue,
    note: creditNote,
    itemId: itemId || null,
    durationSeconds: durationSecondsValue,
    // An encounter's gear value (lib/gearRules): only from a credit the site judged from the plugin's facts.
    ...(isJudged(request) && Number.isSafeInteger(rawGearValue) && rawGearValue >= 0
      ? { gearValue: rawGearValue, encounter: parseEncounter(rawEncounter) ? JSON.stringify(parseEncounter(rawEncounter)) : null }
      : {}),
    // A competitive run's facts (lib/competeScore): likewise only from a credit the site judged.
    ...(isJudged(request) && parseRunFacts(rawRunFacts) ? { runFacts: JSON.stringify(parseRunFacts(rawRunFacts)) } : {}),
    coopGroup: coopGroupJson,
    coopPartySize: coopPartySizeValue,
    flaggedReason,
    // 'staff': a clan admin's correction with no picture, which stands as its own proof (lib/submissions).
    source: staffAdjustment ? 'staff' : pluginAuth ? 'plugin' : 'web',
    worldMode: pluginAuth ? (worldModeOf(request)?.key ?? null) : null,
    imageSha256: upload?.sha256 ?? null,
    goal: goalValue,
    ...(pendingKey
      ? {
          proofKey: pendingKey,
          proofDueAt: proofDueAt(receivedAt),
          proofPending: encodePendingProof({ claims, receivedAt, completed: false, superseded: clogSuperseded, cap: isCap, rsn: pluginAuth?.rsn ?? null, clan: await provenClanSlug(request.headers), announce: null, sender: pluginAuth?.userId ?? null }),
        }
      : {}),
  };
  // The fact ids are taken in the SAME transaction as the row, insert-if-absent on the store's unique
  // index: the credit and its ids are in together or not at all, and of two requests carrying the
  // same id at once the second waits for the first, finds the id taken and files nothing.
  const inserted = owner
    ? await db.transaction(async (tx) => {
        if (!(await claimTileFacts(tx, owner, factIds, rawTileId))) throw new FactsTaken();
        return (await tx.insert(submissions).values(row).returning())[0];
      }).catch((e) => {
        if (e instanceof FactsTaken) return null;
        throw e;
      })
    : (await db.insert(submissions).values(row).returning())[0];
  if (!inserted) {
    return (await factReplay()) ?? NextResponse.json({ error: 'Try again' }, { status: 503 });
  }

  // The extras sent with it, and the start screenshot this person saved on the tile before the grind
  // (a draft) — both ride on this proof. Web only: a plugin token speaks for a character, not a person
  // with drafts. Never fatal: the credit is in, and a lost extra is a re-upload, not a lost drop.
  if (webActor) {
    try {
      await addAttachments({ submissionId: inserted.id, tileId, teamId, userId: webActor.userId }, extraItems);
      await adoptDrafts(inserted.id, tileId, teamId, webActor.userId);
    } catch (e) {
      console.warn('[submissions] attachments not saved', (e as Error).message);
    }
  }

  // Past the insert the credit is in: a failure from here on (the stamp, the progress count, the
  // Discord post) must not read as a failed submission, or the plugin would file it again.
  let submission = inserted;
  let completed = false;
  try {
    // Current progress for the Discord "x / y" line — mode-aware, so a Solo tile's post reads the
    // finisher's own count rather than a team sum that isn't what completes the tile.
    const currentTotal = (await countTileProgress(tileId, teamId, tile.trackingMode, tile)).current;

    // Get credit player name if provided
    let creditPlayerName: string | null = null;
    if (resolvedCreditPlayerId) {
      const creditPlayer = await db.query.eventParticipants.findFirst({
        where: eq(eventParticipants.id, resolvedCreditPlayerId),
      });
      creditPlayerName = creditPlayer?.name || null;
    }

    // Resolve completion BEFORE notifying (and awaited, not in a fire-after-response setTimeout that a
    // serverless function can freeze before running) so the completion is reliably persisted and we can
    // fold "tile completed" into the single submission post — one bingo-webhook request, not two. The
    // separate completion announcement is suppressed; the team-win post still fires from inside sync.
    // A credit awaiting its screenshot completes now (the plugin hears it) but announces nothing yet.
    const syncResult = await syncDropTileCompletion(tileId, teamId, { notifyCompletion: false, held: !!pendingKey });

    // A plugin drop that moved an item tile along without finishing it: the rest of the team hears it
    // in game chat (lib/chatFeed). Item tiles only; a finished tile has its own announcement. One
    // awaiting its screenshot is heard when that lands (lib/proofFinish), never if it is reversed.
    if (pluginAuth && !pendingKey && !isCap && !syncResult?.isComplete && TEAM_PROGRESS_TILE_TYPES.has(tile.tileType) && tile.requiredAmount) {
      void emitTeamProgress({
        eventId: eId,
        teamId,
        senderUserId: pluginAuth.userId ?? null,
        who: creditPlayerName ?? pluginAuth.rsn ?? team.name,
        tileLabel: tile.label,
        current: currentTotal,
        required: tile.requiredAmount,
      });
    }

    // After the reply: the stamp (fetch the clean frame, draw, store) and the Discord post that shows it
    // take seconds the plugin needn't wait for — the row is in and completion is settled above. The post
    // follows the stamp so it carries the stamped picture.
    if (pendingKey) {
      // Waiting for its screenshot: the stamp and the post run when it lands (POST /api/plugin/facts/proof),
      // and never if it doesn't. The post will need to know this credit finished the tile.
      // What it held back rides along: the completion it made (announced on attach) and who sent it
      // (the team-progress line's sender).
      [submission] = await db.update(submissions)
        .set({ proofPending: encodePendingProof({
          claims, receivedAt, completed: !!syncResult?.isComplete, superseded: clogSuperseded, cap: isCap, rsn: pluginAuth?.rsn ?? null,
          clan: await provenClanSlug(request.headers), announce: syncResult?.heldTileId ?? null, sender: pluginAuth?.userId ?? null,
        }) })
        .where(eq(submissions.id, inserted.id)).returning();
    } else {
      // After the reply: the stamp (fetch the clean frame, draw, store) and the Discord post that shows it
      // take seconds the plugin needn't wait for — the row is in and completion is settled above. The post
      // follows the stamp so it carries the stamped picture (lib/proofFinish).
      after(() => stampAndPost({
        submissionId: inserted.id,
        clanId: clan.id,
        event: { id: eId, name: event.name },
        tile,
        team,
        claims,
        imageUrl: imageUrlValue,
        upload: upload ? { userId: upload.userId, sha256: upload.sha256 } : null,
        rsn: pluginAuth?.rsn ?? null,
        receivedAt,
        isCap,
        superseded: clogSuperseded,
        completed: syncResult?.isComplete ?? false,
        creditPlayerName,
        currentTotal,
        amount: tile.tileType === 'timed' ? amount || 1 : creditedAmount,
        note: note || null,
        durationSeconds: durationSecondsValue,
      }));
    }

    // How it arrived says which surface people actually use to submit: the plugin, the team page, or staff.
    track('submission.created', {
      clanId: clan.id,
      props: { via: pluginAuth ? 'plugin' : membership ? 'team-page' : isAdmin ? 'staff' : captain ? 'captain' : 'player', proof: !!imageUrlValue },
    });
    completed = syncResult?.isComplete ?? false;
  } catch (e) {
    console.error('[submissions] after the insert', e);
  }

  // `completed`: this submission finished the tile, so the plugin can say so at once instead of
  // waiting for its next config fetch.
  // `awaitingProof`: this credit waits for its screenshot under the key it was filed with (the facts
  // route names that key to the plugin). The key itself never goes back out with the row.
  return NextResponse.json({ submission: publicSubmission(submission), completed, ...(submission.proofDueAt ? { awaitingProof: true } : {}) }, { status: 201 });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const clan = await requireClan();
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;

  const { searchParams } = new URL(request.url);
  const submissionId = searchParams.get('submissionId');
  const reason = searchParams.get('reason') || 'No reason provided';

  if (!submissionId) {
    return NextResponse.json({ error: 'submissionId query parameter required' }, { status: 400 });
  }

  const sId = parseInt(submissionId, 10);

  // Check auth — admin / legacy captain+player cookies / Discord web session. The web
  // session is resolved against the submission's own team below. Keep the acting user's identity
  // (not just an isAdmin boolean) so the deletion audit names the real admin, not "Admin (admin)".
  const actingUser = await verifyUser();
  // Clan staff from moderator up (verifyAdminOrModerator — scoped grants excluded) may remove any
  // proof: checking proofs is moderation, and "Proofs to check" (/admin/proofs) is a moderator's
  // queue. It used to be admin-only here, so a moderator could clear a flag but not act on a bad one.
  const isAdmin = !!(await verifyAdminOrModerator());
  const captain = await verifyCaptain();
  const player = await verifyPlayer();

  // Get the submission with player info
  const submission = await db.query.submissions.findFirst({
    where: eq(submissions.id, sId),
  });
  if (!submission) {
    return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
  }

  // Team staff hold the same moderation powers as the captain on their own team (lib/teamStaff),
  // which is how a visiting clan's moderator can pull a bad submission from their own side. The
  // resolver keys on the team alone, so re-check the team is in THIS event — the submission id came
  // from the caller.
  // Looked up regardless of the player cookie: a stale link for another team must not hide a real
  // captain/staff/member seat on this one (lib/submissionAccess).
  const resolved =
    !isAdmin && !teamCredentialCovers(submission.teamId, captain) ? await resolveTeamManagement(submission.teamId) : null;
  const membership = resolved && resolved.eventId === eId ? resolved : null;
  if (!isAdmin && !captain && !player && !membership) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify tile belongs to this event
  const tile = await db.query.tiles.findFirst({
    where: and(eq(tiles.id, submission.tileId), eq(tiles.eventId, eId)),
  });
  if (!tile) {
    return NextResponse.json({ error: 'Submission not in this event' }, { status: 404 });
  }

  // The team's name, for the audit line below.
  const team = await db.query.teams.findFirst({
    where: eq(teams.id, submission.teamId),
  });

  // Determine who is deleting — name the real person so the audit isn't a generic "Admin (admin)".
  let deletedByName = 'Admin';
  let deletedByRole = 'admin';
  if (isAdmin) {
    if (actingUser) {
      const u = await db.query.users.findFirst({ where: eq(users.id, actingUser.userId) });
      deletedByName = u?.displayName || u?.discordUsername || actingUser.username || 'Admin';
      deletedByRole = actingUser.role || 'admin';
    }
  } else {
    // Name the credential that actually grants on this team; one for another team plays no part.
    if (captain && captain.teamId === submission.teamId) {
      deletedByName = team?.name ? `${team.name} Captain` : 'Captain';
      deletedByRole = 'captain';
    }
    if (player && player.teamId === submission.teamId) {
      const playerRecord = await db.query.eventParticipants.findFirst({
        where: eq(eventParticipants.id, player.playerId),
      });
      deletedByName = playerRecord?.name || 'Player';
      deletedByRole = 'player';
    }
    if (membership) {
      if (membership.canManage) {
        // Say which it was: "Emberfall Staff" removing a drop reads differently from the captain
        // doing it, and the team channel should be able to tell.
        const seat = membership.isCaptain ? 'Captain' : 'Staff';
        deletedByName = team?.name ? `${team.name} ${seat}` : seat;
        deletedByRole = membership.isCaptain ? 'captain' : 'team staff';
      } else if (membership.playerId) {
        const playerRecord = await db.query.eventParticipants.findFirst({ where: eq(eventParticipants.id, membership.playerId) });
        deletedByName = playerRecord?.name || 'Player';
        deletedByRole = 'player';
      }
    }
  }

  // Auth checks: admin can delete any, captain their team, player their own.
  // Captaincy and player-ownership come from either the legacy cookies or the web session.
  if (!isAdmin && decideDeleteAccess(submission, { captain, player, membership }) === 'denied') {
    return NextResponse.json({ error: 'Can only delete your own submissions' }, { status: 403 });
  }

  // The shared removal (lib/submissionRemoval): delete, recompute the completion, tell Discord.
  const syncResult = await removeSubmission({ submission, tile, clanId: clan.id, deletedBy: deletedByName, deletedByRole, reason });

  return NextResponse.json({ success: true, sync: syncResult });
}

/**
 * PATCH ?submissionId=… { action: 'clear-flag' } — staff looked at a flagged proof and it's fine.
 *
 * A flag (submissions.flaggedReason) never stops a credit counting; it only asks for a human look.
 * The event home lists flagged proofs under "Proofs to check", and this is its "Looks fine": the
 * credit stays, the flag goes, and the proof leaves the list. Removing one is DELETE above.
 *
 * Moderator or better — checking proofs is moderation, the same people who run sign-ups.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const actingUser = await verifyUser();
  const body = await request.json().catch(() => null);
  const sId = parseInt(new URL(request.url).searchParams.get('submissionId') ?? '', 10);
  if (!Number.isInteger(sId)) return NextResponse.json({ error: 'submissionId required' }, { status: 400 });

  // CORRECT A CREDIT'S AMOUNT in place: the plugin counted 1 of a 450 stack, one drop three times, or
  // a typo. A clan admin may set any amount. Anyone who could delete the credit (a moderator, the
  // team's captain or staff, the player who filed it) may only LOWER it: taking part of it off is
  // less than deleting it all. The row keeps its picture, player and time; the change is written into
  // its note, and the tile's completion is worked out again either way (up to done, or back to not done).
  if (body?.action === 'set-amount') {
    const amount = body.amount;
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > 2_147_483_647) {
      return NextResponse.json({ error: 'amount must be a whole number of at least 1' }, { status: 400 });
    }
    const row = await creditInEvent(eId, sId);
    if (!row) return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
    let who: string | null = null;
    if (atLeast(actingUser?.role, 'admin')) {
      who = (await db.query.users.findFirst({ where: eq(users.id, actingUser!.userId) }))?.displayName || actingUser!.username || 'an admin';
    } else {
      if (amount > row.amount) return NextResponse.json({ error: 'Only a clan admin can raise a credit’s amount' }, { status: 403 });
      // As DELETE: a finished or locked event is the clan admin's to correct, nobody else's.
      const locked = await assertEventEditable(eId);
      if (locked) return locked;
      who = await lowerAmountBy(row, eId, actingUser);
      if (!who) return NextResponse.json({ error: 'You can only change credits you could delete' }, { status: 403 });
    }
    // The shared correction (lib/submissionAmount): note trail, then the completion worked out again.
    await applyCreditAmount(row, amount, who);
    return NextResponse.json({ ok: true, amount });
  }

  if (!atLeast(actingUser?.role, 'moderator')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Which piece of an item set a credit is. A credit filed while the tile was a plain drop pool (or
  // by an older plugin) names no item, and an item set counts nothing without one: staff link it here.
  if (body?.action === 'set-item') {
    if (!atLeast(actingUser?.role, 'admin')) return NextResponse.json({ error: 'Only a clan admin can change which item a credit is' }, { status: 403 });
    const itemId = body.itemId;
    if (typeof itemId !== 'number' || !Number.isInteger(itemId) || itemId < 1) {
      return NextResponse.json({ error: 'itemId must be an item id' }, { status: 400 });
    }
    const [row] = await db
      .select({ id: submissions.id, tileId: submissions.tileId, teamId: submissions.teamId, itemId: submissions.itemId, note: submissions.note, reqs: tiles.itemRequirements })
      .from(submissions)
      .innerJoin(tiles, eq(tiles.id, submissions.tileId))
      .where(and(eq(submissions.id, sId), eq(tiles.eventId, eId)))
      .limit(1);
    if (!row) return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
    let reqs: { itemId: number; name: string }[] = [];
    try {
      reqs = row.reqs ? (JSON.parse(row.reqs) as { itemId: number; name: string }[]) : [];
    } catch {
      reqs = [];
    }
    const req = reqs.find((r) => r.itemId === itemId);
    if (!req) return NextResponse.json({ error: 'That item is not part of this tile' }, { status: 400 });
    if (row.itemId !== itemId) {
      const who = (await db.query.users.findFirst({ where: eq(users.id, actingUser!.userId) }))?.displayName || actingUser!.username || 'an admin';
      const trail = `[Staff] item set to ${req.name} by ${who}`;
      await db
        .update(submissions)
        .set({ itemId, note: withTrail(row.note, trail) })
        .where(eq(submissions.id, sId));
      await syncDropTileCompletion(row.tileId, row.teamId);
    }
    return NextResponse.json({ ok: true, itemId });
  }
  if (body?.action !== 'clear-flag') {
    return NextResponse.json({ error: "Expected { action: 'clear-flag' | 'set-amount' | 'set-item' }" }, { status: 400 });
  }

  // Only a submission on a tile of THIS event: the id came from the caller.
  const eventTileIds = db.select({ id: tiles.id }).from(tiles).where(eq(tiles.eventId, eId));
  const updated = await db
    .update(submissions)
    // A hiscores shortfall staff waved through stays waved through: the footprint check skips
    // 'dismissed' rather than raising it again on the next read.
    .set({ flaggedReason: null, footprint: sql`case when ${submissions.footprint} = 'short' then 'dismissed' else ${submissions.footprint} end` })
    .where(and(eq(submissions.id, sId), inArray(submissions.tileId, eventTileIds)))
    .returning({ id: submissions.id });
  if (updated.length === 0) return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
  track('proof.reviewed', { userId: actingUser?.userId });
  return NextResponse.json({ ok: true });
}

/**
 * Who may lower a credit without being a clan admin, named for its note: a moderator, or whoever
 * DELETE would let remove it (the team's captain or staff, the player who filed it). Null: nobody.
 */
async function lowerAmountBy(
  row: { teamId: number; playerId: number | null; creditPlayerId: number | null },
  eId: number,
  actingUser: Awaited<ReturnType<typeof verifyUser>>,
): Promise<string | null> {
  if (await verifyAdminOrModerator()) {
    if (!actingUser) return 'a moderator';
    return (await db.query.users.findFirst({ where: eq(users.id, actingUser.userId) }))?.displayName || actingUser.username || 'a moderator';
  }
  const captain = await verifyCaptain();
  const player = await verifyPlayer();
  const resolved = !teamCredentialCovers(row.teamId, captain) ? await resolveTeamManagement(row.teamId) : null;
  const membership = resolved && resolved.eventId === eId ? resolved : null;
  if (!captain && !player && !membership) return null;
  if (decideDeleteAccess(row, { captain, player, membership }) === 'denied') return null;
  if (captain && captain.teamId === row.teamId) return 'the captain';
  if (membership?.canManage) return membership.isCaptain ? 'the captain' : 'team staff';
  return 'the player';
}
