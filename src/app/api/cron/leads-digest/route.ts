import { NextResponse } from 'next/server';
import { and, eq, isNull, notLike, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, hosts, events as eventsTable, settings, users, clans } from '@/db/schema';
import { timingSafeStrEqual } from '@/lib/auth';
import { dayKey } from '@/lib/dbTime';
import { LAB_DUMMY_LOGIN } from '@/lib/labRules';
import { buildLeadsDigest, type DayCounts, type LeadRow, type StalledPerson } from '@/lib/leadsDigest';
import { sendOpsWebhook } from '@/lib/opsWebhook';
import { sendOnboardingNudges, type NudgeOutcome } from '@/lib/onboardingNudge';
import { log } from '@/lib/logger';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { LISTING_START_SETTING } from '@/lib/clanListingStart';

// The clans that signed up and never got going.
//
// Daily. `notifyClanCreated` covers the moment one is made; this covers the moment nobody did
// anything about it. Those are different alarms: the first is news, the second is a to-do list that
// gets longer while you are not looking, and only the second is what "we are losing leads" means.
//
// SILENT WHEN THERE IS NOTHING TO SAY, like the error digest — a daily "0 stalled" is how a channel
// becomes wallpaper.
//
// NOT A STATE MACHINE. Nothing is written: no "nudged_at", no queue, no suppression. A clan leaves
// the digest by getting verified, gaining a member, or running something — by being fixed, in other
// words — and until then it keeps appearing, which is the correct behaviour for a list of people
// waiting on you. The cost of that is seeing the same clan twice; the cost of the alternative is
// forgetting one after the first mention, which is the bug this whole thing is about.

export const maxDuration = 60;

const CRON_SECRET = process.env.CRON_SECRET;

