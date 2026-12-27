// What the bot says, in English — the source of truth every other language overlays.
//
// Same shape as the guide dictionaries in app/guide/_i18n: one object of strings, `{name}` for
// interpolation, and locale files that fill in as much as they have. Deliberately NOT `as const` —
// literal types would make every translated string a type error.
//
// What stays English no matter the locale:
//   - "Powered by Anvil" and the command names themselves (`/bingo board`). A member reading a
//     Danish answer still types the English command, and a translated command name is a command
//     nobody can find.
//   - Anything quoting the site's own UI. Same rule as the guides.
//
// Plural handling is deliberately two-form (`one` / `other`). Languages with three or more plural
// classes — Polish, Arabic, Russian — should phrase the `other` form so it reads correctly with any
// numeral (a trailing "count: {n}" construction, or a form that covers the whole range) rather than
// pick one class and be wrong for the rest.

export const en = {
  common: {
    /** Standings table with nothing in it yet. */
    noTeams: '_No teams yet._',
    moreOnSite: '+{n} more on the site',
    more: '+{n} more',
    /** Freshness stamp for numbers that come off a sweep/sync. {when} is a Discord relative
     *  timestamp, which Discord itself localises ("2 hours ago") — only the word here is translated. */
    synced: 'Synced {when}',
    bonusLegend:
      '⚡ mission bonus — earned on top of the board total, so it counts toward the score but not the percentage.',
    visitingClansOne: '🤝 {names} is a visiting clan — this board is shared.',
    visitingClansMany: '🤝 {names} are visiting clans — this board is shared.',
    visitingPlayersOne: '🤝 1 player is visiting from other clans.',
    visitingPlayersMany: '🤝 {n} players are visiting from other clans.',
    /** The provenance subtext under every answer: clan · board · phase. */
    phaseRunning: 'running',
    phaseUpcoming: 'not started',
    phaseEnded: 'ended',
    phaseDraft: 'draft',
    hostedBy: 'hosted by {clan}',
    contextVisitingTeamsOne: 'cross-clan · 1 visiting team',
    contextVisitingTeamsMany: 'cross-clan · {n} visiting teams',
    contextVisitingPlayersOne: '1 visiting player',
    contextVisitingPlayersMany: '{n} visiting players',
    /** The button that turns a private answer into a channel post. */
    shareButton: 'Share to channel',
    sharedBy: '-# Shared by {who}',
    fieldFormat: 'Format',
    fieldTeams: 'Teams',
    fieldPlayers: 'Players',
    fieldTilesDone: 'Tiles done',
    fieldTeamScore: 'Team score',
    fieldYourTiles: 'Your tiles',
    fieldAccounts: 'Accounts',
    fieldRank: 'Rank',
    fieldRoster: 'Roster',
    fieldScore: 'Score',
  },

  board: {
    title: '📋 {event}',
    starts: 'Starts {when}.',
    ends: 'Ends {when}.',
    finished: 'This board has finished.',
    notScheduled: 'Not scheduled yet.',
    hidden: 'Tiles are still hidden — the board reveals when staff open it.',
  },

  leaderboard: {
    title: '🏆 {event} — standings',
  },

  rules: {
    title: '📜 {event} — how it works',
    houseTitle: '📌 {clan} — house rules',
    houseContinues: '**The rules continue** — read them all at',
    houseFull: 'Full rules:',
    houseEventPage: '-# → [View the full rules on the event page]({url})',
    houseTrimmed: '-# Trimmed to fit Discord — ask staff for the full ruleset.',

    scoringPoints:
      '• **Scoring** — each tile is worth its own points; a team’s score is the sum of what it finished.',
    scoringTiles: '• **Scoring** — one point per tile; a team’s score is how many it finished.',
    // The game modes (lib/gameModes), one line per setting that changes how the event plays.
    modeBattleship: '• **Battleship** — every team hides a fleet under the board. Finishing a tile your team has called fires at that square on every rival’s board.',
    modeBattleshipEvery: '• **Battleship** — every team hides a fleet under the board. Finishing any tile fires at that square on every rival’s board.',
    modeBattleshipPoints: '• **Hits** — hitting a ship adds {hit} to your score, and sinking one adds {sink} more.',
    modeBattleshipEnd: '• **Early finish** — the event ends as soon as only one fleet is still afloat.',
    modeTerritory: '• **Territory war** — every region of the map is a challenge. The best result holds the region, and each one you hold earns points every hour.',
    modeTerritoryAdjacent: '• **Attacking** — you can only take regions next to ones you already hold.',
    modeTerritoryArea: '• **Areas** — holding every region of an area adds {n} an hour.',
    modeElimination: '• **Elimination** — each round lasts {hours} hours and opens its own tiles. Only what you score in this round counts, and the lowest teams go out when it ends.',
    modeEliminationJoin: '• **Knocked out** — you keep playing: you join one of the lowest teams still in.',
    modeEliminationDraft: '• **Knocked out** — you keep playing: the captains still in pick you for their teams.',
    modeEliminationOut: '• **Knocked out** — your team sits out the rest, but keeps its placing.',
    modeSnakes: '• **Shortcuts and skulls** — every step of the road is a tile. Finish the one you stand on and the die rolls you on. Shortcuts jump you ahead, skulls knock you back.',
    modeSnakesFinish: '• **Winning** — the first team over the finish wins.',
    tileRace:
      '• **Tile race** — the board is an ordered track. You advance along it; your furthest tile is your position.',
    raceEase:
      '• **Easier over time** — every {hours}h after the start, the next step gains an easier option. Either version finishes the tile.',
    raceLifelines:
      '• **Lifelines** — {n} per team for the whole race. Spend one on a tile you’re stuck on to open its easier option. You only see what it is after spending.',
    raceLifelinesWait:
      ' A lifeline works on a tile once it has been open to you for {hours}h.',
    revealScheduled:
      '• **Reveals** — tiles open on a schedule set by staff. A tile you can’t see yet simply hasn’t opened.',
    revealIntervalOne: '• **Reveals** — a tile is drawn {order} every {minutes} minutes.',
    revealIntervalMany: '• **Reveals** — {n} tiles are drawn {order} every {minutes} minutes.',
    revealOrderRandom: 'at random',
    revealOrderBoard: 'in board order',
    revealBounty:
      '• **Bounty** — exactly one tile is open at a time. The first team to finish it closes it and the next is drawn.',
    revealRotating:
      '• **Rotating** — {n} tiles stay open at once; older ones expire as new ones draw. Finish them while they’re up.',
    revealAll: '• **Reveals** — the whole board is open from the start.',
    notRevealed:
      '• **Not revealed yet** — staff open the board when the event starts. Nobody can see the tiles before then.',
    lockout: '• **Lockout** — the first team to finish a tile takes it. Nobody else can score it after that.',
    firstBonus: '• **First-finish bonus** — the first team on a tile earns {amount} extra points.',
    pieceSets:
      '• **Sets** — on a set tile each piece scores its own points as soon as your team finishes it, and the set bonus is paid when the whole set is done.',
    tierBonus:
      '• **Tier bonuses** — finish every tile in a tier for extra points: {list}. Paid on top of the board, like a mission.',
    decay:
      '• **Decay** — a tile is worth full points when it opens and slides to {pct}% over {hours}h. Early finishes score more.',
    growth: '• **Growth** — a tile starts at full value and climbs to {pct}% over {hours}h. Waiting scores more.',
    missions: '• **Missions** — extra objectives revealed mid-event, {when}. Nobody sees one before it’s announced.',
    missionWhenInterval: 'every {minutes} minutes after the event starts',
    missionWhenScheduled: 'on a schedule',
    missionWhenManual: 'when staff drop them',
    missionBonusNote:
      '-# Mission points are a **bonus** — added to your score but never to the board total, so the board can’t get longer mid-event.',
    missionAnnouncedCount: '{announced} of {total} announced so far.',
    startProofStrict:
      '• **Starting shot** — every player files one screenshot after the start, at a location drawn at the start moment. Until you file yours, submissions are refused.',
    startProofFlag:
      '• **Starting shot** — every player files one screenshot after the start, at a location drawn at the start moment. Until you file yours, anything you submit is flagged for review.',
    startProofSession:
      '-# Log out and back in first — hiscores only save on logout, so your shot must be within {minutes} minutes of a fresh login.',
    sharingChecks:
      '• **Account-sharing checks** — staff see when accounts of different players connect from the same network, when one account connects from two countries within hours, and when an account added after the start connects from another country than its owner’s other accounts or its team. Your own accounts sharing your network is expected and not flagged. Addresses are never kept, only a code for this event, deleted 30 days after it.',
    teamChoice: '• **Teams** — you pick your team when you sign up; staff approve it.',
    captainInvites: '• **Teams** — captains hand out invite links for their own side.',
    entryFee: '• **Entry fee** — {amount} per entry.',
    prizePool: '• **Prize pool** — {amount} and rising with each approved entry.',

    trackingHeading: '**Getting credit**',
    trackingPlugin: '• **With the Anvil plugin** — it submits for you. Nothing to do but play.',
    trackingHiscoresAll:
      '• **No plugin?** Every tile here reads from the **official hiscores**, so they need no client at all — but hiscores only save when you **log out**, and refresh on the hour. Play → log out → wait for the hour.',
    trackingHiscoresSome:
      '• **No plugin?** {n} of these tiles read from the **official hiscores**, so they need no client at all — but hiscores only save when you **log out**, and refresh on the hour. Play → log out → wait for the hour.',
    trackingProofAll:
      '• **Drops, kills and timed tasks** need evidence — every tile here. The plugin files it automatically; without it, upload a screenshot yourself {where}.',
    trackingProofSome:
      '• **Drops, kills and timed tasks** need evidence — {n} of these. The plugin files it automatically; without it, upload a screenshot yourself {where}.',
    trackingWhereUrl: 'from the tile on the event board: {url}',
    trackingWhereNoUrl: 'from the tile on the event board',
    trackingKeepShot:
      '-# Keep your own screenshot of anything big either way — it costs nothing and settles any dispute.',
  },

  me: {
    title: '👤 {who} — {event}',
    notEnteredTitle: '🔍 Not on this board',
    notEntered: 'You aren’t entered in **{event}**.',
    notEnteredWhere: 'Sign-ups and your profile live at {url}.',
    onTeam: 'You’re on **{team}**.',
    onTeamRanked: 'You’re on **{team}** — {place} of {total}.',
    noTeamYet: 'You’re entered but not on a team yet.',
    finishedHiddenOne: 'You’ve finished 1 tile — names show once the board is revealed.',
    finishedHiddenMany: 'You’ve finished {n} tiles — names show once the board is revealed.',
    finishedHeading: '**Tiles you finished**',
    nothingYet: 'No tiles credited to you yet.',
    // Third-person forms, used when the card is SHARED to the channel (the reader isn't the asker,
    // so "you" is the wrong person — {who} names them instead).
    notEnteredOther: '{who} isn’t entered in **{event}**.',
    onTeamOther: '{who} is on **{team}**.',
    onTeamRankedOther: '{who} is on **{team}** — {place} of {total}.',
    noTeamYetOther: '{who} is entered but not on a team yet.',
    finishedHiddenOneOther: '{who} has finished 1 tile — names show once the board is revealed.',
    finishedHiddenManyOther: '{who} has finished {n} tiles — names show once the board is revealed.',
    finishedHeadingOther: '**Tiles {who} finished**',
    nothingYetOther: 'No tiles credited to {who} yet.',
  },

  team: {
    title: '🛡️ {team}',
    noTeamsTitle: '🔍 No teams yet',
    noTeamsBody: '**{event}** has no teams on it yet.',
    noMatchTitle: '🔍 No such team',
    noMatch: 'No team on **{event}** matches "{needle}".',
    noneOfYours: 'You’re not on a team — name one to look it up.',
    teamsList: '**Teams:** {names}',
    standing: '{place} of {total} — {score}{bonus} · {pct}% of the board.',
    bonusSuffix: ' (⚡+{n} mission bonus)',
    visitingWholeTeam: '🤝 A visiting clan: {names}',
    visitingSomeOne: '🤝 1 visiting player: {names}',
    visitingSomeMany: '🤝 {n} visiting players: {names}',
    recentHeading: '**Recent tiles**',
    hiddenBoard: 'Tiles on **{event}** aren’t revealed yet — team cards open when the board does.',
  },

  // Hidden standings (lib/standingsVisibility): the host keeps the race secret until a date or the end.
  standings: {
    hiddenUntil: '🙈 Standings on **{event}** are hidden until {when}.',
    hiddenUntilEnd: '🙈 Standings on **{event}** are hidden until the event ends.',
    ownTeamOnly: 'While they’re hidden, `/bingo team` and `/bingo me` show your own team only, and only to you.',
    notYourTeam: 'Other teams’ progress is hidden until the standings are revealed. Team cards show your own team.',
  },

  apply: {
    title: '📝 {event} — getting in',
    drafted: '**You’re in** — already drafted onto a team. Nothing left to do but play.',
    approved: '**You’re signed up and approved.** You’ll be placed on a team before the event starts.',
    pending: '**Your sign-up is in** and waiting on staff to approve it. Nothing more to do.',
    open: '**Sign-ups are open.**',
    notOpenYet: '**Sign-ups haven’t opened yet.**',
    eventStarted: '**The event has started**, so sign-ups are closed. Ask staff if there is still room.',
    closed: '**Sign-ups are closed.**',
    closesIn: 'They close {when}.',
    opensIn: 'They open {when}.',
    fee: 'Entry is {amount} — staff will tell you where to send it.',
    feePerAccount: 'Entry is {amount} per account — staff will tell you where to send it.',
    /** The {amount} in fee/feePerAccount/rules.entryFee when guests pay a different fee. */
    feeSplit: '{member} for clan members, {guest} for guests',
    signUpAt: '**Sign up:** {url}',
    noAccountUrl:
      '-# Anvil doesn’t know your account yet. Link your RSN first at {url}/profile — sign-ups attach to an account, not a Discord name.',
    noAccountNoUrl:
      '-# Anvil doesn’t know your account yet. Link your RSN first on your profile page — sign-ups attach to an account, not a Discord name.',
  },

  next: {
    title: '⏭️ {event} — what’s next',
    eventStarts: '🚩 Event starts',
    eventEnds: '🏁 Event ends',
    nextTile: '🎲 Next tile drawn',
    nextMission: '⚡ Next mission',
    signupsClose: '📝 Sign-ups close',
    nothingEnded: 'Nothing left on the clock — this board has finished.',
    nothingScheduled: 'Nothing scheduled. Staff drop the next thing when they drop it.',
    hiddenMissionsOne: '-# 1 mission still to come, announced when staff drop them.',
    hiddenMissionsMany: '-# {n} missions still to come, announced when staff drop them.',
  },

  help: {
    title: '🔨 What Anvil can tell you',
    privateNote: '-# Answers are only visible to you. Use the **{share}** button under one to post it in the channel.',
    /** Per-subcommand blurbs. Keys are the subcommand names Discord registers. */
    subs: {
      board: 'The board that is running right now',
      leaderboard: 'Team standings',
      rules: 'How this board works — scoring, reveals, proof, plus the clan house rules',
      apply: 'How to get in — sign-ups, the fee, and where you stand',
      next: 'What’s coming — the next reveal, mission, or deadline',
      me: 'Your team, your tiles, your standing',
      help: 'What Anvil can tell you in here',
      team: 'A team’s card — score, roster, recent tiles',
    },
    /** The top-level `/bingo` description in Discord's own picker. */
    command: 'Anvil — check the clan board',
    optionTeamName: 'Team name (leave blank for your own team)',
  },

  errors: {
    dm: 'Run this in your clan’s Discord server — a board command needs to know which clan is asking.',
    wrongGuild:
      'This bot is connected to a different server than **{clan}**’s Anvil. Ask an admin to check the server ID under Integrations.',
    writeAtHome: 'That changes **{clan}**’s coffer, so it only works in {clan}’s own Discord server.',
    unknownCommand: 'Anvil doesn’t answer {command} — try {suggestion}.',
    commandOff: '**{clan}** has turned {command} off in this server.',
    unknownSub: 'Unknown command. Try {list}.',
    noBoards: '**{clan}** has no boards yet.',
    noBoardsStaff: 'Staff can make one at {url}/admin/events/new.',
    failed: 'Anvil hit an error answering that. An admin can check the site logs.',
    unsupported: 'That interaction type is not supported yet.',
    shareExpired: 'That answer is too old to share — run the command again.',
  },

  // Top-level command descriptions, shown in Discord's picker (localized in buildLocalizedCommands).
  commands: {
    events: 'Everything running in the clan: boards, weeklies, hunts. Pick one to see it',
    sotw: 'Skill of the Week — live standings',
    botw: 'Boss of the Week — live standings',
    eff: 'Efficiency (hours played/hours bossed) leaderboard, and where you rank',
    coffer: 'The clan coffer — balance, donors, and staff add/remove',
    clog: "Collection log — a member's count and the clan's top collectors",
    luck: "Drop luck — the clan's driest and luckiest, or a member's",
    setup: 'Read a setup guide — the overview or one step, with a link',
    guide: "Read one of the clan's game guides — raids, bossing, money making and more",
    stats: "A player's stats — levels, efficiency, collection log, PBs, luck",
  },

  // /bingo board + leaderboard when several boards are live at once.
  multi: {
    liveTitle: '📋 Live boards',
    liveIntro: '{n} boards are live right now.',
    standingsTitle: '🏆 Live standings',
    standingsIntro: 'Standings across {n} live boards.',
    teamsOne: '1 team',
    teamsMany: '{n} teams',
    leader: 'led by {team} ({score})',
  },

  // /sotw + /botw
  weekly: {
    sotwTitle: '📈 {title}',
    botwTitle: '⚔️ {title}',
    sotwEmpty: 'No Skill of the Week is running in {clan} right now.',
    botwEmpty: 'No Boss of the Week is running in {clan} right now.',
    ends: 'Ends {when}.',
    noEntries: 'No one has entered yet.',
    you: 'You: {place} of {total}.',
    youNone: "You're not entered — join in the plugin or on the site.",
    fieldMetric: 'Metric',
    fieldEntries: 'Entered',
  },

  // /events
  events: {
    none: 'Nothing is running in {clan} right now.',
    gone: 'That one isn’t running any more. Run /events again to see what is.',
    overviewTitle: '📅 Running in {clan}',
    overviewIntro: '{n} things are running. Pick one below.',
    pickPlaceholder: 'Pick an event',
    optionEvent: 'Which one (leave blank to list everything running)',
    tip: 'Tip: /events shows everything running now.',
    views: {
      leaderboard: 'Standings',
      board: 'Board',
      me: 'Me',
      rules: 'Rules',
      next: 'Next',
      apply: 'Join',
    },
  },

  // /eff
  eff: {
    title: '⚡ Efficiency — {metric}',
    empty: 'No efficiency data yet — members need a stats sweep first.',
    you: 'You: #{rank} of {total}.',
    fieldRanked: 'Ranked',
  },

  // /coffer
  coffer: {
    title: '💰 {clan} — coffer',
    none: 'No coffer yet — {clan} has recorded no gp movements.',
    available: 'Available',
    reserved: 'Reserved',
    pending: 'Pending',
    donorsHeading: '**Top donors**',
    recentHeading: '**Recent movements**',
    needAccount:
      'Link your Anvil account on the site first — coffer changes are tied to your site login, not your Discord name.',
    notStaff: 'Only treasurers, admins and owners can move the coffer.',
    badAmount: 'Give an amount to add or remove, e.g. `5m` or `2500000`.',
    outOfRange: 'That amount is out of range.',
    tooMuch:
      'The coffer only has {available} to spend, so removing {amount} would take it below zero. ' +
      'Do it on the coffer page if you mean to record it anyway.',
    added: '✅ Added {amount} to the coffer — {available} available now.',
    removed: '✅ Removed {amount} from the coffer — {available} available now.',
    addedFrom: '✅ Added {amount} from {donors} to the coffer — {available} available now.',
    notOnRoster: '{rsn} isn’t on this clan’s roster. Pick a donor from the list, or add it without one.',
  },

  // /clog
  clog: {
    title: '📖 {who} — collection log',
    notSynced: "{who} hasn't synced a collection log yet — sync it from the Anvil plugin.",
    rankLine: '#{rank} of {total} collectors in {clan}.',
    otherAccounts: '-# Other accounts: {names} — pick one with `player:`.',
    tryAccount: '-# {names} has synced — pick it with `player:`.',
    topHeading: '**Top collectors**',
    slots: 'Slots',
    collectors: 'Collectors',
    // A single boss/page (like the in-game `!log <boss>`).
    pageTitle: '📖 {who} — {page}',
    pageProgress: '**{obtained}/{total}** collected.',
    pageKc: 'KC: {kc}',
    pageHave: '**Collected**',
    pageNone: "Nothing from this page collected yet.",
    pageFull: '-# The full checklist is on the site: {url}',
    pageNotFound: 'No collection-log page matches "{q}".',
    pageNotSynced: "{who} hasn't synced a collection log, so there's nothing to show for {page}.",
  },

  // /luck
  luck: {
    boardsTitle: '🍀 {clan} — luck',
    memberTitle: '🍀 {who} — luck',
    dryHeading: '**Driest**',
    spoonedHeading: '**Luckiest**',
    emptyBoards: 'No luck data yet — members need to sync their collection logs.',
    notSynced: "{who} hasn't synced a collection log yet.",
    totalLine: 'Overall: {net} across {items} tracked drops.',
    fromLogs: 'From {n} synced logs.',
  },

  // /setup — the setup guides, rendered in part with a link to the full page (lib/discordGuides).
  guide: {
    notFound: "I don't have a guide by that name.",
    stepsHeading: '**Steps**',
    stepsField: 'Steps',
    stepTitle: 'Step {n}/{total} — {title}',
    noSuchStep: 'This guide has {total} steps — pick a number from 1 to {total}.',
    readFull: '📖 Read the full guide: {url}',
    openStep: '🔗 Open this step on the site: {url}',
    jumpHint: '-# Jump to a step: `/setup topic:{topic} step:1`',
  },

  // /guide — the clan's game guides (lib/discordGameGuides): a card that links to the full guide.
  gameGuide: {
    notFound: "I can't find that guide. Start typing its name and pick one from the list.",
    none: "This clan hasn't published any guides yet.",
    read: '📖 Read the full guide: {url}',
    category: 'Category',
    updated: 'Updated',
  },

  // /stats — the player hub (lib/discordClanCommands statsResult). /stats clog and /stats luck reuse
  // the clog/luck strings above; these are the profile, levels, efficiency, PBs and board views.
  stats: {
    profileTitle: '📊 {who} — stats',
    /** The clan standing on the profile card — replaces the old duplicate "full profile" link, since
     *  the title is already that link. Ranked by collection log, the one board everyone is on. */
    rank: '#{rank} of {total} in {clan}',
    levelsTitle: '📈 {who} — levels',
    efficiencyTitle: '⚡ {who} — efficiency',
    pbsTitle: '⏱️ {who} — personal bests',
    collectorsTitle: '📖 {clan} — top collectors',
    combat: 'Combat',
    total: 'Total level',
    clogField: 'Collection log',
    pbsField: 'Personal bests',
    ehpLine: '**Hours played** {hours}h — mostly from',
    ehbLine: '**Hours bossed** {hours}h — mostly from',
    pbsHeading: '**Personal bests**',
    viewFull: '🔗 Full profile on the site: {url}',
    noAccount: "{who} isn't on the roster with a tracked account.",
    noStats: "{who} hasn't been swept yet — no stats to show.",
    noPbs: '{who} has no personal bests recorded yet.',
    noPbActivity: 'No personal best matches "{q}".',
    noCollectors: 'No synced collection logs yet.',
    // Anyone, anywhere (lib/discordPublicStats): no clan, or a name Anvil doesn't track. The same
    // words cover a hidden character, so none of these may claim to know why there's nothing.
    signIn: 'Anvil doesn’t know your character yet. Sign in with Discord at {url} and add it, or name someone with the `player` option.',
    signInNoUrl: 'Anvil doesn’t know your character yet. Sign in to Anvil with Discord and add it, or name someone with the `player` option.',
    needsClan: 'That one is a clan leaderboard. Run it in your clan’s Discord server, or join a public clan on Anvil first.',
    badName: 'That isn’t a RuneScape name. Names are up to 12 letters, numbers, spaces and hyphens.',
    notOnHiscores: '**{who}** isn’t on the official hiscores.',
    lookupBusy: 'The hiscores are busy right now. Try again in a few seconds.',
    pluginOnly: 'Nothing to show for **{who}** here. Collection logs, personal bests and luck come from the Anvil plugin. `/stats profile` still shows levels and boss kills.',
    fromHiscores: 'From the official hiscores.',
    bossesHeading: '**Most killed**',
  },
};

export type DiscordDict = typeof en;

type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** What a locale file exports: as much or as little of `en` as it has translated. */
export type PartialDiscordDict = DeepPartial<DiscordDict>;

export default en;
