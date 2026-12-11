import { NextResponse } from 'next/server';
import { requireClan } from '@/lib/clanContext';
import { verifyAdmin } from '@/lib/auth';
import { loadRoleSyncConfig, syncRolesForClanMember } from '@/lib/discord-roles';
import { sweepClanRoles } from '@/lib/roleSyncSweep';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { seatInClan } from '@/lib/roster';
import { isEventSeat } from '@/lib/seatKinds';

// Bounded by realistic guild size + the per-call delay. Each member is ~3-5 Discord
// REST calls (search + get-member + a small number of PUT/DELETE), at ~150 ms each,
// so 200 members ≈ 60 s of round-trips. Well inside this route's budget.
export const maxDuration = 300;

// POST — body { memberId?: number } syncs one member; without memberId sweeps every
// active non-guest member. Mods can use this to bulk-apply after a rank-role-map
// change or to retrofit roles after first turning the feature on.
export async function POST(request: Request) {
  // In-game clans only: a creator space has no roster, weeklies or coffer (lib/creatorGuard).
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const clan = await requireClan();
  const isAdmin = await verifyAdmin();
  if (!isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const cfg = await loadRoleSyncConfig(clan.id);
  if (!cfg) {
    return NextResponse.json(
      { error: 'Discord role sync is disabled or missing credentials (DISCORD_BOT_TOKEN / discord_guild_id / discord_role_sync_enabled)' },
      { status: 400 },
    );
  }

  let body: { memberId?: number } = {};
  try {
    body = await request.json();
  } catch {
    // empty body is fine — means "sync all"
  }

  if (typeof body.memberId === 'number') {
    // THIS clan's seat, and a roster one: an event player's seat is not clan membership, so it never
    // carries a Discord role.
    const seat = await seatInClan(clan.id, body.memberId);
    if (!seat || isEventSeat(seat)) return NextResponse.json({ error: 'Member not found' }, { status: 404 });
    const report = await syncRolesForClanMember(body.memberId);
    return NextResponse.json({ mode: 'single', report });
  }

  const { bulk, total, synced, skipped, reports } = await sweepClanRoles(clan.id);

  return NextResponse.json({
    mode: 'sweep',
    // Bulk = one guild fetch + in-memory matching (Server Members Intent on). False = per-member.
    bulk,
    total,
    synced,
    skipped,
    // Resolved but nothing to give = a role-config gap (rank map / default / guest role ids)
    // or already in sync — surfaced so "it ran but nobody got a role" is diagnosable.
    noChange: reports.filter((r) => r.ok && r.added === 0 && r.removed === 0 && !r.nickSet).length,
    reports,
  });
}
