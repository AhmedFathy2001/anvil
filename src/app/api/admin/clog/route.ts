import { NextResponse } from 'next/server';
import { verifyTileEditorAnywhere } from '@/lib/auth';
import { libraryEditorUser } from '@/lib/guideAccess';
import clogData from '@/data/clog.json';
import { clogMinorIds } from '@/lib/clogMinor';

// Serves the bundled collection-log dataset (src/data/clog.json, built by scripts/build-clog-dataset.mjs)
// to the admin "generate tiles from a collection log page" flow.
//   • GET                    → { activities: [{ name, count }] } for the page picker
//   • GET ?activity=<name>   → { activity, items: [{ id, name, manualOnly, minor }] } for the exclusion checklist
// Admin-only (tile editors). The data is static and version-controlled, so it's cheap to import.

// A slot whose in-game name other slots share ("Decorative armour") is shown under its label, so an
// admin can tell which of them they're keeping; `gameName` carries the in-game spelling.
const activities = Object.fromEntries(
  Object.entries(clogData.activities as Record<string, { id: number; name: string; label?: string }[]>).map(([page, items]) => [
    page,
    items.map((it) => ({ id: it.id, name: it.label ?? it.name, gameName: it.name })),
  ]),
);
// Item IDs the plugin can't drop-track (shop/points/gamble rewards) — see build-clog-dataset.mjs.
const manualOnly = new Set<number>((clogData as { manualOnlyIds?: number[] }).manualOnlyIds ?? []);

export async function GET(request: Request) {
  // A clan's tile authors, or (on the apex, through /api/library/clog) Anvil library editors and
  // platform staff editing a clan board from /staff/boards: the same static dataset either way.
  const editor = (await verifyTileEditorAnywhere()) ?? (await libraryEditorUser());
  if (!editor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const activityParam = new URL(request.url).searchParams.get('activity');
  if (activityParam) {
    const items = activities[activityParam];
    if (!items) {
      return NextResponse.json({ error: 'Unknown collection log page' }, { status: 404 });
    }
    return NextResponse.json({
      activity: activityParam,
      // `minor`: not what a bingo means by a unique (lib/clogMinor) — the editor leaves these unticked.
      items: items.map((it) => ({ ...it, manualOnly: manualOnly.has(it.id), minor: clogMinorIds(activityParam).has(it.id) })),
    });
  }

  const list = Object.entries(activities)
    .map(([name, items]) => ({
      name,
      count: items.length,
      manualCount: items.filter((it) => manualOnly.has(it.id)).length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return NextResponse.json({
    activities: list,
    generatedAt: (clogData as { generatedAt?: string }).generatedAt ?? null,
  });
}
