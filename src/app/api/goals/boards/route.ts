import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { accounts } from '@/db/schema';
import { normalizeRsn, verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { findOrCreateAccount } from '@/lib/roster';
import { isModeKey } from '@/lib/worldModes';
import { checkGoalBoardName, checkGoalDeadline } from '@/lib/goalBoardRules';
import { mayManageGoals } from '@/lib/goalBoardRules';
import { createGoalBoard, goalViewer } from '@/lib/goalBoards';
import { logStaffAccess } from '@/lib/staffAccess';

// Goals boards (lib/goalBoards). POST makes one for a character:
//   { accountId, name, deadline?: 'YYYY-MM-DD', worldModes?: string[], mainGameOff?: boolean }
// The character's verified owner may; platform staff may for any character, and may name one that
// nobody has claimed yet by `rsn` instead of `accountId` (a board prepared for a creator: it becomes
// theirs when they verify the character).

export const dynamic = 'force-dynamic';

const RSN_RE = /^[A-Za-z0-9 _-]{1,12}$/;

export async function POST(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const rl = await rateLimit(request, 'goal-boards', { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const viewer = await goalViewer(session);
  const staff = viewer.isPlatformStaff;

  let accountId = Number(body.accountId);
  if (!Number.isInteger(accountId) || accountId <= 0) {
    // Staff only: a character by name, made if nobody has seen it yet.
    const rsn = typeof body.rsn === 'string' ? body.rsn.trim() : '';
    if (!staff || !RSN_RE.test(rsn)) return NextResponse.json({ error: 'Pick one of your characters.' }, { status: 400 });
    accountId = (await findOrCreateAccount({ rsn, rsnNormalized: normalizeRsn(rsn) })).id;
  }
  // clan-scope: global -- the character exists.
  const exists = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { rsn: true, playerId: true, claimedAt: true } });
  if (!exists) return NextResponse.json({ error: 'No such character.' }, { status: 404 });
  const facts = { accountPlayerId: exists.playerId, claimedAt: exists.claimedAt };
  if (!mayManageGoals(viewer, facts)) {
    return NextResponse.json({ error: 'Only the character’s owner can make its goals boards.' }, { status: 403 });
  }

  const name = checkGoalBoardName(body.name);
  if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
  const deadline = checkGoalDeadline(body.deadline);
  if (!deadline.ok) return NextResponse.json({ error: deadline.error }, { status: 400 });
  const worldModes = Array.isArray(body.worldModes) ? body.worldModes.filter((m): m is string => typeof m === 'string' && isModeKey(m)) : [];

  const made = await createGoalBoard({
    accountId,
    name: name.value,
    endDate: deadline.value,
    worldModes,
    mainGameOff: worldModes.length > 0 && body.mainGameOff === true,
    byUserId: session.userId,
    byPlatformStaff: staff,
  });
  if (!made.ok) return NextResponse.json({ error: made.error }, { status: 400 });
  // For somebody else's character: written down, like every staff change.
  if (!mayManageGoals({ ...viewer, isPlatformStaff: false }, facts)) {
    await logStaffAccess(session.userId, { kind: 'goal_board_edit', clanId: made.host.id, term: `${exists.rsn}, ${name.value}: made the board` });
  }
  return NextResponse.json({ ok: true, eventId: made.eventId, accountId });
}
