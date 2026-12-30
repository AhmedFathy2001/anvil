// What the admin dashboard should be asking you to do, in the order it should ask.
//
// The old dashboard opened with four counts — active members, active events, pending
// verifications, past events — and none of them was a decision. "Active events 3" was true and
// useless: all three were upcoming, none had a single team, and the board due to open in three
// days looked exactly like the one due in six weeks.
//
// This turns the same facts into a ranked queue of things waiting on a human, each carrying the
// reason it matters and where to go. Cleared work stays in the list as `clear` rather than
// vanishing, because a queue that only ever shows problems can't be trusted when it's empty.
//
// Pure and dependency-free (no `@/` imports) so tests/admin-attention.test.ts can run it directly
// with Node type-stripping, the same way lib/eventStage and lib/scheduleLanes do. Callers pass the
// facts in; every threshold lives here so the wording and the ordering can't drift apart.

export type Severity = 'critical' | 'warn' | 'info' | 'clear';

export interface AttentionItem {
  /** Stable id — used as a React key and to snooze one item without touching the rest. */
  key: string;
  /**
   * May this one be put down for a while?
   *
   * Not everything may. An unprepared board that opens on Friday is not a matter of opinion, and a
   * queue you can silence entirely is a queue that tells you nothing. What CAN be snoozed is the
   * work that is real, known, and not moving — a July board whose fees nobody has signed off, a
   * fortnight with nothing scheduled during a break the clan already agreed on.
   */
  snoozable: boolean;
  severity: Severity;
  /** The decision, in plain language, as a sentence someone would say out loud. */
  title: string;
  /** Why it matters — the numbers behind the headline. */
  detail: string;
  href: string;
  /** Button label. A verb, matching what happens next. */
  action: string;
}

export interface AttentionEvent {
  id: number;
  kind: 'board' | 'weekly';
  name: string;
  href: string;
  /** ISO, or null for a board nobody has dated yet. */
  startDate: string | null;
  status: 'draft' | 'upcoming' | 'running' | 'ended';
  teamCount: number;
  tileCount: number;
  /** N² for a square grid, N otherwise. 0 when the board's shape doesn't imply a count. */
  expectedTiles: number;
  /** Formats that never draft (a ladder, a solo race) must not be nagged about teams. */
  needsTeams: boolean;
}

