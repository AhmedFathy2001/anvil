// Is this event the one this clan means?
//
// Event ids are global and arrive from the URL, so `/events/2` on one clan's host will happily find
// another clan's event unless something asks. Nothing did: a route would take the id straight to
// tiles, teams and submissions — all of which are correctly keyed by event_id — and never establish
// whose event it was in the first place. `theafkspot/events/2` rendered Second Clan's board.
//
// ONE CHECK, AT THE TOP. Everything downstream of an event derives its clan through event_id, so a
// route that has verified the event belongs to this clan is safe for the rest of its work. That is
// the "one hop, never a copy" rule the schema is built on, and it means the guard is a single line
// per route rather than a clan filter threaded through every query in it.

import { and, eq, isNull } from 'drizzle-orm';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { db } from '@/db';
import { accounts, clanMemberships, clans, eventCohosts, eventParticipants, eventSignups, events, signupFees, users, weeklyCompetitions } from '@/db/schema';
import { currentClan, requireClan, resolveClanFromRequest } from '@/lib/clanContext';
import { canSeeEvent } from '@/lib/eventAccess';
import { resolvePluginClan, verifyPlayer, verifyPluginTokenUser, verifyUser } from '@/lib/auth';
import { labEvent } from '@/lib/lab';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { isStandingsStaff, viewerTeamIds } from '@/lib/standingsAccess';
import { clanBasePath, clanPathOf } from '@/lib/clanScopedPaths';
import { provenPath } from '@/lib/requestHeaderProof';
import { clanHref } from '@/lib/clanPath';

export type ScopedEvent = typeof events.$inferSelect;

/** The event with this id, but only if `clanId` owns it. */
export async function eventInClan(clanId: number, eventId: number): Promise<ScopedEvent | null> {
  if (!Number.isInteger(eventId)) return null;
  const [row] = await db
    .select()
    .from(events)
    .where(and(eq(events.clanId, clanId), eq(events.id, eventId)))
    .limit(1);
  return row ?? null;
}

/**
 * The event named by this id, for the clan this request is for, or null.
 *
 * Null covers both "no such event" and "that event is another clan's", deliberately — a caller must
 * not be able to tell the difference, or the 404 becomes a probe for which ids exist elsewhere.
 *
 * THE ADDRESS FIRST, THEN THE TOKEN. This used to ask the address alone, which was right when a
 * deployment was a clan and the Host always named one. On the canonical address nothing in the URL
 * does — so filing a submission, filing a starting shot and uploading its image, the three things a
 * client does outside `/api/plugin`, resolved to no clan and answered 404. A bearer token names a
 * person, whose seats name their clans, which is the same fallback every `/api/plugin` route uses
 * (lib/auth resolvePluginClan). Nothing widens: the event still has to belong to whichever clan
 * comes back, so a token cannot reach another clan's board.
 */
export async function eventForRequest(request: Request, eventId: number): Promise<ScopedEvent | null> {
  const clan = await resolvePluginClan(request);
  if (!clan) return null;
  return eventInClan(clan.id, eventId);
}

/**
 * May whoever sent this request LOOK at this event? The page's rule (canSeeEvent), for an API route.
 *
 * The viewer is the cookie session, or the person behind a plugin bearer token — one person,
 * whichever client asked. Asked signed-out first, because that is the whole answer for a public
 * event and for a public clan's own events, and it costs no identity lookup.
 *
 * TWO MORE KINDS OF PEOPLE the page rule does not name, because they reach the event through other
 * pages that poll these same routes:
 *
 *   - Anyone on one of its teams. A visiting clan's captain or team-staff seat holds no seat in the
 *     host clan, yet /team/<id> and /captain/<id> show them their team's board.
 *   - Its staff. A board-scoped editor, a co-host's staff the host let onto the board, and Anvil
 *     staff all work in /admin on an event they hold no seat for (lib/standingsAccess
 *     isStandingsStaff — the people who can already open every team's board there).
 *
 * Both were put on the event by its host; neither is an outsider guessing an id.
 */
