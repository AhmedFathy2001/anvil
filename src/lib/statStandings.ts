import { db } from '@/db';
import { tiles, eventParticipants, teams, completions, events } from '@/db/schema';
import { eventScoringTiles } from '@/lib/comboSql';
import { tierBandsForScoring } from '@/lib/scoringBands';
import { eq, inArray } from 'drizzle-orm';
import { parseEventRules } from '@/lib/eventRules';
import { inModeOrder, scoreTeams } from '@/lib/boardScoring';
import { gameModeEndOrder, modeBonusFor } from '@/lib/gameModes/scores';
import { statKeys, statLabel } from '@/lib/tileKinds';
import { jsonStatValue, effectiveValue, computeGainFromJson, parseContributionSnapshot } from '@/lib/statTracking';
import { closeGains, gainAtClose, gainSinceReveal, parseRevealStats } from '@/lib/revealStats';
import { liveStatsForMembers } from '@/lib/liveStats';
import { raceGraph, rankRaceTeams } from '@/lib/raceRoutes';
import { eventEndedAtMs, startedAfterEnd } from '@/lib/eventEnd';
import { countedModes, modeCurrentValue, modeReadingIssues, statGainWithModes, type ModeReadingIssue } from '@/lib/modeStats';
import { worldModeDef } from '@/lib/worldModes';

export interface StatStandingPlayer {
  playerId: number;
  name: string;
  teamId: number | null;
  baseline: number;
  current: number;
  gained: number;
  // false = this player has no captured starting snapshot yet — the tell that a baseline
  // didn't load. Surfaced in the UI so admins can spot it before the event relies on it.
  hasBaseline: boolean;
  /**
   * Where this player's game-mode readings (lib/modeStats) disagree with that mode's own hiscores,
   * in plain words for staff. Absent when there is nothing to say.
   */
  modeNotes?: string[];
}

/** One mode-reading mismatch, as a line on the Stats tab. */
function modeNote(issue: ModeReadingIssue, statType: string): string {
  const mode = worldModeDef(issue.mode)?.label ?? issue.mode;
  const what = statLabel(issue.key, statType === 'skill' ? 'skill' : 'boss');
  const unit = statType === 'skill' ? ' XP' : '';
  const n = (v: number) => v.toLocaleString('en-US');
  switch (issue.kind) {
    case 'contradicted':
      return `${mode}: the plugin sent ${n(issue.pushed)} ${what}${unit}, but ${mode} hiscores show ${n(issue.hiscores ?? 0)} — only the hiscores number counts.`;
    case 'low-start':
      return `${mode}: the first ${what}${unit} reading was ${n(issue.first)}, lower than ${mode} hiscores allow — counted from ${n(issue.start)}.`;
    case 'capped':
      return `${mode}: ${what}${unit} is rising faster than is plausible and ${mode} hiscores don't confirm it yet — held back.`;
  }
}

export interface StatTileStanding {
  tileId: number;
  label: string;
  statType: string; // 'skill' | 'boss'
  trackedStatLabel: string; // humanized tracked stat (e.g. "Chambers of Xeric + CoX: CM")
  statGoal: number;
  players: StatStandingPlayer[];
}

// Sum a (possibly composite) stat's value out of a stored hiscores JSON blob via the shared
// per-key reader (skills carry `xp`, bosses `score` with -1 unranked floored to 0).
const readStat = (json: string | null | undefined, statType: string, keys: string[]): number =>
  keys.reduce((sum, k) => sum + jsonStatValue(json, statType, k), 0);

