// The event's own sidebar.
//
// Walking into an event used to leave you looking at a sidebar about the whole clan, with the
// event's seven surfaces squeezed into a tab strip that carried no counts — you opened Sign-ups to
// find out whether anyone had signed up. Inside an event the rail IS the event: every surface with
// its live number, grouped by whether it's part of the job you're doing right now.
//
// Ordering follows the stage (lib/eventStage). Nothing is ever hidden — a live board is still
// editable and a finished one is still readable — but what isn't the job goes quiet.

import type { SidebarGroup } from '@/app/admin/_components/AdminSidebar';
import type { EventStage, StageCounts } from '@/lib/eventStage';
import type { WeeklyCounts } from '@/lib/weeklyStage';

export function eventRailGroups(opts: {
  eventId: number;
  stage: EventStage;
  counts: StageCounts;
  /** Tile-authoring editors get the board and nothing else — the rest reject them anyway. */
  tilesOnly?: boolean;
  /** A board treasurer: the money tabs and nothing else. */
  moneyOnly?: boolean;
  /** Someone below admin who may change this event's settings: that page, beside any other job. */
  settingsJob?: boolean;
  /** What this board calls its entries, lower-case (lib/tileAuthoring). */
  taskNounPlural?: string;
  /** False when the clan has the post-event survey switched off (Admin → Features). */
  surveyOn?: boolean;
  /** For an admin: a way back to the space's / clan's own settings ("Space settings"), where `!join` lives. */
  homeSettings?: { href: string; label: string } | null;
  /** For an admin before the start: a practice copy of this board (lib/practice), to watch its tiles count. */
  testBoardHref?: string | null;
}): SidebarGroup[] {
  const { eventId, stage, counts, tilesOnly, moneyOnly, settingsJob, taskNounPlural = 'tiles', surveyOn = true, homeSettings, testBoardHref } = opts;
  const base = `/admin/events/${eventId}`;

  const tiles = {
    href: `${base}/tiles`,
    label: `Board & ${taskNounPlural}`,
    icon: '▦',
    sprite: 'fireCape' as const,
    badge: counts.expectedTiles > 0 && counts.tileCount < counts.expectedTiles
      ? `${counts.tileCount}/${counts.expectedTiles}`
      : counts.tileCount,
    attn: counts.expectedTiles > 0 && counts.tileCount < counts.expectedTiles,
    matchPrefix: true,
  };
  const signups = {
    href: `${base}/signups`,
    label: 'Sign-ups',
    icon: '✎',
    sprite: 'emblem' as const,
    badge: counts.pendingSignups > 0 ? `${counts.pendingSignups} new` : counts.signupCount,
    attn: counts.pendingSignups > 0,
    matchPrefix: true,
  };
  // ONE PLACE FOR GETTING PEOPLE ONTO THE BOARD. Sign-ups, approval, fees, teams and the draft are one
  // journey (lib/joinFlow), and splitting them over two tabs meant flipping between them to answer
  // "who is in, and where". The old pages stay reachable from inside it, so they keep highlighting it.
  const players = {
    href: `${base}/players`,
    label: 'Players & teams',
    icon: '◈',
    sprite: 'bandos' as const,
    badge: counts.pendingSignups > 0 ? `${counts.pendingSignups} new` : counts.signupCount || (counts.teamCount === 0 ? 'none' : undefined),
    attn: counts.pendingSignups > 0,
    matchPrefix: true,
    alsoMatch: [`${base}/teams`, `${base}/signups`],
  };
  const stats = { href: `${base}/stats`, label: 'Stats', icon: '▲', sprite: 'stats' as const, matchPrefix: true };
  // Every proof on the board, flagged or not, newest first. Flagged ones also surface on Home; the
  // rest count automatically and this is the only place to browse them.
  const proofs = { href: `${base}/proofs`, label: 'Proofs', icon: '▣', sprite: 'clue' as const, matchPrefix: true };
  const payouts = {
    href: `${base}/payouts`,
    label: 'Prizes',
    icon: '◍',
    sprite: 'coins' as const,
    badge: counts.unpaidPayouts > 0 ? `${counts.unpaidPayouts} unpaid` : counts.payoutCount || undefined,
    attn: counts.unpaidPayouts > 0,
    matchPrefix: true,
  };
  const survey = {
    href: `${base}/survey`,
    label: 'Survey',
    icon: '☰',
    sprite: 'clue' as const,
    badge: counts.surveyResponses > 0 ? counts.surveyResponses : counts.hasSurvey ? 'ready' : 'none',
    matchPrefix: true,
  };
  const settings = { href: `${base}/settings`, label: 'Settings', icon: '⚙', sprite: 'hammer' as const, matchPrefix: true };
  // What this event posts, where, who it pings and its team channels (chat is on Settings › Chat). It was
  // reachable only from a link on Settings → Entry and the settings search.
  const discord = { href: `${base}/discord`, label: 'Discord', icon: '✉', sprite: 'discord' as const, matchPrefix: true };

  const elsewhere: SidebarGroup = {
    label: 'Elsewhere',
    items: [
      { href: '/admin/events', label: 'All events', icon: '↩' },
      { href: `/events/${eventId}`, label: 'Player view', icon: '↗' },
      ...(testBoardHref && !tilesOnly && !moneyOnly && !settingsJob ? [{ href: testBoardHref, label: 'Test this board', icon: '⚑' }] : []),
      ...(homeSettings ? [{ ...homeSettings, icon: '⚙' }] : []),
    ],
  };


  // Someone granted this board's money runs two lists: who owes an entry fee, and who is owed a
  // prize. Everything else on the rail is a surface they can't act on anyway.
  // Both flags: one person given both board jobs, so both lists.
  if (tilesOnly || moneyOnly || settingsJob) {
    return [{ label: 'This board', items: [...(tilesOnly ? [tiles] : []), ...(moneyOnly ? [signups, payouts] : []), ...(settingsJob ? [settings] : [])] }, elsewhere];
  }

  const withoutOff = (groups: SidebarGroup[]): SidebarGroup[] =>
    surveyOn
      ? groups
      : groups
          .map((g) => ({ ...g, items: g.items.filter((i) => i.href !== survey.href) }))
          .filter((g) => g.items.length > 0);

  if (stage === 'build') {
    return withoutOff([
      {
        label: 'Getting ready',
        items: [
          { href: base, label: 'Home', icon: '◉', sprite: 'casket' as const },
          tiles,
          players,
          settings,
          discord,
          survey,
        ],
      },
      { label: 'Once it starts', items: [{ ...stats, quiet: true }, { ...proofs, quiet: true }, { ...payouts, quiet: true }] },
      elsewhere,
    ]);
  }

  if (stage === 'run') {
    return withoutOff([
      {
        label: 'Live',
        items: [
          { href: base, label: 'Home', icon: '◉', sprite: 'casket' as const },
          stats,
          proofs,
          players,
        ],
      },
      { label: 'Still editable', items: [{ ...tiles, quiet: true }, { ...settings, quiet: true }, { ...discord, quiet: true }] },
      { label: 'After it ends', items: [{ ...payouts, quiet: true }, { ...survey, quiet: true }] },
      elsewhere,
    ]);
  }

  return withoutOff([
    {
      label: 'Wrapping up',
      items: [
        { href: base, label: 'Home', icon: '◉', sprite: 'casket' as const },
        payouts,
        survey,
        stats,
        proofs,
      ],
    },
    {
      label: 'Finished, read-only',
      items: [
        { ...tiles, badge: counts.tileCount, attn: false, quiet: true },
        { ...players, attn: false, quiet: true },
        { ...settings, quiet: true },
        { ...discord, quiet: true },
      ],
    },
    elsewhere,
  ]);
}

