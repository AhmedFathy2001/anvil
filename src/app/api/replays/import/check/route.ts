import { NextResponse } from 'next/server';

import { importCharacter, importedAs } from '@/lib/replayFileImport';
import { parseWho, WHO_MAX_BYTES } from '@/lib/replayFileRules';

import { fail, importGate, noStore, readCapped } from '../shared';

export const dynamic = 'force-dynamic';

/**
 * POST /api/replays/import/check { rec, who } — before a recording folder is uploaded (/replays): whether its
 * who.txt (`who`, the file's text) names a character of the uploader's, and what of it is already on Anvil.
 * 200 { rsn, session, held } (`session` null when none; `held` the chunk numbers it already holds), 400 no who.txt,
 * 403 not their character. Only a hint for the page: every chunk upload checks all of it again.
 */
export async function POST(request: Request) {
  const g = await importGate(request, 'replay-import-check', 30);
  if (g instanceof NextResponse) return g;
  // A small JSON body, read capped: never a big one held whole.
  const raw = await readCapped(request, 2048);
  let body: { rec?: unknown; who?: unknown } | null = null;
  try {
    body = raw ? (JSON.parse(raw.toString('utf8')) as { rec?: unknown; who?: unknown } | null) : null;
  } catch {
    body = null;
  }
  const rec = typeof body?.rec === 'number' && Number.isSafeInteger(body.rec) && body.rec > 1e11 ? body.rec : null;
  const who = typeof body?.who === 'string' && body.who.length <= WHO_MAX_BYTES ? parseWho(body.who) : null;
  if (rec == null) return fail(400, 'That isn’t an Anvil Reel recording folder.');
  if (!who) return fail(400, 'The recording’s who.txt is missing. Pick the whole recording folder (named s and a long number).');
  const c = await importCharacter(g.userId, who);
  if (!c.ok) return fail(c.status, c.error);
  const held = await importedAs(g.userId, rec);
  return NextResponse.json({ rsn: c.rsn, session: held?.sessionId ?? null, held: held?.held ?? [] }, { headers: noStore });
}