// Per stat-tracked tile, every drafted player's baseline (event-start snapshot) vs their current
// stat, so admins can confirm the starting line actually loaded and watch gains accrue. Read-only;
// derived from the same statsSnapshot / cachedStats the scoring uses. Non-stat tiles are omitted.
// `tileIds` narrows it to those tiles (the plugin's tile tracker reads one at a time).
// Combo PARTS (lib/combo) that are stat tiles are included: their progress is their combo's.
export async function getStatStandings(eventId: number, tileIds?: number[]): Promise<StatTileStanding[]> {
  const [eventTiles, eventPlayers, eventRow] = await Promise.all([
    db.select().from(tiles).where(eq(tiles.eventId, eventId)),
    db.select().from(eventParticipants).where(eq(eventParticipants.eventId, eventId)),
    // clan-scope: global -- the caller already scoped this event id.
    db.query.events.findFirst({ where: eq(events.id, eventId), columns: { rules: true, startDate: true, endDate: true, forceEndedAt: true } }),
  ]);
  // Game modes this board counts (rules.worldModes) — scored off the row's mode readings (lib/modeStats).
  const modes = countedModes(parseEventRules(eventRow?.rules));

  const statTiles = eventTiles
    // A competitive 'most' stat tile ranks on its gains and may have no goal (lib/competeMore): the
    // territory war starter's kill count regions are these, and without them here they never ranked.
    // Asked for by id only (competeSettle), so the boards that list every stat tile are unchanged.
    .filter((t) => t.trackedStat && t.statType && (t.statGoal || (tileIds && t.compete === 'most')) && (!tileIds || tileIds.includes(t.id)))
    .sort((a, b) => a.position - b.position);

  // Only drafted players (on a team) are tracked for stat gains.
  const drafted = eventPlayers.filter((p) => p.teamId !== null);
  // Member-scoped real-time overlay (shared with weekly), folded into current as a per-key max.
  //
  // ONLY WHILE THE EVENT RUNS. The overlay is what a member has right now, not what the event
  // captured, so on a finished event it kept adding every kill made since: a team that lost a tile in
  // October showed 154 KC on it in November. Once the event is over the numbers are the stored ones.
  const endMs = eventRow ? eventEndedAtMs(eventRow) : null;
  const memberLive = endMs != null ? new Map<number, Record<string, number>>() : await liveStatsForMembers(drafted.map((p) => p.clanMemberId));

  // Completed stat tiles carry a frozen per-member split. Once a (team, tile) is done we display each
  // member's contribution from that snapshot rather than the live gain, so a finished tile stops
  // climbing past its goal. Key: `${teamId}-${tileId}` → playerId → frozen gained.
  const statTileIds = statTiles.map((t) => t.id);
  const frozenByTeamTile = new Map<string, Map<number, number>>();
  if (statTileIds.length > 0) {
    const comps = await db
      .select({
        teamId: completions.teamId,
        tileId: completions.tileId,
        statContributions: completions.statContributions,
      })
      .from(completions)
      .where(inArray(completions.tileId, statTileIds));
    for (const c of comps) {
      const snap = parseContributionSnapshot(c.statContributions);
      if (!snap) continue; // legacy completion w/o a frozen split → keep showing live
      frozenByTeamTile.set(
        `${c.teamId}-${c.tileId}`,
        new Map(snap.split.map((r) => [r.playerId, r.gained])),
      );
    }
  }

  const notesFor = (modeStats: string | null, keys: string[], statType: string): { modeNotes?: string[] } => {
    if (!modeStats || modes.length === 0) return {};
    const notes = modeReadingIssues(modeStats, modes, keys, statType).map((i) => modeNote(i, statType));
    return notes.length ? { modeNotes: notes } : {};
  };

  return statTiles.map((tile) => {
    const keys = statKeys(tile.trackedStat);
    // A mission counts from its announce, not the event start (lib/revealStats).
    const reveal = parseRevealStats(tile.revealStats);
    // A closed tile counts nothing after it closed (lib/revealStats closeGains).
    const close = tile.closedAt ? closeGains(tile.revealStats) : null;
    const rows: StatStandingPlayer[] = drafted
      .map((p) => {
        const baseline = readStat(p.statsSnapshot, tile.statType!, keys);
        // Their starting line was only read after the event had ended (added late, then a stats pull
        // on the reopened event): nothing they have gained since belongs to this event.
        if (startedAfterEnd(p.snapshotAt, endMs)) {
          return { playerId: p.id, name: p.name, teamId: p.teamId, baseline, current: baseline, gained: 0, hasBaseline: !!p.statsSnapshot };
        }
        // If this player's team already completed the tile, freeze the display at the snapshotted gain.
        const frozen = p.teamId != null ? frozenByTeamTile.get(`${p.teamId}-${tile.id}`) : undefined;
        if (frozen) {
          const gained = frozen.get(p.id) ?? 0;
          return {
            playerId: p.id,
            name: p.name,
            teamId: p.teamId,
            baseline,
            current: baseline + gained,
            gained,
            hasBaseline: !!p.statsSnapshot,
          };
        }
        // Benched (sub-out) player: pin to their frozen snapshot, ignoring the live overlay so their
        // gain stays put at the sub moment even if the plugin/hiscores would otherwise move it.
        if (p.frozenAt) {
          const current = readStat(p.frozenStats, tile.statType!, keys);
          return {
            playerId: p.id,
            name: p.name,
            teamId: p.teamId,
            baseline,
            current,
            // Same rule while benched: no starting point, nothing attributable.
            gained: gainAtClose(gainSinceReveal(computeGainFromJson(p.statsSnapshot, p.frozenStats, {}, keys, tile.statType!), reveal, p.id), close, p.id),
            hasBaseline: !!p.statsSnapshot,
          };
        }
        // Effective current folds in the plugin's real-time push (max per key), so standings reflect a
        // fresh kill / training burst before the hiscores sweep catches up — for boss KC AND skill XP.
        //
        // Note what `current` is and isn't: the overlay is MEMBER-scoped, not event-scoped, so this
        // column is "what they have right now", read at page load. It is not something the event
        // captured. That's why a board months from starting shows a current for the one member who
        // runs the plugin and nothing for everyone else — nothing was written to the event at all.
        const plug = (p.clanMemberId != null && memberLive.get(p.clanMemberId)) || {};
        // A board that counts only its modes (rules.mainGameOff, e.g. a Hardcore Worlds goals board):
        // the main game's number is another save's, so "33 / 1,500" showed for a 300-total character.
        // Its own mode readings say where it stands; nothing read yet = nothing to show.
        const current = modes.mainOff
          ? modeCurrentValue(p.modeStats, modes, keys, tile.statType!) ?? 0
          : keys.reduce(
              (sum, k) => sum + effectiveValue(jsonStatValue(p.cachedStats, tile.statType!, k), plug, k),
              0,
            );
        return {
          playerId: p.id,
          name: p.name,
          teamId: p.teamId,
          baseline,
          current,
          // Through the shared scorer rather than `current - baseline`, which is how this page came
          // to show "+4,580,360 (100%)" on a row it was itself flagging as having no baseline: a
          // missing snapshot reads as a baseline of zero, so the gain becomes the whole account.
          // It also clamps PER KEY, matching what actually scores — subtracting the summed totals
          // let a composite tile net one key's drop against another's rise.
          gained: gainAtClose(gainSinceReveal(statGainWithModes(p.statsSnapshot, p.cachedStats, plug, keys, tile.statType!, p.modeStats, modes), reveal, p.id), close, p.id),
          hasBaseline: !!p.statsSnapshot,
          ...notesFor(p.modeStats, keys, tile.statType!),
        };
      })
      .sort((a, b) => b.gained - a.gained || a.name.localeCompare(b.name));
    return {
      tileId: tile.id,
      label: tile.label,
      statType: tile.statType!,
      trackedStatLabel: statLabel(tile.trackedStat, tile.statType),
      statGoal: tile.statGoal ?? 0,
      players: rows,
    };
  });
}

