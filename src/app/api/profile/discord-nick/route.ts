import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { syncRolesForClanMemberFireAndForget } from '@/lib/discord-roles';
import { discordIdOfUser, nickClansFor, setNickKeep } from '@/lib/nickKeepDb';

// PATCH /api/profile/discord-nick — { clanId: number, sync: boolean }
//
// Whether a clan's role sync sets the caller's Discord nickname to their character names. Off = they
// keep a nickname of their own there. Only for clans they hold a seat in with nickname sync on, and
// only while that clan lets members keep their own.
export async function PATCH(request: Request) {
  const session = await verifyUser();
  if (!session?.userId || session.playerId == null) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.clanId !== 'number' || typeof body?.sync !== 'boolean') {
    return NextResponse.json({ error: 'clanId and sync are required' }, { status: 400 });
  }
  const discordId = await discordIdOfUser(session.userId);
  if (!discordId) return NextResponse.json({ error: 'Sign in with Discord first.' }, { status: 409 });
  const clan = (await nickClansFor(session.playerId, discordId)).find((c) => c.clanId === body.clanId);
  if (!clan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!body.sync && !clan.allowed) {
    return NextResponse.json({ error: `${clan.name} sets everyone’s nickname to their character names.` }, { status: 403 });
  }
  await setNickKeep(clan.clanId, discordId, !body.sync);
  // Back on: put their names on now rather than at the next daily sync.
  if (body.sync) syncRolesForClanMemberFireAndForget(clan.seatId);
  return NextResponse.json({ ok: true, sync: body.sync });
}
