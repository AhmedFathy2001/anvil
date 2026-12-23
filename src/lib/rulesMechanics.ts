// A board's rules, as words — shared by `/bingo rules`, the rules post to every clan on the board,
// and the Rules card on the event page, so all three say exactly the same thing.
//
// Two kinds of rule get confused with each other, so they are kept visibly apart:
//
//   MECHANICS — how THIS board scores and reveals. Anvil knows these exactly (they're the event's
//   own configuration), they differ per board, and they're the ones people actually get wrong:
//   "does first team get a bonus?", "why is that tile locked?", "do I need a starting shot?".
//   Derived fresh every time, so they can never drift from what the board is really doing.
//
//   RULEBOOK — prose in the host's words: keep a screenshot, use the plugin, don't cheat. The
//   event's own `rulebook`, else the host clan's house rules (lib/eventRulebook picks).
//
// Pure: no `@/db`. The facts come in from lib/eventRulebook; the strings from the Discord dictionary
// (English on the site). Lines are Discord-flavoured markdown, which the site's guide renderer reads.

import { formatGp } from '@/lib/adminEventsFormat';
import { EMBED_COLOR, LIMIT, clamp, code, type DiscordEmbed } from '@/lib/discordEmbeds';
import { fmt, plural, type DiscordDict } from '@/lib/discordI18n';
import type { EventRules } from '@/lib/eventRules';

/** What a points board's scoring adds to the rules: see RulesFacts.scoring. */
export interface RulesScoring {
  pieceSets: boolean;
  tierBonuses: { label: string; bonus: number }[];
}

/** The slice of an event the mechanics read. */
export interface MechanicsEvent {
  scoringMode: string;
  format: string;
  tilesRevealed: boolean;
  playerCount: number;
}

/** Everything the rules read about a board, loaded once (lib/eventRulebook.loadRulesFacts). */
export interface RulesFacts {
  event: MechanicsEvent & { id: number; name: string };
  rules: EventRules;
  pool: number;
  fee: number | null;
  /** What guests pay instead (events.guestSignupFee). Absent/null = the same as members. */
  guestFee?: number | null;
  missionCounts: { total: number; announced: number };
  /** Board tiles only (missions excluded) — how credit reaches them. */
  boardTiles: { trackedStat: string | null }[];
  /**
   * Points-board scoring extras: a set tile scoring per piece somewhere on the board (lib/combo
   * ComboRule.pieces), and the tier bonuses (rules.tierBonus) named with the host's band labels.
   */
  scoring?: RulesScoring;
  /** Host-edited first Discord embed body. Null means derive it live from the mechanics above. */
  rulesMessage: string | null;
  rulebook: Rulebook;
}

/** The prose half. `source` says whose words: the event's own, the host clan's, or nobody's. */
export interface Rulebook {
  text: string | null;
  url: string | null;
  source: 'event' | 'clan' | 'none';
  hostClanName: string;
}

/**
 * The event's own rulebook wins; blank falls back to the HOST clan's house rules. The link is always
 * the host's. A co-host's own house rules never enter into it — the board is the host's, and every
 * clan playing it reads one rulebook.
 */
export function pickRulebook(
  eventText: string | null | undefined,
  hostClanText: string | null | undefined,
  hostClanUrl: string | null | undefined,
  hostClanName: string,
): Rulebook {
  const own = eventText?.trim() || null;
  const clan = hostClanText?.trim() || null;
  const url = hostClanUrl?.trim() || null;
  if (own) return { text: own, url, source: 'event', hostClanName };
  if (clan || url) return { text: clan, url, source: 'clan', hostClanName };
  return { text: null, url: null, source: 'none', hostClanName };
}

/**
 * The entry fee as the {amount} of a sentence: "`5M`", or "`5M` for clan members, `10M` for guests"
 * when guests pay differently. Null when nobody pays anything.
 */
