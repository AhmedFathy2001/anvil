import { NextResponse } from 'next/server';

import { importChunk } from '@/lib/replayFileImport';
import { FILE_CHUNK_MAX_BYTES, IMPORT_CHUNKS_PER_DAY, IMPORT_CHUNKS_PER_MIN, parseWho } from '@/lib/replayFileRules';
import { STORAGE_FULL } from '@/lib/replaySession';

import { binaryBody, fail, importGate, noStore, readCapped } from './shared';

export const dynamic = 'force-dynamic';

/**
 * POST /api/replays/import?rec=<folder start ms>&name=<chunk file name>&end=0|1&rsn=<who.txt name>&hash=<who.txt hash>
 * — one chunk file of a recording Anvil Reel kept on the person's PC, uploaded by hand from /replays (lib/replayFileImport).
 * The body is the file itself (application/gzip or application/octet-stream, at most 512 KB, read as it arrives and
 * cut off past the cap). Signed in, recording module open, 60 a minute and 6000 a day per person.
 *
 * 200 { session, dup, need? } kept (or already on Anvil: `dup`, `session` the recording that holds it; `need` the
 * images and settings to send to /api/replays/import/asset). 400 not a recording file, 403 a character not
 * theirs, 409 a stretch the recording rules refuse (paused, closed), 413 too large, 429 slow down (`today`: the
 * day's limit), 507 { room } storage full (nothing of theirs deleted to fit).
 */
export async function POST(request: Request) {
  const g = await importGate(request, 'replay-import', IMPORT_CHUNKS_PER_MIN, IMPORT_CHUNKS_PER_DAY);
  if (g instanceof NextResponse) return g;
  if (!binaryBody(request, ['application/gzip', 'application/x-gzip', 'application/octet-stream'])) return fail(415, 'Send the recording file itself.');
  const q = new URL(request.url).searchParams;
  const rec = q.get('rec') ?? '';
  const name = q.get('name') ?? '';
  if (!/^\d{12,14}$/.test(rec) || name.length > 80) return fail(400, 'That isn’t a recording chunk file.');
  // who.txt as the page read it, held to the same rules as the file (checked against their characters in importChunk).
  const who = parseWho(`${(q.get('rsn') ?? '').slice(0, 40)}\n${(q.get('hash') ?? '').slice(0, 24)}`);
  if (!who) return fail(400, 'The recording’s who.txt doesn’t name a character.');
  const body = await readCapped(request, FILE_CHUNK_MAX_BYTES);
  if (!body) return fail(413, 'A recording chunk is too large.');
  const r = await importChunk({
    userId: g.userId,
    recAt: Number(rec),
    name,
    end: q.get('end') === '1',
    who,
    gz: body,
  });
  if (!r.ok) return fail(r.status, r.status === 507 && r.error === STORAGE_FULL ? 'Your Anvil storage is full.' : r.error, r.room != null ? { room: r.room } : {});
  return NextResponse.json({ session: r.sessionId, dup: r.dup, ...(r.need.img.length || r.need.rl.length ? { need: r.need } : {}) }, { headers: noStore });
}