export async function requestMaySeeEvent(request: Request, event: { id: number; clanId: number }): Promise<boolean> {
  const eventId = event.id;
  if (await canSeeEvent({ eventId, playerId: null })) return true;

  const session = await verifyUser();
  if (session && (await personMaySeeEvent(event, session))) return true;

  // The legacy player cookie names one roster row; it opens the event that row plays in.
  const legacy = await verifyPlayer();
  if (legacy) {
    const [row] = await db
      .select({ id: eventParticipants.id })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.id, legacy.playerId), eq(eventParticipants.eventId, eventId)))
      .limit(1);
    if (row) return true;
  }

  const tokenUser = await verifyPluginTokenUser(request);
  if (!tokenUser || tokenUser.userId === session?.userId) return false;
  // clan-scope: global -- the token's own person.
  const row = await db.query.users.findFirst({ where: eq(users.id, tokenUser.userId), columns: { playerId: true } });
  return personMaySeeEvent(event, { userId: tokenUser.userId, playerId: row?.playerId ?? null });
}

async function personMaySeeEvent(
  event: { id: number; clanId: number },
  person: { userId: number; playerId: number | null },
): Promise<boolean> {
  if (person.playerId != null && (await canSeeEvent({ eventId: event.id, playerId: person.playerId }))) return true;
  if ((await viewerTeamIds(event.id, person)).length > 0) return true;
  return isStandingsStaff(event, person.userId);
}

/**
 * `eventForRequest` for a READ of what the event shows — standings, gains, the recap, proofs.
 *
 * Belonging to this clan is not enough to be read: an invite-only or members-only event 404s its
 * page for an outsider (requireEventForPage), and every JSON route beside that page has to give the
 * same answer or the id in the URL is all it takes to read the board. Null for "not this clan's"
 * and for "not yours to see" alike, so the 404 says nothing about which.
 *
 * Staff WRITES keep using eventForRequest: they are gated on a role in the clan, which already
 * implies the event is theirs to see.
 */
export async function readableEventForRequest(request: Request, eventId: number): Promise<ScopedEvent | null> {
  const event = await eventForRequest(request, eventId);
  if (!event) return null;
  return (await requestMaySeeEvent(request, event)) ? event : null;
}

/**
 * The event a sign-up fee belongs to, for the clan this request is for, or null.
 *
 * Fee ids are global and arrive from the URL exactly like event ids, and the fee routes took them
 * straight to the ledger: an admin of any clan — and anyone can found one — could confirm, reset,
 * dispute or mark collected another clan's fees by id. The fee's clan is its event's, one hop, so
 * this is the same single check at the top as eventForRequest.
 */
export async function feeEventForRequest(request: Request, feeId: number): Promise<ScopedEvent | null> {
  if (!Number.isInteger(feeId)) return null;
  const [row] = await db
    .select({ eventId: eventSignups.eventId })
    .from(signupFees)
    .innerJoin(eventSignups, eq(signupFees.signupId, eventSignups.id))
    .where(eq(signupFees.id, feeId))
    .limit(1);
  return row ? eventForRequest(request, row.eventId) : null;
}

/**
 * `eventForRequest`, also answering at an accepted CO-HOST's address — for the plugin's player calls.
 *
 * A co-host's members connect the plugin to their own clan, so every call it makes for the shared
 * event arrives at `/c/<co-host>/…`: the board, the event preview, a starting shot, a drop. Only the
 * host's address answered, so on a co-hosted board the co-host's half of the players got "Couldn't
 * load the board" and their submissions 404'd. The participant PAGES already answer there
 * (requireEventForParticipantPage); this is the same for the plugin.
 *
 * `viaCohost` tells the route the address is not the host's. A clan role read off this address is
 * the co-host's, never the host's — so a route must not let a cookie session's admin/captain
 * standing act on the event through it. The plugin token (verifyPluginToken) is already co-host
 * aware and scoped to one enrolment, and is the only identity such a route should take.
 */