export function feeAmountText(t: DiscordDict, fee: number | null, guestFee: number | null = null): string | null {
  const member = fee ?? 0;
  if (guestFee == null || guestFee === member) return member > 0 ? code(formatGp(member)) : null;
  return fmt(t.apply.feeSplit, { member: code(formatGp(member)), guest: code(formatGp(guestFee)) });
}

/** How a game mode (lib/gameModes) plays, from the event's own settings. Nothing on a plain board. */
function modeLines(t: DiscordDict, rules: EventRules): string[] {
  const { battleship, territory, elimination, snakes } = rules;
  if (battleship) {
    const out = [battleship.targeting === 'every' ? t.rules.modeBattleshipEvery : t.rules.modeBattleship];
    if (battleship.hitPoints > 0 || battleship.sinkPoints > 0) {
      out.push(fmt(t.rules.modeBattleshipPoints, { hit: code(`+${battleship.hitPoints}`), sink: code(`+${battleship.sinkPoints}`) }));
    }
    if (battleship.endWhenSunk) out.push(t.rules.modeBattleshipEnd);
    return out;
  }
  if (territory) {
    const out: string[] = [t.rules.modeTerritory];
    if (territory.attack === 'adjacent') out.push(t.rules.modeTerritoryAdjacent);
    if (territory.areaBonus > 0) out.push(fmt(t.rules.modeTerritoryArea, { n: code(`+${territory.areaBonus}`) }));
    return out;
  }
  if (elimination) {
    const after = { 'join-lowest': t.rules.modeEliminationJoin, draft: t.rules.modeEliminationDraft, 'sit-out': t.rules.modeEliminationOut };
    return [fmt(t.rules.modeElimination, { hours: elimination.roundHours }), after[elimination.knockedOut]];
  }
  if (snakes) return [t.rules.modeSnakes, t.rules.modeSnakesFinish];
  return [];
}

