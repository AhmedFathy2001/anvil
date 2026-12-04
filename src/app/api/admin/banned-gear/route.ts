import { NextResponse } from 'next/server';
import { verifyTileEditorAnywhere } from '@/lib/auth';
import { libraryEditorUser } from '@/lib/guideAccess';
import { banFamily, bannedFamilies, searchItems, type ItemNames } from '@/lib/bannedGear';
import { MAX_BANNED_ITEMS } from '@/lib/gearRules';
import { getItemMapping, type MappingItem } from '@/lib/osrsItems';
import { expandShorthands } from '@/lib/taskMatch';

// The tile editor's banned-items picker (lib/bannedGear): `q` searches every item by name, `pick` is
// the family one item bans, `ids` sorts a tile's saved bans back into their families. The path still
// says banned-gear, as the rule began as banned gear.

/** The full item list (lib/osrsItems), or none when it can't be fetched: search falls back to gear. */
async function allItems(): Promise<MappingItem[]> {
  try {
    return await getItemMapping();
  } catch {
    return [];
  }
}

function namesFrom(items: MappingItem[]): ItemNames {
  const map = new Map(items.map((i) => [i.id, i.gameName ?? i.name] as [number, string]));
  return (id) => map.get(id);
}

export async function GET(request: Request) {
  const editor = (await verifyTileEditorAnywhere()) ?? (await libraryEditorUser());
  if (!editor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const q = params.get('q')?.trim() ?? '';
  if (q.length >= 2) {
    const query = q.slice(0, 60);
    return NextResponse.json({ items: searchItems(await allItems(), query, 10, [expandShorthands(query.toLowerCase())]) });
  }
  const pick = Number(params.get('pick'));
  if (Number.isInteger(pick) && pick > 0) return NextResponse.json({ family: banFamily(pick, namesFrom(await allItems())) });
  const ids = (params.get('ids') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, MAX_BANNED_ITEMS);
  return NextResponse.json({ families: ids.length ? bannedFamilies(ids, namesFrom(await allItems())) : [] });
}
