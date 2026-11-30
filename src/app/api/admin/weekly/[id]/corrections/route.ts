import { NextResponse } from 'next/server';

import { verifyAdminOrModerator } from '@/lib/auth';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { competitionForRequest } from '@/lib/eventScope';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { addCorrection, undoCorrection } from '@/lib/weeklyCorrections';

// Staff corrections to a weekly (lib/weeklyCorrections). One route, one `action`:
//   add   { participantId, kind, ref?, delta?, reason }: take a death or a raid kill out, or move a
//         Boss Rush kill count, untimed deaths, or a skill/boss week's gain, with the reason.
//   undo  { correctionId }: the correction stops counting; the row stays, marked undone.
// Moderator and up, on this clan's own competition. Every one is written to the clan's audit log.

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const user = await verifyAdminOrModerator();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const limit = await rateLimit(request, `weekly-corrections:${user.userId}`, { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many corrections, wait a moment' }, { status: 429, headers: rateLimitHeaders(limit) });

  // Whose competition is this? Ids are global and this one came from the URL (lib/eventScope).
  const comp = await competitionForRequest(request, parseInt((await params).id, 10));
  if (!comp) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const by = { userId: user.userId };

  if (body.action === 'add') {
    const result = await addCorrection(comp, int(body.participantId) ?? -1, body, by);
    return result.ok ? NextResponse.json(result) : NextResponse.json({ error: result.error }, { status: result.status ?? 400 });
  }
  if (body.action === 'undo') {
    const result = await undoCorrection(comp, int(body.correctionId) ?? -1, by);
    return result.ok ? NextResponse.json(result) : NextResponse.json({ error: result.error }, { status: result.status ?? 400 });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