export interface TeamStanding {
  teamId: number;
  name: string;
  color: string;
  /** Everything the team has earned — board points plus mission bonus. Ranks on this. */
  score: number;
  /** The board half of `score`, which is what `pct` and `total` are about. */
  boardScore: number;
  /** The mission half — bonus, on top of a total it never moves. */
  bonusScore: number;
  total: number;
  unit: string; // 'pts' | 'tiles'
  pct: number;
  /** Set only where a game mode places the teams itself (elimination, shortcuts and skulls): 1 = first. */
  place?: number;
}

// Every team's current score vs the board total — the at-a-glance "who's ahead" leaderboard.
// Points-scoring events sum tile point weights; classic/race events count completed tiles.
// Optional tiles don't count toward the total (mirrors the scoring elsewhere).
// Rule-modified completions (first-team bonus, reveal decay) score their FROZEN awardedPoints;
// reveal-policy events count only revealed tiles in the total so mid-event percentages track
// what's actually in play. First bonuses can push a score past the total — pct clamps at 100.
export async function getTeamStandings(eventId: number, scoringMode: string): Promise<TeamStanding[]> {
  const [eventRow, eventTeams, allEventTiles] = await Promise.all([
    // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
    db.query.events.findFirst({ where: eq(events.id, eventId), columns: { rules: true, format: true, clanId: true } }),
    db.select().from(teams).where(eq(teams.eventId, eventId)),
    // Every row, combo parts included: a "Score each piece" combo's parts score (lib/boardScoring
    // drops the parts that don't).
    db.select().from(tiles).where(eventScoringTiles(eventId)),
  ]);
  const rules = parseEventRules(eventRow?.rules);
  const [tierBands, modeBonus, modeOrder] = await Promise.all([
    tierBandsForScoring(eventRow?.clanId, rules),
    modeBonusFor(eventId, rules),
    gameModeEndOrder(eventId, rules),
  ]);
  const tileIds = allEventTiles.map((t) => t.id);
  const eventCompletions = tileIds.length
    ? await db.select().from(completions).where(inArray(completions.tileId, tileIds))
    : [];

  const scores = new Map(
    scoreTeams({
      scoringMode,
      rules,
      tiles: allEventTiles,
      completions: eventCompletions,
      teams: eventTeams,
      tierBands,
      modeBonus,
    }).map((s) => [s.teamId, s]),
  );

  const standings = eventTeams.map((team) => ({ ...scores.get(team.id)!, name: team.name, color: team.color }));

  // A TILE RACE IS RANKED BY THE RACE (lib/raceRoutes rankRaceTeams): the finisher, then steps done,
  // then WHO GOT THERE FIRST. Sorting by score and then name put 1p Sweet above Steeldeck on the admin
  // standings and the prize rows, when Steeldeck had reached step 5 a day earlier and the event page
  // and the results post said so. Every caller of this list (prizes, Wrapped, the overlay, the
  // Discord commands) pays or prints by its order, so the order is settled here once.
  if (eventRow?.format === 'tilerace') {
    const order = new Map(rankRaceTeams(raceGraph(allEventTiles.filter((t) => t.parentTileId == null)), eventTeams, eventCompletions.filter((c) => allEventTiles.some((t) => t.id === c.tileId && t.parentTileId == null))).map((r, i) => [r.teamId, i]));
    return standings.sort((a, b) => (order.get(a.teamId) ?? 1e9) - (order.get(b.teamId) ?? 1e9));
  }
  // Elimination and shortcuts and skulls are placed by the mode, not by points: same reason, same place.
  const byScore = standings.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return modeOrder ? inModeOrder(byScore, modeOrder).map((t, i) => ({ ...t, place: i + 1 })) : byScore;
}