/**
 * The same rail, for a weekly competition.
 *
 * A weekly's surfaces are narrower — there's nothing to author and nobody to draft — so it gets the
 * three that exist (the leaderboard, the roster, the baselines that decide whether a gain counts)
 * and the same way back out. The point is that walking into one feels like walking into an event.
 */
export function weeklyRailGroups(opts: {
  weeklyId: number;
  stage: EventStage;
  counts: WeeklyCounts;
  /** 'solo' | 'teams' | 'clans' — names the format item (lib/competitionTeams). */
  mode?: string;
  /** An item hunt: no teams or clan sides (no Format item), and no Baselines item when it shows no stat. */
  hunt?: { hasStat: boolean };
}): SidebarGroup[] {
  const { weeklyId, stage, counts } = opts;
  const formatLabel = opts.mode === 'teams' ? 'Teams' : opts.mode === 'clans' ? 'Clans' : 'Format';
  const base = `/admin/events/weekly/${weeklyId}`;
  const missingBaselines = Math.max(0, counts.participants - counts.withBaseline);

  return [
    {
      label: stage === 'build' ? 'Getting ready' : stage === 'run' ? 'Live' : 'Wrapping up',
      items: [
        { href: base, label: stage === 'wrap' ? 'Results' : stage === 'run' ? 'Now' : 'Setup', icon: '◉' },
        {
          href: `${base}/participants`,
          label: 'Participants',
          icon: '👥',
          badge: counts.participants,
          matchPrefix: true,
        },
        ...(opts.hunt && !opts.hunt.hasStat
          ? []
          : [
              {
                href: `${base}/baselines`,
                label: 'Baselines',
                icon: '◷',
                badge: counts.flagged > 0 ? `${counts.flagged} flagged` : missingBaselines > 0 ? `${missingBaselines} missing` : undefined,
                attn: counts.flagged > 0 || missingBaselines > 0,
                matchPrefix: true,
              },
            ]),
        // Solo / teams / clan vs clan, and the teams or invited clans that go with it.
        ...(opts.hunt ? [] : [{ href: `${base}/format`, label: formatLabel, icon: '⚑', matchPrefix: true }]),
        // Name, dates, status and delete — a board has these on its Settings tab, and a competition
        // had them in a modal on a list page that no longer exists.
        { href: `${base}/settings`, label: 'Settings', icon: '⚙', matchPrefix: true },
      ],
    },
    {
      label: 'Elsewhere',
      items: [
        { href: '/admin/events', label: 'All events', icon: '↩' },
        { href: '/admin/weekly', label: 'Schedule another', icon: '＋' },
        { href: `/weekly/${weeklyId}`, label: 'Player view', icon: '↗' },
      ],
    },
  ];
}