export interface AttentionFacts {
  now: number;
  events: AttentionEvent[];
  /** Nobody has the money yet. Chase the player. */
  feesOwed: number;
  /** A mod HAS the money and it needs a second signature. Chase staff. */
  feesToSign: number;
  /** Age in days of the oldest fee still waiting, or null if none are. */
  oldestFeeDays: number | null;
  /**
   * Which events the waiting fees belong to, and whether those events are over.
   *
   * A count alone couldn't tell "someone is holding cash for the board that opens Tuesday" from
   * "a July board nobody has closed out". Both are real, but only the first is urgent, and the
   * second needs the event NAMED or you can't act on it at all.
   */
  feeEvents: { name: string; ended: boolean; count: number; href: string }[];
  pendingVerifications: number;
  /**
   * People asking to join, and clans asking to co-host — the two ways somebody knocks.
   *
   * Both were written end-to-end on the server and then surfaced nowhere a human looks. A join
   * request reached `clan_join_requests` and was read back by nothing at all; a co-host invite
   * rendered only on the Members tab, which is not a page anyone opens to find out what is waiting
   * on them. A queue nobody is shown is the same as no queue, except that the person on the other
   * end thinks they have asked.
   */
  joinRequests: number;
  /** Clans asking this one to co-host, and the event each means. */
  coHostInvites: { clan: string; event: string }[];
  /** Only an owner or admin may answer one; anybody else is told so. Absent = may answer. */
  canAnswerCoHost?: boolean;
  /**
   * Sign-ups waiting on a yes or no, and which boards they are for.
   *
   * The same omission the join queue had: a sign-up lands in `event_signups` with status 'pending'
   * and nothing anywhere says so, so the person who entered your bingo is waiting on an answer
   * nobody has been told to give. A count alone is not actionable either — "four people are waiting"
   * with no board named means opening every event to find them — so the boards ride along, exactly
   * as they do for held fees.
   */
  pendingSignups: { count: number; events: { name: string; count: number; href: string }[] };
  /**
   * Players asking to be tracked on a different character (lib/accountChangeRequests).
   *
   * Waiting on THIS clan: the boards it hosts, plus the teams it fields on somebody else's board
   * when it collects its own fees. The rule is in lib/accountChangeRules and follows the money.
   */
  accountChangeRequests: number;
  /**
   * The next stretch with nothing running at all.
   *
   * `openEnded` means it runs past the end of the window we looked at, so `days` measures how far
   * we looked rather than the schedule — say when it starts, never how long it lasts.
   */
  gap: { days: number; startsInDays: number; openEnded: boolean; startsOn: string } | null;
  /** Boards that exist but have no dates. */
  unscheduled: { id: number; name: string; href: string }[];
  /**
   * Items put down until a moment that has not arrived yet: `{ key: epoch-ms }`.
   *
   * The comment on `key` above has promised this since the queue was written — "used as a React key
   * and to snooze one item without touching the rest" — and nothing implemented it, so the stale-fee
   * card sat on somebody's dashboard every morning with no way to say "yes, I know". A queue with no
   * way to acknowledge an item is one people stop reading, which costs more than the item did.
   *
   * Per CLAN rather than per person: staff share this work, and one of them deciding the July fees
   * can wait a fortnight is a decision for the clan, not a preference in their browser.
   */
  snoozed?: Record<string, number>;
  /**
   * Can the person reading this dashboard actually OPEN the page an item sends them to?
   *
   * The queue was built for an admin and shown to everybody. A moderator without the authoring
   * capability cannot reach /admin/events at all — lib/adminAccess bounces them back to the
   * dashboard — so "Bingo #7 starts in 3 days with no teams · Build teams" was a button that
   * returned them to the page they pressed it on. Every morning, for work that was never theirs.
   *
   * A predicate rather than a role, for two reasons: this module stays free of `@/` imports so the
   * tests can type-strip it, and the caller passes the REAL routing table (redirectFor) instead of
   * a second copy of the rules that would drift from it.
   *
   * Omitted means "everything" — the admin case, and what every existing caller got.
   */
  canReach?: (href: string) => boolean;
  /**
   * Library guides updated since this clan customised its copy (lib/guides pendingUpdates). Copies
   * nobody edited follow along on their own; these are the ones waiting for somebody to say yes.
   */
  guideUpdates?: number;
  /**
   * Proofs the system flagged for a human look (submissions.flaggedReason), per board.
   *
   * They only ever showed on each event's own Overview, below the live cards — a moderator running
   * two boards had to open both to find out whether anything was waiting.
   */
  flaggedProofs?: { count: number; events: { name: string; count: number; href: string }[] };
  /** Active roster seats. A new clan has at most its owner; members only arrive when it syncs (guests can still sign up). */
  rosterSize?: number;
  /**
   * A big clan on the free plan, and what just went well there (app/admin/plan). The caller only
   * passes it right after something finished, so the card turns up on a good day, not every day.
   */
  plan?: { members: number; freeCap: number; justFinished: string } | null;
  /**
   * Live or imminent boards big enough to hit Discord's speed limit on the webhooks they post through
   * (lib/webhookPool webhookAdvice). Only the ones short of the recommended count are passed.
   */
  /**
   * Where this clan still has a Discord webhook that Anvil staff blocked for being shared with another
   * clan (lib/sharedWebhooks). Nothing posts through it until it is replaced.
   */
  blockedWebhooks?: string[];
  /** Discord channels in this clan's settings whose webhook was deleted (lib/deadWebhooks), by field label. */
  deadWebhooks?: string[];
  webhookCapacity?: {
    eventId: number;
    name: string;
    href: string;
    webhooks: number;
    recommended: number;
    reasons: string[];
    /** Discord has already said slow down: a problem now, not a forecast. */
    rateLimited: boolean;
  }[];
}

const DAY = 86_400_000;