/** Sentences describing how the board scores and opens. One bullet per rule that is actually on. */
export function mechanicsLines(
  t: DiscordDict,
  event: MechanicsEvent,
  rules: EventRules,
  pool: number,
  fee: number | null,
  missionCounts: { total: number; announced: number },
  guestFee: number | null = null,
  scoring?: RulesScoring,
): string[] {
  const out: string[] = [];

  out.push(...modeLines(t, rules));
  // Shortcuts and skulls is won by getting there first, so no tile or point total decides it.
  if (!rules.snakes) out.push(event.scoringMode === 'points' ? t.rules.scoringPoints : t.rules.scoringTiles);

  if (event.format === 'tilerace') out.push(t.rules.tileRace);
  // Easier options (lib/raceEase): timed easing, and lifelines with their wait when there is one.
  if (event.format === 'tilerace' && rules.raceEase) out.push(fmt(t.rules.raceEase, { hours: rules.raceEase.hours }));
  if (event.format === 'tilerace' && rules.raceLifelines) {
    const l = rules.raceLifelines;
    out.push(fmt(t.rules.raceLifelines, { n: l.count }) + (l.afterHours > 0 ? fmt(t.rules.raceLifelinesWait, { hours: l.afterHours }) : ''));
  }

  // Reveal policy is the single most-asked mechanic on a modern board — a player who can't see a
  // tile assumes something is broken rather than that the board is drip-feeding on purpose.
  switch (rules.revealPolicy) {
    case 'scheduled':
      out.push(t.rules.revealScheduled);
      break;
    case 'interval':
      out.push(
        plural(rules.revealBatchSize, t.rules.revealIntervalOne, t.rules.revealIntervalMany, {
          order: rules.revealOrder === 'random' ? t.rules.revealOrderRandom : t.rules.revealOrderBoard,
          minutes: rules.revealIntervalMinutes,
        }),
      );
      break;
    case 'bounty':
      out.push(t.rules.revealBounty);
      break;
    case 'rotating':
      out.push(fmt(t.rules.revealRotating, { n: rules.revealWindowSize }));
      break;
    default:
      // An elimination opens tiles by the round, a road by the step and a rotating war by the hour.
      if (event.tilesRevealed && !rules.elimination && !rules.snakes && !rules.territory?.rotateHours) out.push(t.rules.revealAll);
  }

  if (!event.tilesRevealed) out.push(t.rules.notRevealed);

  if (rules.lockout && !rules.snakes && rules.revealPolicy !== 'bounty') out.push(t.rules.lockout);
  if (rules.firstBonus > 0) {
    out.push(fmt(t.rules.firstBonus, { amount: code(`+${rules.firstBonus}`) }));
  }
  if (rules.decay) {
    const { targetPct, hours } = rules.decay;
    out.push(fmt(targetPct < 100 ? t.rules.decay : t.rules.growth, { pct: targetPct, hours }));
  }
  if (event.scoringMode === 'points' && scoring?.pieceSets) out.push(t.rules.pieceSets);
  if (event.scoringMode === 'points' && scoring && scoring.tierBonuses.length > 0) {
    // The tier names are the host clan's own, so they stay as written in every language.
    const list = scoring.tierBonuses.map((b) => `${b.label} ${code(`+${b.bonus}`)}`).join(', ');
    out.push(fmt(t.rules.tierBonus, { list }));
  }
  if (missionCounts.total > 0) {
    const mode = rules.mission?.announceMode ?? 'manual';
    const when =
      rules.mission && mode === 'interval'
        ? fmt(t.rules.missionWhenInterval, { minutes: rules.mission.intervalMinutes })
        : mode === 'scheduled' || mode === 'daily'
          ? t.rules.missionWhenScheduled
          : t.rules.missionWhenManual;
    out.push(fmt(t.rules.missions, { when }));
    // The scoring is the part that gets misread: a mission's points are ON TOP, so a team can end
    // above 100% of the board, and the board total never moves when one is announced.
    const counted = ` ${fmt(t.rules.missionAnnouncedCount, { announced: missionCounts.announced, total: missionCounts.total })}`;
    out.push(`${t.rules.missionBonusNote}${counted}`);
  }

  if (rules.startProof) {
    out.push(rules.startProof.onMissing === 'reject' ? t.rules.startProofStrict : t.rules.startProofFlag);
    if (rules.startProof.maxSessionMinutes > 0) {
      out.push(fmt(t.rules.startProofSession, { minutes: rules.startProof.maxSessionMinutes }));
    }
  }

  if (rules.sharingChecks) out.push(t.rules.sharingChecks);

  if (rules.teamChoice) out.push(t.rules.teamChoice);
  else if (rules.captainInvites) out.push(t.rules.captainInvites);

  const feeText = feeAmountText(t, fee, guestFee);
  if (event.playerCount > 0 && feeText) out.push(fmt(t.rules.entryFee, { amount: feeText }));
  if (pool > 0) out.push(fmt(t.rules.prizePool, { amount: code(formatGp(pool)) }));

  return out;
}

/**
 * How credit actually reaches the board, told from what THIS board contains rather than in general.
 *
 * The question every event gets asked is some version of "I don't run the plugin — am I stuck?",
 * and the honest answer depends on the tiles. Hiscores-backed tiles (boss KC, skilling) need no
 * client at all, only a logout; everything else needs evidence, which the plugin files for you and
 * which you can otherwise upload yourself. Saying that with the board's own numbers in it beats a
 * paragraph of general advice. `eventUrl` is the event on the reader's own
 * clan's site: proof goes in from the tile on its board.
 */
export function trackingLines(
  t: DiscordDict,
  eventUrl: string | null,
  boardTilesOnly: { trackedStat: string | null }[],
): string[] {
  if (boardTilesOnly.length === 0) return [];
  const hiscores = boardTilesOnly.filter((tile) => (tile.trackedStat ?? '').trim().length > 0).length;
  const proof = boardTilesOnly.length - hiscores;

  const out: string[] = ['', t.rules.trackingHeading];
  out.push(t.rules.trackingPlugin);
  if (hiscores > 0) {
    out.push(
      hiscores === boardTilesOnly.length
        ? t.rules.trackingHiscoresAll
        : fmt(t.rules.trackingHiscoresSome, { n: hiscores }),
    );
  }
  if (proof > 0) {
    const where = eventUrl ? fmt(t.rules.trackingWhereUrl, { url: eventUrl }) : t.rules.trackingWhereNoUrl;
    out.push(
      proof === boardTilesOnly.length
        ? fmt(t.rules.trackingProofAll, { where })
        : fmt(t.rules.trackingProofSome, { n: proof, where }),
    );
  }
  out.push(t.rules.trackingKeepShot);
  return out;
}

