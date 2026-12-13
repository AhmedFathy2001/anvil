import { NextResponse } from 'next/server';
import { and, desc, eq, ilike, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clans, events } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { searchSettings, visibleSettings, GUIDE_ENTRIES } from '@/lib/adminSettingsIndex';
import { settingsViewer } from '@/lib/adminSettingsViewer';
import { getClanFeatures } from '@/lib/clanFeatures';
import { currentClan } from '@/lib/clanContext';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { FEATURES } from '@/lib/features';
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
  settings: SearchResult[];
}

/**
 * THE ONE SEARCH (components/shell/GlobalSearch): everything the signed-in person can open, across
 * every clan they belong to. Your own settings; the events of your clans; and, in each clan where you
 * hold a staff seat, its admin settings, filtered by what that seat can open (lib/adminAccess, the
 * same gate the admin area enforces). A guest or member seat gets events only. The same setting in
 * several clans is ONE result with a button per clan, not a copy each.
 */
export async function GET(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in to search' }, { status: 401 });
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 80);
  if (!q) return NextResponse.json({ you: [], events: [], settings: [] } satisfies SearchResponse);

  const mine = await clansOfPerson(session.playerId, session.userId);
  const here = await currentClan();
  const rows = mine.length ? await db.select().from(clans).where(inArray(clans.id, mine.map((c) => c.id))) : [];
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

  // Events in your clans, newest first. A member sees a clan's boards; practice copies are staff scratch.
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const found = mine.length
    ? await db
        .select({ id: events.id, name: events.name, clanId: events.clanId, startDate: events.startDate })
        .from(events)
        .where(and(inArray(events.clanId, mine.map((c) => c.id)), eq(events.practice, false), ilike(events.name, like)))
        .orderBy(desc(events.id))
        .limit(8)
    : [];
  const eventResults: SearchResult[] = found.map((e) => ({
    id: `event-${e.id}`,
    label: e.name,
    detail: rowById.get(e.clanId)?.name ?? '',
    places: [{ clan: rowById.get(e.clanId)?.name ?? '', href: `${base(e.clanId)}/events/${e.id}` }],
  }));

  // Admin settings, per staff seat. The current clan uses the session's own grants (tile editing,
  // a treasurer's scope); another clan's seat is judged by its role alone, the narrower reading.
  const merged = new Map<string, SearchResult & { score: number }>();
  for (const c of mine.filter((m) => m.staff && m.role)) {
    const row = rowById.get(c.id);
    if (!row) continue;
    const access =
      here?.id === c.id
        ? { role: session.role, canEditTiles: session.canEditTiles, editorScope: session.editorScope, canEditGuides: session.canEditGuides, treasurerScope: session.treasurerScope }
        : { role: c.role!, canEditTiles: false, editorScope: 'assigned', canEditGuides: false, treasurerScope: 'assigned' };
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
    .map((r) => ({ id: r.id, label: r.label, detail: r.detail, places: r.places }));

  return NextResponse.json({ you, events: eventResults, settings } satisfies SearchResponse);
}
