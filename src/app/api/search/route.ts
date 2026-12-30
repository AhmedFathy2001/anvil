import { NextResponse } from 'next/server';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, hosts, events, weeklyCompetitions } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { searchSettings, visibleSettings, GUIDE_ENTRIES } from '@/lib/adminSettingsIndex';
import { settingsViewer } from '@/lib/adminSettingsViewer';
import { getClanFeatures } from '@/lib/clanFeatures';
import { currentClan } from '@/lib/clanContext';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { FEATURES } from '@/lib/features';
import { filterGuestEvents, filterGuestWeeklies } from '@/lib/apexHome';
import { publicGuides } from '@/lib/guides';
import { isErasedStandIn } from '@/lib/erasedCharacters';
import { clanSeat } from '@/lib/seatScope';
import { eventStage } from '@/lib/eventStage';
import { eventShapeBadge } from '@/lib/utils';
import { weeklyBadge, weeklyStage } from '@/lib/weeklyStage';
import { getSetting } from '@/lib/settings';
import { clansOfPerson } from '@/lib/myClans';
import { searchMemberSettings } from '@/lib/memberSettingsIndex';
import { recordingOn } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/** One place a result opens in: a clan (its name, for the button) and the full path there. */
export interface SearchPlace {
  clan: string;
  href: string;
}

export interface SearchResult {
  id: string;
  label: string;
  detail: string;
  /** One clan: the row is the link. Several: the same setting once, with a button per clan. */
  places: SearchPlace[];
}

export interface SearchResponse {
  you: SearchResult[];
  events: SearchResult[];
  members: SearchResult[];
  guides: SearchResult[];
  settings: SearchResult[];
}

/**
 * THE ONE SEARCH (components/shell/GlobalSearch): everything the signed-in person can open, across
 * every clan they belong to. Your own settings; the events, competitions and members of your clans; guides; and, in each clan where you
 * hold a staff seat, its admin settings, filtered by what that seat can open (lib/adminAccess, the
 * same gate the admin area enforces). A guest or member seat gets events only. The same setting in
 * several clans is ONE result with a button per clan, not a copy each.
 */
