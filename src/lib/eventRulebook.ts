// One read of everything a board's rules say, for every surface that shows them: `/bingo rules` in
// any clan on the board, the rules post (lib/eventRulesPost) and the event page's Rules card.
//
// The rulebook resolves from the EVENT — its own text, else its HOST clan's house rules — never from
// whoever is asking. A co-host's Discord reading its own house rules for somebody else's board is
// exactly the drift this module exists to rule out. The words are built in lib/rulesMechanics.

import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { events, settings, teams, tiles, eventParticipants } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { eventPoolGp } from '@/lib/coffer';
import { boardTiles, missionTiles, parseEventRules } from '@/lib/eventRules';
import { getClanDisplayName } from '@/lib/pluginConfig';
import { computePrizePool, countPaidEntries } from '@/lib/prizePool';
import { pickRulebook, type Rulebook, type RulesFacts, type RulesScoring } from '@/lib/rulesMechanics';
import { scoresPieces } from '@/lib/combo';
import { tierBandsForScoring } from '@/lib/scoringBands';

/** The host clan's house rules (settings `board_rules` / `board_rules_url`), scoped to that clan. */
async function readHouseRules(clanId: number): Promise<{ text: string | null; url: string | null }> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(and(eq(settings.clanId, clanId), inArray(settings.key, ['board_rules', 'board_rules_url'])));
  const map = new Map(rows.map((r) => [r.key, r.value?.trim() || null]));
  return { text: map.get('board_rules') ?? null, url: map.get('board_rules_url') ?? null };
}

/** The rulebook for a board row: its own text, else its host clan's. */
export async function rulebookForEvent(row: { clanId: number; rulebook: string | null }): Promise<Rulebook> {
  const [house, hostName] = await Promise.all([
    readHouseRules(row.clanId),
    getClanDisplayName(row.clanId).catch(() => 'Anvil'),
  ]);
  return pickRulebook(row.rulebook, house.text, house.url, hostName);
}

/**
 * Every fact the rules read about one board. Null when the event doesn't exist.
 *
 * Takes an id whose caller has already settled the clan (eventScope / discordContext.loadEvent) —
 * the 'one hop, never a copy' rule.
 */
export async function loadRulesFacts(eventId: number): Promise<RulesFacts | null> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan (host or accepted co-host).
  const row = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!row) return null;

  const [allTiles, playerRows, approved, cofferFunded, rulebook] = await Promise.all([
    db
      .select({ id: tiles.id, mission: tiles.mission, revealedAt: tiles.revealedAt, trackedStat: tiles.trackedStat, tileType: tiles.tileType, comboRule: tiles.comboRule })
      .from(tiles)
      // Board cells only — combo parts (lib/combo) are neither tiles nor missions.
      .where(eventBoardTiles(eventId)),
    db.select({ id: eventParticipants.id }).from(eventParticipants).where(eq(eventParticipants.eventId, eventId)),
    countPaidEntries(eventId).catch(() => ({ count: 0, gp: 0 })),
    eventPoolGp(eventId).catch(() => 0),
    rulebookForEvent(row),
  ]);

  const pool = computePrizePool({
    addedPrizePool: row.addedPrizePool ?? null,
    signupFee: row.signupFee ?? null,
    approvedCount: approved.count,
    paidFeesGp: approved.gp,
    cofferFunded,
  });
  const missionPool = missionTiles(allTiles);
  const rules = parseEventRules(row.rules);
  const bands = await tierBandsForScoring(row.clanId, rules);
  const scoring: RulesScoring = {
    pieceSets: boardTiles(allTiles).some(scoresPieces),
    tierBonuses: (bands ?? [])
      .filter((b) => (rules.tierBonus?.[b.key] ?? 0) > 0)
      .sort((a, b) => a.min - b.min)
      .map((b) => ({ label: b.label, bonus: rules.tierBonus![b.key] })),
  };

  return {
    event: {
      id: row.id,
      name: row.name,
      scoringMode: row.scoringMode,
      format: row.format,
      tilesRevealed: row.tilesRevealed === 1,
      playerCount: playerRows.length,
    },
    rules,
    scoring,
    pool,
    fee: row.signupFee ?? null,
    guestFee: row.guestSignupFee ?? null,
    missionCounts: { total: missionPool.length, announced: missionPool.filter((t) => t.revealedAt).length },
    boardTiles: boardTiles(allTiles),
    rulesMessage: row.rulesMessage?.trim() || null,
    rulebook,
  };
}

/** Team count for the rules post's header field (the slash command already has it on EventContext). */
export async function eventTeamCount(eventId: number): Promise<number> {
  const rows = await db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId));
  return rows.length;
}
