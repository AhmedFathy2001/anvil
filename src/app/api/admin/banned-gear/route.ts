import { NextResponse } from 'next/server';
import { verifyTileEditorAnywhere } from '@/lib/auth';
import { libraryEditorUser } from '@/lib/guideAccess';
import { banFamily, bannedFamilies, searchGear } from '@/lib/bannedGear';
import { MAX_BANNED_ITEMS } from '@/lib/gearRules';

// The tile editor's banned-gear picker (lib/bannedGear): `q` searches gear by name, `pick` is the
// family one item bans, `ids` sorts a tile's saved bans back into their families.
export async function GET(request: Request) {
  const editor = (await verifyTileEditorAnywhere()) ?? (await libraryEditorUser());
  if (!editor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const q = params.get('q')?.trim() ?? '';
  if (q.length >= 2) return NextResponse.json({ items: searchGear(q.slice(0, 60), 10) });
  const pick = Number(params.get('pick'));
  if (Number.isInteger(pick) && pick > 0) return NextResponse.json({ family: banFamily(pick) });
  const ids = (params.get('ids') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, MAX_BANNED_ITEMS);
  return NextResponse.json({ families: ids.length ? bannedFamilies(ids) : [] });
}