export async function eventForPluginRequest(
  request: Request,
  eventId: number,
): Promise<{ event: ScopedEvent; viaCohost: boolean } | null> {
  const clan = await resolvePluginClan(request);
  // A lab board needs no clan: a staffer testing one may have none picked ("All clans"), or none at all.
  if (!clan) return labEventForPluginRequest(request, eventId);
  const own = await eventInClan(clan.id, eventId);
  if (own) return { event: own, viaCohost: false };
  if (!Number.isInteger(eventId)) return null;
  const [row] = await db
    .select({ event: events })
    .from(eventCohosts)
    .innerJoin(events, eq(events.id, eventCohosts.eventId))
    .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, clan.id), eq(eventCohosts.status, 'accepted')))
    .limit(1);
  if (row) return { event: row.event, viaCohost: true };
  return labEventForPluginRequest(request, eventId);
}

/**
 * A tile-lab board (lib/lab), at whatever clan address the plugin is connected to — but only for a
 * character entered on it. `viaCohost: true` for the same reason as a co-host: no cookie role read
 * off this address means anything on a lab board.
 */
async function labEventForPluginRequest(
  request: Request,
  eventId: number,
): Promise<{ event: ScopedEvent; viaCohost: boolean } | null> {
  const event = await labEvent(eventId);
  if (!event) return null;
  const member = await resolvePluginCharacter(request);
  if (!member) return null;
  const [entered] = await db
    .select({ id: eventParticipants.id })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.accountId, member.accountId)))
    .limit(1);
  return entered ? { event, viaCohost: true } : null;
}

/** The same, for a server page: renders the not-found page rather than returning null. */
export async function requireEventForPage(eventId: number): Promise<ScopedEvent> {
  const clan = await requireClan();
  const event = await eventInClan(clan.id, eventId);
  if (!event) notFound();

  // Belonging to this clan is necessary but no longer sufficient. An event can be the clan's alone,
  // invite-only, or public, and the first two have to keep outsiders out — including outsiders who
  // guessed the id, which is why this 404s rather than explaining itself.
  const session = await verifyUser();
  if (!(await canSeeEvent({ eventId, playerId: session?.playerId ?? null }))) notFound();

  return event;
}

/**
 * A co-hosted event, as reached from a CO-HOST's address.
 *
 * An event still belongs to exactly one clan — the host — and everything that RUNS it (admin pages,
 * staff writes, grading) is answered at the host's address alone, through `requireEventForPage` and
 * `eventForRequest`. But a co-host's members are playing it from their own clan: sending them across
 * to `/c/<host>/…` drops them into a clan they have nothing to do with, under its nav, its home and
 * its roster. So the PARTICIPANT pages — the board, sign-up, recap, survey, a team's page, the draft
 * view — also answer at an accepted co-host's address.
 *
 * Only pages. `apiPrefix` is the host's prefix when the page was reached through a co-host, and the
 * page hands it to `<EventApiHost>` so the event's own API calls still go to the host's address. A
 * clan role read off the co-host's address would otherwise be asked the host's questions: a co-host
 * admin is `admin` THERE, and "is this person an admin" on an event route means of the host.
 */
export async function requireEventForParticipantPage(
  eventId: number,
): Promise<{ event: ScopedEvent; apiPrefix: string | null }> {
  // On the apex (no clan in the address) an event link still has one right answer — send it there.
  if (!(await currentClan())) await redirectToEventAddress(eventId);
  const clan = await requireClan();
  const owned = await eventInClan(clan.id, eventId);
  let event = owned;
  let apiPrefix: string | null = null;
  if (!event && Number.isInteger(eventId)) {
    const [row] = await db
      .select({ event: events, hostSlug: clans.slug, hostKind: clans.kind })
      .from(eventCohosts)
      .innerJoin(events, eq(events.id, eventCohosts.eventId))
      .innerJoin(clans, eq(clans.id, events.clanId))
      .where(
        and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, clan.id), eq(eventCohosts.status, 'accepted')),
      )
      .limit(1);
    if (row) {
      event = row.event;
      apiPrefix = clanBasePath({ slug: row.hostSlug, kind: row.hostKind });
    }
  }
  if (!event) notFound();

  const session = await verifyUser();
  if (!(await canSeeEvent({ eventId, playerId: session?.playerId ?? null }))) notFound();
  // A practice board (lib/practice) has one page of its own, for the people on it and the admins
  // (canSeeEvent above already turned everyone else away). Never at a co-host's address: it has none.
  if (event.practice) {
    if (apiPrefix) notFound();
    redirect(await clanHref(`/events/practice/${event.id}`));
  }

  return { event, apiPrefix };
}