export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production' && !CRON_SECRET) {
    return NextResponse.json(
      { error: 'Server misconfigured: CRON_SECRET is required in production' },
      { status: 500 },
    );
  }
  const authHeader = request.headers.get('authorization');
  const hasValidSecret = !!CRON_SECRET && timingSafeStrEqual(authHeader ?? '', `Bearer ${CRON_SECRET}`);
  // Local dev only. In production a missing secret is a 500 above, never an open door.
  const devBypass = process.env.NODE_ENV !== 'production' && !CRON_SECRET && request.headers.get('x-vercel-cron') === '1';
  if (!hasValidSecret && !devBypass) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // clan-scope: global -- the operator's digest spans every clan by definition; a clan that has not
  // got going is invisible from inside itself.
  const rows = await db
    .select({
      id: hosts.id,
      slug: hosts.slug,
      name: hosts.name,
      inGameName: clans.inGameName,
      kind: hosts.kind,
      createdAt: hosts.createdAt,
      verifiedAt: clans.ingameNameVerifiedAt,
      // Written out rather than interpolated: drizzle renders an interpolated column unqualified
      // inside a raw fragment, and each subquery has an `id` of its own — see lib/platformView.
      members: sql<number>`(
        select count(*) from ${clanMemberships} m
        where m.clan_id = hosts.id and m.left_at is null and m.kind = 'member'
      )`,
      events: sql<number>`(select count(*) from ${eventsTable} e where e.clan_id = hosts.id and e.practice = false)`,
      listingOnly: sql<boolean>`exists (select 1 from ${settings} st where st.clan_id = hosts.id and st.key = ${LISTING_START_SETTING})`,
      ownerName: sql<string | null>`(
        select u.display_name from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
      ownerDiscordId: sql<string | null>`(
        select u.discord_id from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
      ownerEmail: sql<string | null>`(
        select u.email from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
    })
    .from(hosts)
    // LEFT: creator spaces are leads too, and have no clan half.
    .leftJoin(clans, eq(clans.id, hosts.id))
    // Platform-hidden clans (the lab) are not prospects: no owner to chase, and nobody to sell to.
    .where(and(eq(hosts.status, 'active'), eq(hosts.platformHidden, false)));

  const leads: LeadRow[] = rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    kind: r.kind,
    name: r.name,
    inGameName: r.inGameName,
    createdAt: r.createdAt,
    verified: r.verifiedAt != null,
    members: Number(r.members ?? 0),
    events: Number(r.events ?? 0),
    ownerName: r.ownerName,
    ownerDiscordId: r.ownerDiscordId,
    ownerEmail: r.ownerEmail,
    listingOnly: r.listingOnly,
  }));

  // THE OWNER'S COPY OF THE SAME LIST. The digest tells the operator a clan stalled; this tells the
  // one person who can unstall it, once (lib/onboardingNudge). Before the digest's quiet return, and
  // never allowed to fail it: a Discord hiccup must not cost the operator their morning list.
  const dryRun = new URL(request.url).searchParams.get('dry') === '1';
  let nudges: NudgeOutcome[] = [];
  try {
    // Never a creator space: the nudges are about an in-game clan's member list, which a creator
    // space does not have (lib/creatorSpaces) — "your clan's member list hasn't come in" is wrong there.
    const creators = new Set(rows.filter((r) => isCreatorSpace(r)).map((r) => r.id));
    nudges = await sendOnboardingNudges(leads.filter((l) => !creators.has(l.id)), Date.now(), { dryRun });
  } catch (err) {
    log.warn('onboarding-nudge.failed', { error: err instanceof Error ? err.message : String(err) });
  }

  // YESTERDAY IN NUMBERS, which is what replaced a Discord post per sign-in. A first sign-in has
  // nothing to act on — no character, no clan, nothing to say — so interrupting for one was noise
  // that would have buried the clan posts under any kind of launch. The count is the part worth
  // seeing, and it belongs on the message somebody already reads.
  //
  // COMPARED ON THE DATE PREFIX, not on the whole stamp. These columns hold two formats — a column
  // default writes "2026-09-10 18:00:00" and JS writes "2026-09-10T18:00:00.000Z" — and space
  // (0x20) sorts below T (0x54), so `created_at >= <an ISO cutoff>` excludes every row the database
  // wrote itself. Which is all of them: every one of these three tables gets its stamp from the
  // column default, so the whole headline would have read 0 forever. lib/dbTime says exactly this
  // and says to use dayKey, which only ever compares the ten characters both formats share.
  //
  // A calendar day rather than a rolling 24 hours, because the message says "Yesterday": the digest
  // runs once a day, so a whole finished day neither double-counts nor leaves a gap.
  const yesterday = dayKey(Date.now(), 1);
  const onDay = (col: AnyPgColumn) => sql`substr(${col}, 1, 10) = ${yesterday}`;
  // Written with the null case: a login without a Discord id is still a person.
  const notLabDummy = or(isNull(users.discordId), notLike(users.discordId, `${LAB_DUMMY_LOGIN}%`));
  const [signUps, clansCreated, charactersLinked] = await Promise.all([
    // The Supporter lab's test clanmates are not sign-ups, and the lab clan is not a new clan.
    db.select({ n: sql<number>`count(*)` }).from(users).where(and(onDay(users.createdAt), notLabDummy)).then((r) => Number(r[0]?.n ?? 0)),
    db.select({ n: sql<number>`count(*)` }).from(hosts).where(and(onDay(hosts.createdAt), eq(hosts.platformHidden, false))).then((r) => Number(r[0]?.n ?? 0)),
    db
      .select({ n: sql<number>`count(*)` })
      .from(accounts)
      .where(and(onDay(accounts.createdAt), sql`not exists (select 1 from ${users} u where u.player_id = accounts.player_id and u.discord_id like ${`${LAB_DUMMY_LOGIN}%`})`))
      .then((r) => Number(r[0]?.n ?? 0)),
  ]);
  const counts: DayCounts = { signUps, clansCreated, charactersLinked };

  // The person equivalent of a stalled clan: signed up over a day ago, and still holds no seat
  // anywhere and has linked no character. Bounded hard — this is a count with examples, not a list.
  const stalledPeople = await db
    .select({
      displayName: users.displayName,
      discordId: users.discordId,
      seats: sql<number>`(
        select count(*) from ${clanMemberships} m
        join ${accounts} a on a.id = m.account_id
        where a.player_id = users.player_id and m.left_at is null
      )`,
      characters: sql<number>`(select count(*) from ${accounts} a where a.player_id = users.player_id)`,
    })
    .from(users)
    // Same prefix comparison, same reason: "signed up before yesterday" is at least a day old.
    .where(and(sql`substr(${users.createdAt}, 1, 10) < ${yesterday}`, isNull(users.bannedAt), notLabDummy))
    .orderBy(sql`${users.createdAt} desc`)
    .limit(200);

  const people: StalledPerson[] = stalledPeople
    .filter((p) => Number(p.seats ?? 0) === 0 && Number(p.characters ?? 0) === 0)
    .map((p) => ({ displayName: p.displayName, discordId: p.discordId }));

  const embed = buildLeadsDigest({ clans: leads, counts, people }, Date.now());
  if (!embed) {
    log.info('leads-digest.quiet', { clans: leads.length });
    return NextResponse.json({ posted: false, clans: leads.length, nudges });
  }

  const posted = await sendOpsWebhook(embed);
  log.info('leads-digest.sent', { posted, ...counts, people: people.length, nudges: nudges.length });
  return NextResponse.json({ posted, ...counts, people: people.length, nudges });
}
