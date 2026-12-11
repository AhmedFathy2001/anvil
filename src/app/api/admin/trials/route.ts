import { NextResponse } from 'next/server';

import { verifyAdmin, verifyAdminOrModerator } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { cleanSheet, parsePastedSheet } from '@/lib/clanTrials';
import { loadSheet, saveSheet, staffList } from '@/lib/clanTrialsDb';

// GET: the sheet and the trials (moderators grade). PUT { sheet }: save the sheet (admins).
// POST { text }: read a pasted checklist into a sheet for the editor; nothing is saved.
export async function GET(request: Request) {
  const session = await verifyAdminOrModerator();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const [sheet, trials, isAdmin] = await Promise.all([loadSheet(clan.id), staffList(clan.id), verifyAdmin()]);
  return NextResponse.json({ sheet, trials, isAdmin, slug: clan.slug });
}

export async function PUT(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admins set the trial sheet.' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const b = await request.json().catch(() => null);
  const sheet = cleanSheet(b?.sheet);
  await saveSheet(clan.id, sheet);
  return NextResponse.json({ ok: true, sheet });
}

export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admins set the trial sheet.' }, { status: 403 });
  const b = await request.json().catch(() => null);
  if (typeof b?.text !== 'string' || b.text.length > 50_000) return NextResponse.json({ error: 'Paste the checklist.' }, { status: 400 });
  return NextResponse.json({ sheet: parsePastedSheet(b.text) });
}