/** The editable first-embed draft, before its per-clan context footer is added. */
export function defaultRulesMessage(t: DiscordDict, facts: RulesFacts, origin: string | null): string {
  return [
    ...mechanicsLines(t, facts.event, facts.rules, facts.pool, facts.fee, facts.missionCounts, facts.guestFee ?? null, facts.scoring),
    // Tile names stay hidden on an unrevealed board, but HOW tracking works is not a spoiler.
    ...trackingLines(t, origin ? `${origin}/events/${facts.event.id}` : null, facts.boardTiles),
  ].join('\n');
}

/**
 * The rulebook as its own embed. It rides in a SEPARATE embed rather than appended to the mechanics:
 * it's a different kind of statement (policy, not board configuration) and mixing them makes both
 * skimmable by nobody. Long rulebooks get their first part plus a link — Discord's 4096-character
 * cap is not a place to dump a full rules document, and a truncated rule reads as a complete one.
 */
export function rulebookEmbed(t: DiscordDict, rulebook: Rulebook, eventUrl?: string): DiscordEmbed | null {
  if (!rulebook.text && !rulebook.url) return null;
  const full = rulebook.text ?? '';
  const truncated = full.length > LIMIT.description - 200;
  const shown = truncated ? `${full.slice(0, LIMIT.description - 200).trimEnd()}…` : full;
  const eventRulesUrl = eventUrl
    ? `${eventUrl}${eventUrl.includes('?') ? '&' : '?'}rules=1#rules`
    : null;
  let tail = '';
  if (rulebook.url) {
    tail = `\n\n${truncated ? t.rules.houseContinues : t.rules.houseFull} ${rulebook.url}`;
  } else if (truncated && eventRulesUrl) {
    tail = `\n\n${fmt(t.rules.houseEventPage, { url: eventRulesUrl })}`;
  } else if (truncated) {
    tail = `\n\n${t.rules.houseTrimmed}`;
  }
  return {
    title: clamp(fmt(t.rules.houseTitle, { clan: clamp(rulebook.hostClanName, 80) }), LIMIT.title),
    description: clamp(`${shown}${tail}`.trim(), LIMIT.description),
    color: EMBED_COLOR.blue,
  };
}

/**
 * The full rules answer: mechanics (+ how tracking works) in one embed, the rulebook in a second.
 * `origin` and `eventUrl` are the READER's clan's — a co-host plays from home, so its members are
 * sent to their own site. `footer` is the provenance line the caller stamps (contextLine).
 */
export function buildRulesEmbeds(
  t: DiscordDict,
  facts: RulesFacts,
  opts: {
    origin: string | null;
    eventUrl?: string;
    author?: DiscordEmbed['author'];
    fields?: DiscordEmbed['fields'];
    footer?: string;
  },
): DiscordEmbed[] {
  const message = facts.rulesMessage?.trim() || defaultRulesMessage(t, facts, opts.origin);
  const body = [message, ...(opts.footer ? ['', opts.footer] : [])];
  const embeds: DiscordEmbed[] = [
    {
      title: clamp(fmt(t.rules.title, { event: facts.event.name }), LIMIT.title),
      ...(opts.eventUrl ? { url: opts.eventUrl } : {}),
      description: clamp(body.join('\n'), LIMIT.description),
      color: EMBED_COLOR.gold,
      ...(opts.author ? { author: opts.author } : {}),
      ...(opts.fields ? { fields: opts.fields } : {}),
    },
  ];
  const book = rulebookEmbed(t, facts.rulebook, opts.eventUrl);
  if (book) embeds.push(book);
  return embeds;
}