/** Inside this many days, an unprepared event stops being a plan and becomes a problem. */
const IMMINENT_DAYS = 7;

/** A hole this long in the calendar is worth surfacing; a long weekend isn't. */
const GAP_DAYS = 5;

const RANK: Record<Severity, number> = { critical: 0, warn: 1, info: 2, clear: 3 };

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function inDays(ms: number): string {
  const days = Math.floor(ms / DAY);
  if (days >= 1) return `in ${plural(days, 'day')}`;
  const hours = Math.max(1, Math.floor(ms / 3_600_000));
  return `in ${plural(hours, 'hour')}`;
}

/**
 * The queue, most urgent first.
 *
 * Severity decides the order; ties break on how soon the thing bites, so two unprepared boards
 * sort by start date rather than by id. Everything that is genuinely fine collapses into a single
 * `clear` line at the bottom instead of one reassuring card per subsystem.
 */
export function attentionQueue(facts: AttentionFacts): AttentionItem[] {
  const items: (AttentionItem & { at: number })[] = [];

  for (const e of facts.events) {
    if (e.kind !== 'board' || !e.startDate) continue;
    if (e.status === 'ended') continue;

    const startsIn = Date.parse(e.startDate) - facts.now;
    const imminent = startsIn <= IMMINENT_DAYS * DAY;

    // Teams. A board that opens with no teams opens broken, so inside the window this is the
    // loudest thing on the page.
    if (e.needsTeams && e.teamCount === 0 && e.status !== 'running') {
      items.push({
        key: `teams-${e.id}`,
        // A board with no teams is a board that opens broken. There is no version of this that is
        // fine to be reminded about later.
        snoozable: false,
        severity: imminent ? 'critical' : 'info',
        title: imminent
          ? `${e.name} starts ${inDays(startsIn)} with no teams`
          : `${e.name} has no teams yet`,
        detail: `Nobody is drafted. Players can't be scored without a team.`,
        href: `${e.href}/players`,
        action: 'Build teams',
        at: startsIn,
      });
    }

    // Tiles. A half-drawn board is only a problem once it's about to open — before that it's
    // just work in progress, and saying so every day trains people to ignore the queue.
    if (e.expectedTiles > 0 && e.tileCount < e.expectedTiles && imminent) {
      items.push({
        key: `tiles-${e.id}`,
        snoozable: false,
        severity: e.tileCount === 0 ? 'critical' : 'warn',
        // A running board has already opened: "opens in 1 hour" (the floor of a start time in the
        // past) was wrong about the one thing the card is for. Say it is live with gaps instead.
        title:
          e.status === 'running'
            ? `${e.name} is running with ${plural(e.expectedTiles - e.tileCount, 'empty tile')}`
            : `${e.name} is short ${plural(e.expectedTiles - e.tileCount, 'tile')}`,
        detail:
          e.status === 'running'
            ? `${e.tileCount} of ${e.expectedTiles} drawn · players see the rest as blank squares`
            : startsIn > 0
              ? `${e.tileCount} of ${e.expectedTiles} drawn · opens ${inDays(startsIn)}`
              : `${e.tileCount} of ${e.expectedTiles} drawn · its start time has passed`,
        href: `${e.href}/tiles`,
        action: 'Draw tiles',
        at: startsIn,
      });
    }
  }

  // Fees a mod is already holding. Nobody chases these because the money has arrived — which is
  // exactly why they rot.
  if (facts.feesToSign > 0) {
    const live = facts.feeEvents.filter((e) => !e.ended);
    const finished = facts.feeEvents.filter((e) => e.ended);
    // Money moving for an event that hasn't happened yet is a live problem. Money left over from a
    // board that finished weeks ago is bookkeeping — real, but it should not be the loudest thing
    // on the dashboard every morning for the rest of the year.
    const onlyOldEvents = live.length === 0 && finished.length > 0;
    const named = facts.feeEvents.length === 1 ? facts.feeEvents[0] : null;

    items.push({
      key: 'fees-sign',
      // The one this was built for: money held against a board that finished in July is real and
      // should be closed out, and it is not news on the fourteenth consecutive morning.
      snoozable: true,
      severity: onlyOldEvents ? 'info' : facts.oldestFeeDays != null && facts.oldestFeeDays >= 14 ? 'warn' : 'info',
      title: onlyOldEvents
        ? `${plural(facts.feesToSign, 'fee')} left unsigned from ${
            named ? named.name : `${plural(finished.length, 'finished event')}`
          }`
        : `${plural(facts.feesToSign, 'collected fee')} waiting on a second signature`,
      detail: onlyOldEvents
        ? `The event is over and a mod still holds the money${
            facts.oldestFeeDays != null ? `, ${plural(facts.oldestFeeDays, 'day')} ago` : ''
          } — sign them off or write them off.`
        : named
          ? `A mod has the money for ${named.name}; nobody has signed it off.${
              facts.oldestFeeDays != null ? ` Oldest: ${plural(facts.oldestFeeDays, 'day')}.` : ''
            }`
          : `A mod has the money; nobody has signed it off.${
              facts.oldestFeeDays != null ? ` Oldest: ${plural(facts.oldestFeeDays, 'day')}.` : ''
            }`,
      href: named ? named.href : '/admin/fees',
      action: onlyOldEvents ? 'Close them out' : 'Review fees',
      // Stale bookkeeping sorts below anything live, however old it is.
      at: onlyOldEvents ? Number.MAX_SAFE_INTEGER : -(facts.oldestFeeDays ?? 0) * DAY,
    });
  }

  if (facts.feesOwed > 0) {
    items.push({
      key: 'fees-owed',
      snoozable: true,
      severity: 'info',
      title: `${plural(facts.feesOwed, 'fee')} still to collect`,
      detail: 'Nobody has the money yet — these are on the players.',
      href: '/admin/fees',
      action: 'Chase fees',
      at: 0,
    });
  }

  if (facts.pendingVerifications > 0) {
    items.push({
      key: 'verifications',
      // Somebody is waiting on an answer at the other end of this one.
      snoozable: false,
      severity: 'warn',
      title: `${plural(facts.pendingVerifications, 'person', 'people')} waiting on mod review`,
      detail: 'They self-reported through the plugin and can’t be scored until verified.',
      href: '/admin/people/joining',
      action: 'Review them',
      at: 0,
    });
  }

  // A hole in the schedule. Only worth raising if it's ahead of us and long enough to notice.
  // Ahead of the join queue on purpose: somebody who signed up for a board has picked a date and
  // may have paid for it, so they are waiting on a clock in a way an applicant is not.
  if (facts.pendingSignups.count > 0) {
    const boards = facts.pendingSignups.events;
    const only = boards.length === 1 ? boards[0] : null;
    items.push({
      key: 'pending-signups',
      snoozable: false,
      severity: 'warn',
      title: `${plural(facts.pendingSignups.count, 'sign-up', 'sign-ups')} waiting on you`,
      detail: only
        ? `On ${only.name}. They have entered and are waiting to be let in.`
        : `Across ${plural(boards.length, 'board', 'boards')}. They have entered and are waiting to be let in.`,
      // Straight to the one board's sign-ups when there is only one; the events list otherwise,
      // since no single tab can show four boards at once.
      href: only ? only.href : '/admin/events',
      action: 'Review',
      at: 0,
    });
  }

  if (facts.accountChangeRequests > 0) {
    items.push({
      key: 'account-change-requests',
      snoozable: false,
      severity: 'warn',
      title: `${plural(facts.accountChangeRequests, 'player wants', 'players want')} to switch character`,
      detail:
        'They have asked to be scored on another of their own accounts. Approving does the repoint ' +
        'for you and re-anchors the baseline.',
      href: '/admin/events',
      action: 'Decide',
      at: 0,
    });
  }

  if (facts.joinRequests > 0) {
    items.push({
      key: 'join-requests',
      snoozable: false,
      severity: 'warn',
      title: `${plural(facts.joinRequests, 'person', 'people')} asking to join`,
      detail: 'They asked to join, or entered one of your events as a guest, and are waiting on an answer.',
      href: '/admin/people/joining',
      action: 'Decide',
      at: 0,
    });
  }

  if (facts.rosterSize != null && facts.rosterSize <= 1) {
    items.push({
      key: 'empty-roster',
      snoozable: false,
      severity: 'warn',
      title: 'Your member list is empty',
      detail: 'Members can’t sign up for events until they’re on it. Install the Anvil RuneLite plugin, open your clan window and press the Anvil button. About two minutes.',
      // The setup wizard's in-game step, not the roster page: that page shows the empty list and
      // nothing about how to fill it, which is where four of October's eight new clans stopped.
      href: '/admin/setup',
      action: 'Show me how',
      at: 0,
    });
  }

  if (facts.flaggedProofs && facts.flaggedProofs.count > 0) {
    const boards = facts.flaggedProofs.events;
    const only = boards.length === 1 ? boards[0] : null;
    items.push({
      key: 'flagged-proofs',
      snoozable: false,
      severity: 'warn',
      title: `${plural(facts.flaggedProofs.count, 'proof', 'proofs')} flagged for a look`,
      detail: only
        ? `On ${only.name}. They already count — say they look fine, or take them out.`
        : `Across ${plural(boards.length, 'board', 'boards')}. They already count — say they look fine, or take them out.`,
      href: only ? only.href : '/admin/events',
      action: 'Check',
      at: 0,
    });
  }

  if ((facts.guideUpdates ?? 0) > 0) {
    const n = facts.guideUpdates!;
    items.push({
      key: 'guide-updates',
      snoozable: true,
      severity: 'info',
      title: `${plural(n, 'library guide')} updated since you customised ${n === 1 ? 'it' : 'them'}`,
      detail: 'Take the new version, or keep yours. Nothing changes until you choose.',
      href: '/admin/guides',
      action: 'Review',
      at: 0,
    });
  }

  if (facts.blockedWebhooks && facts.blockedWebhooks.length > 0) {
    items.push({
      key: 'blocked-webhooks',
      snoozable: false,
      severity: 'critical',
      title: 'A webhook your clan used was disabled by Anvil staff',
      detail: `It was shared with another clan, so nothing posts through it. Add a new one. Still set up in: ${facts.blockedWebhooks.join(', ')}.`,
      href: '/admin/integrations',
      action: 'Replace webhook',
      at: -2,
    });
  }

  if (facts.deadWebhooks && facts.deadWebhooks.length > 0) {
    items.push({
      key: 'dead-webhooks',
      snoozable: false,
      severity: 'critical',
      title: 'Some posts aren’t reaching your Discord',
      detail: `The webhook they use was deleted in Discord, so they go nowhere. Pick the channel again, or clear it if you don’t want these posts. Affected: ${facts.deadWebhooks.join(', ')}.`,
      href: '/admin/integrations',
      action: 'Fix the channel',
      at: -2,
    });
  }

  for (const w of facts.webhookCapacity ?? []) {
    items.push({
      key: `webhooks-${w.eventId}`,
      // A forecast may be put down; once Discord is actually refusing posts it may not.
      snoozable: !w.rateLimited,
      severity: w.rateLimited ? 'warn' : 'info',
      title: `${w.name} is big enough to hit Discord's speed limit`,
      detail: `${w.reasons.join(' · ')}. It posts through ${plural(w.webhooks, 'webhook')}; add more to that channel (recommended: ${w.recommended}) or let the bot create them.`,
      href: `${w.href}/discord#event-discord-webhooks`,
      action: 'Add webhooks',
      at: w.rateLimited ? -1 : 0,
    });
  }

  if (facts.coHostInvites.length > 0) {
    const [first] = facts.coHostInvites;
    const one = facts.coHostInvites.length === 1;
    const mayAnswer = facts.canAnswerCoHost !== false;
    items.push({
      key: 'cohost-invites',
      snoozable: false,
      severity: 'warn',
      title: one ? `${first.clan} invited you to co-host ${first.event}` : `${facts.coHostInvites.length} invites to co-host`,
      detail: !mayAnswer
        ? 'An owner or admin of your clan has to answer this.'
        : one
        ? 'Accepting gives you your own team on their board, run by your staff.'
        : `${facts.coHostInvites.map((i) => `${i.event} from ${i.clan}`).join(', ')}. Accepting gives you your own team, run by your staff.`,
      href: mayAnswer ? '/admin/events#cohost-invites' : '/events#cohost-invites',
      action: mayAnswer ? 'Answer' : 'See it',
      at: 0,
    });
  }

  if (facts.plan && facts.plan.members > facts.plan.freeCap) {
    items.push({
      key: 'plan',
      // Awareness, never pressure: always snoozable, always last, never a warning colour.
      snoozable: true,
      severity: 'info',
      title: `${facts.plan.justFinished} just wrapped up`,
      detail: `Anvil is free up to ${facts.plan.freeCap} members. Clans your size (${facts.plan.members}) keep it running for everyone with a plan, or members can chip in.`,
      href: '/admin/plan',
      action: 'See options',
      at: Number.MAX_SAFE_INTEGER,
    });
  }

  if (facts.gap && facts.gap.days >= GAP_DAYS) {
    const waiting = facts.unscheduled[0];
    items.push({
      key: 'gap',
      // A clan on a deliberate break should be able to say so once rather than every day.
      snoozable: true,
      severity: 'info',
      // An open-ended gap gets a date, not a duration: "33 days" was only ever the distance to the
      // edge of a six-week window, and would have read 47 over eight.
      // A gap that has already begun has no "last day something is on" ahead of the reader: naming
      // yesterday ("after November 14" on the 15th) reads as a stale page, so it says from today.
      title: facts.gap.openEnded
        ? facts.gap.startsInDays <= 0
          ? 'Nothing is scheduled from today on'
          : `Nothing is scheduled after ${facts.gap.startsOn}`
        : `Nothing runs for ${plural(facts.gap.days, 'day')}${
            facts.gap.startsInDays > 0 ? `, starting ${inDays(facts.gap.startsInDays * DAY)}` : ''
          }`,
      detail: waiting
        ? `${waiting.name} is written but has no dates — it would fill this.`
        : 'No board or competition covers that stretch.',
      href: waiting ? waiting.href : '/admin/schedule',
      action: waiting ? 'Give it dates' : 'Open schedule',
      at: facts.gap.startsInDays * DAY,
    });
  }

  // Drop what this reader cannot act on. Not a security boundary — every one of these pages guards
  // itself — but "needs you" has to mean YOU, or the queue is someone else's inbox and gets ignored.
  const reachable = facts.canReach
    ? items.filter((i) => !i.href.startsWith('/admin/') || facts.canReach!(i.href))
    : items;

  // Then drop what somebody has already said they know about. A snooze on an item that stopped
  // being snoozable — or one whose moment has passed — is simply ignored, so nothing needs to clean
  // the stored map up and a re-raised problem is never silently swallowed.
  const snoozed = facts.snoozed ?? {};
  const awake = reachable.filter(
    (i) => !(i.snoozable && typeof snoozed[i.key] === 'number' && snoozed[i.key] > facts.now),
  );

  const open: AttentionItem[] = awake
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.at - b.at)
    .map((entry) => {
      const { at, ...item } = entry;
      void at; // ordering only — the view never shows it
      return item;
    });

  // One honest all-clear rather than a card per quiet subsystem.
  if (open.length === 0) {
    return [
      {
        key: 'clear',
        snoozable: false,
        severity: 'clear',
        title: 'Nothing needs you',
        detail: 'No unprepared events, no fees to sign, nobody waiting on review.',
        // The one card that is always shown must always be openable, so it falls back to the page
        // every staff tier can reach rather than offering a dead "Plan ahead".
        href: facts.canReach && !facts.canReach('/admin/schedule') ? '/admin/people' : '/admin/schedule',
        action: facts.canReach && !facts.canReach('/admin/schedule') ? 'Open roster' : 'Plan ahead',
      },
    ];
  }

  return open;
}

/** How many of the queue are actually asking for something. */
export function openCount(items: AttentionItem[]): number {
  return items.filter((i) => i.severity !== 'clear').length;
}