export async function GET(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in to search' }, { status: 401 });
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 80);
  if (!q) return NextResponse.json({ you: [], events: [], members: [], guides: [], settings: [] } satisfies SearchResponse);

  const mine = await clansOfPerson(session.playerId, session.userId);
  const here = await currentClan();
  const rows = mine.length ? await db.select().from(hosts).where(inArray(hosts.id, mine.map((c) => c.id))) : [];
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const base = (id: number) => {
    const r = rowById.get(id);
    return r ? clanBasePath({ slug: r.slug, kind: r.kind }) : '';
  };

  // Your own settings: the same everywhere, so no clan.
  const you: SearchResult[] = searchMemberSettings(q, 5, { recording: await recordingOn() }).map((e) => ({
    id: `you-${e.id}`,
    label: e.label,
    detail: 'Your settings',
    places: [{ clan: '', href: e.href }],
  }));

  // Events and competitions in your clans. Practice copies are staff scratch; in a clan somebody only
  // guests in, the same boards their home page would show them (lib/apexHome).
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const clanIds = mine.map((c) => c.id);
  // "Hide guests from the Members page" hides them here too: these rows are that page's.
  const showsGuests = (await Promise.all(clanIds.map(async (id) => ((await getSetting(id, 'members_hide_guests')) === '1' ? [] : [id])))).flat();
  const guestOnly = new Set(mine.filter((c) => c.seat === 'guest' && !c.staff).map((c) => c.id));
  const [boards, weeklies, people, readable] = await Promise.all([
    clanIds.length
      ? db
          .select({
            id: events.id,
            name: events.name,
            clanId: events.clanId,
            visibility: events.visibility,
            startDate: events.startDate,
            endDate: events.endDate,
            forceEndedAt: events.forceEndedAt,
            format: events.format,
            scoringMode: events.scoringMode,
            boardSize: events.boardSize,
            boardCols: events.boardCols,
            rules: events.rules,
          })
          .from(events)
          .where(and(inArray(events.clanId, clanIds), eq(events.practice, false), ilike(events.name, like)))
          .orderBy(desc(events.id))
          .limit(20)
          .then((r) => filterGuestEvents(session.playerId, r, guestOnly, true))
      : [],
    clanIds.length
      ? db
          .select({
            id: weeklyCompetitions.id,
            name: weeklyCompetitions.title,
            clanId: weeklyCompetitions.clanId,
            type: weeklyCompetitions.type,
            hunt: weeklyCompetitions.hunt,
            status: weeklyCompetitions.status,
            startDate: weeklyCompetitions.startDate,
            endDate: weeklyCompetitions.endDate,
          })
          .from(weeklyCompetitions)
          .where(and(inArray(weeklyCompetitions.clanId, clanIds), ilike(weeklyCompetitions.title, like)))
          .orderBy(desc(weeklyCompetitions.id))
          .limit(20)
          .then((r) => filterGuestWeeklies(session.playerId, r, guestOnly))
      : [],
    // People on your clans' rosters, by character name: what each clan's own Members page shows you.
    clanIds.length
      ? db
          .select({ rsn: accounts.rsn, claimedAt: accounts.claimedAt, erasedAt: accounts.erasedAt, clanId: clanMemberships.clanId, rank: clanMemberships.rank, kind: clanMemberships.kind })
          .from(clanMemberships)
          .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
          .where(and(inArray(clanMemberships.clanId, clanIds), isNull(clanMemberships.leftAt), clanSeat(), ilike(accounts.rsn, like), or(eq(clanMemberships.kind, 'member'), inArray(clanMemberships.clanId, showsGuests))))
          // Names that start with what was typed first, so the cut below never drops the obvious one.
          .orderBy(asc(sql`case when ${accounts.rsn} ilike ${like.slice(1)} then 0 else 1 end`), asc(accounts.rsn))
          .limit(30)
      : [],
    publicGuides(here?.id ?? null),
  ]);
  const clanName = (id: number) => rowById.get(id)?.name ?? '';
  const STAGE = { run: { order: 0, word: 'running' }, build: { order: 1, word: 'not started' }, wrap: { order: 2, word: 'finished' } } as const;
  const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null);
  // Two events can share a name, so each row says which it is: its kind, where it stands and its date.
  const about = (clanId: number, kind: string, stage: keyof typeof STAGE, start: string | null, end: string | null) => {
    const date = stage === 'build' ? (when(start) ? `starts ${when(start)}` : 'no start date') : stage === 'run' ? (when(end) ? `running, ends ${when(end)}` : 'running') : when(end) ? `finished ${when(end)}` : 'finished';
    return [clanName(clanId), kind, date].filter(Boolean).join(', ');
  };
  const eventResults: SearchResult[] = [
    ...boards.map((e) => {
      const stage = eventStage(e);
      return { id: `event-${e.id}`, clanId: e.clanId, order: STAGE[stage].order, label: e.name, detail: about(e.clanId, eventShapeBadge(e.format, e.scoringMode, e.boardSize, e.rules, e.boardCols), stage, e.startDate, e.forceEndedAt ?? e.endDate), href: `/events/${e.id}` };
    }),
    ...weeklies.map((w) => {
      const stage = weeklyStage(w);
      return { id: `weekly-${w.id}`, clanId: w.clanId, order: STAGE[stage].order, label: w.name, detail: about(w.clanId, weeklyBadge(w.type, w.hunt), stage, w.startDate, w.endDate), href: `/weekly/${w.id}` };
    }),
  ]
    // Where you are first, then what is running, then what is coming.
    .sort((a, b) => Number(b.clanId === here?.id) - Number(a.clanId === here?.id) || a.order - b.order)
    .slice(0, 8)
    .map((r) => ({ id: r.id, label: r.label, detail: r.detail, places: [{ clan: clanName(r.clanId), href: `${base(r.clanId)}${r.href}` }] }));

  // One character in several of your clans is one row, with a button per clan.
  const starts = (rsn: string) => Number(!rsn.toLowerCase().startsWith(q.toLowerCase()));
  const byName = new Map<string, SearchResult>();
  for (const p of people.filter((x) => !isErasedStandIn(x)).sort((a, b) => Number(b.clanId === here?.id) - Number(a.clanId === here?.id) || starts(a.rsn) - starts(b.rsn))) {
    const place = { clan: clanName(p.clanId), href: `${base(p.clanId)}/members/${encodeURIComponent(p.rsn)}` };
    const had = byName.get(p.rsn.toLowerCase());
    if (had) had.places.push(place);
    else byName.set(p.rsn.toLowerCase(), { id: `member-${p.rsn.toLowerCase()}`, label: p.rsn, detail: `${p.kind === 'member' ? (p.rank ?? 'member') : 'guest'}, ${place.clan}`, places: [place] });
  }
  const members = [...byName.values()].slice(0, 6);

  const words = q.toLowerCase().split(/\s+/);
  const guideResults: SearchResult[] = readable
    .filter(({ guide: g }) => words.every((w) => `${g.title} ${g.summary}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(words.every((w) => b.guide.title.toLowerCase().includes(w))) - Number(words.every((w) => a.guide.title.toLowerCase().includes(w))))
    .slice(0, 5)
    .map(({ guide: g, origin }) => ({
      id: `guide-${g.id}`,
      label: g.title,
      detail: origin === 'clan' ? `${here?.name ?? 'Clan'} guide` : 'Guide',
      places: [{ clan: '', href: `${here ? base(here.id) || clanBasePath({ slug: here.slug, kind: here.kind }) : ''}/guides/${g.slug}` }],
    }));

  // Admin settings, per staff seat. The current clan uses the session's own grants (tile editing,
  // a treasurer's scope); another clan's seat is judged by its role alone, the narrower reading.
  const merged = new Map<string, SearchResult & { score: number }>();
  for (const c of mine.filter((m) => m.staff && m.role)) {
    const row = rowById.get(c.id);
    if (!row) continue;
    const access =
      here?.id === c.id
        ? { role: session.role, canEditTiles: session.canEditTiles, editorScope: session.editorScope, canEditGuides: session.canEditGuides, canCreateEvents: session.canCreateEvents, treasurerScope: session.treasurerScope, settingsScope: session.settingsScope }
        : { role: c.role!, canEditTiles: false, editorScope: 'assigned', canEditGuides: false, canCreateEvents: false, treasurerScope: 'assigned' };
    const flags = await getClanFeatures(c.id);
    const viewer = settingsViewer(access, FEATURES.filter((f) => flags.on(f.key)).map((f) => f.key), isCreatorSpace(row), streamsEvents(row));
    const hits = [...searchSettings(q, visibleSettings(viewer), 8), ...searchSettings(q, visibleSettings(viewer, GUIDE_ENTRIES), 2)];
    hits.forEach((e, rank) => {
      const place = { clan: row.name, href: `${base(c.id)}${e.href}` };
      const had = merged.get(e.id);
      if (had) {
        had.places.push(place);
        had.score = Math.min(had.score, rank);
      } else {
        merged.set(e.id, { id: `setting-${e.id}`, label: e.label, detail: e.section, places: [place], score: rank });
      }
    });
  }
  const settings = [...merged.values()]
    .sort((a, b) => a.score - b.score)
    .slice(0, 10)
    .map((r) => {
      // The clan you are in first, so Enter stays in it; one that only opens elsewhere says where.
      const places = [...r.places].sort((a, b) => Number(b.clan === here?.name) - Number(a.clan === here?.name));
      return { id: r.id, label: r.label, detail: places.length === 1 && places[0].clan !== here?.name ? `${r.detail}, in ${places[0].clan}` : r.detail, places };
    });

  return NextResponse.json({ you, events: eventResults, members, guides: guideResults, settings } satisfies SearchResponse);
}