/**
 * `anvilosrs.com/events/<id>` — an event address with no clan in it.
 *
 * Every event lives under a clan (`/c/<slug>/events/<id>`), but bare links get made: the RuneLite
 * plugin's "View event" built exactly this, and a hub release takes days to reach everybody. The id
 * names exactly one event, so the address has one right answer — redirect there, keeping the rest of
 * the path (/signup, /recap…) and the query.
 *
 * WHICH CLAN: the viewer's own when they play it from a co-hosting clan (lib/eventScope
 * requireEventForParticipantPage serves them there), otherwise the host's. Visibility is checked
 * before saying anything, so a private event 404s here exactly as it would at its own address.
 */
async function redirectToEventAddress(eventId: number): Promise<never> {
  if (!Number.isInteger(eventId)) notFound();
  // clan-scope: global -- the address names no clan; the event's own row says which one it is.
  const [row] = await db
    .select({ id: events.id, hostSlug: clans.slug, hostKind: clans.kind })
    .from(events)
    .innerJoin(clans, eq(clans.id, events.clanId))
    .where(eq(events.id, eventId))
    .limit(1);
  if (!row) notFound();
  const session = await verifyUser();
  if (!(await canSeeEvent({ eventId, playerId: session?.playerId ?? null }))) notFound();

  let target = { slug: row.hostSlug, kind: row.hostKind };
  if (session?.playerId != null) {
    // clan-scope: global -- the viewer's own accepted co-host clans for this one event.
    const [mine] = await db
      .select({ slug: clans.slug, kind: clans.kind })
      .from(eventCohosts)
      .innerJoin(clans, eq(clans.id, eventCohosts.clanId))
      .innerJoin(clanMemberships, eq(clanMemberships.clanId, eventCohosts.clanId))
      .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
      .where(
        and(
          eq(eventCohosts.eventId, eventId),
          eq(eventCohosts.status, 'accepted'),
          eq(accounts.playerId, session.playerId),
          eq(clanMemberships.kind, 'member'),
          isNull(clanMemberships.leftAt),
        ),
      )
      .limit(1);
    if (mine) target = mine;
  }

  // Only what middleware proved: an unproven path or query is the caller's own text, and this
  // echoes it into a Location header. Unknown means the bare event address.
  const proven = await provenPath(await headers());
  const path = proven?.pathname ?? `/events/${eventId}`;
  const qs = proven?.search ?? '';
  redirect(`${clanPathOf(target, path.startsWith('/events/') ? path : `/events/${eventId}`)}${qs}`);
}

// ── Weekly competitions, same story ──────────────────────────────────────────────────────────
//
// SOTW/BOTW ids are global and reach the routes from the URL exactly as event ids do, so the same
// guard applies. Kept here rather than in a file of its own because it is one question — "does this
// clan own the thing this id names?" — asked about the two kinds of thing that have ids in URLs.

/** The weekly competition with this id, but only if `clanId` owns it. */
export async function competitionInClan(clanId: number, competitionId: number) {
  if (!Number.isInteger(competitionId)) return null;
  const [row] = await db
    .select()
    .from(weeklyCompetitions)
    .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.id, competitionId)))
    .limit(1);
  return row ?? null;
}

/** The competition named by this id on the requesting clan's host, or null. */
export async function competitionForRequest(request: Request, competitionId: number) {
  const clan = await resolveClanFromRequest(request);
  if (!clan) return null;
  return competitionInClan(clan.id, competitionId);
}

/** The same, for a server page: renders the not-found page rather than returning null. */
export async function requireCompetitionForPage(competitionId: number) {
  const clan = await requireClan();
  const comp = await competitionInClan(clan.id, competitionId);
  if (!comp) notFound();
  return comp;
}
