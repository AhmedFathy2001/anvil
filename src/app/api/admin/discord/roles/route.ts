import { NextResponse } from 'next/server';
import { requireClan } from '@/lib/clanContext';
import { refuseCreatorSpace } from '@/lib/creatorGuard';
import { getSetting, setSetting } from '@/lib/settings';
import { verifyAdmin, verifyAdminOrModerator } from '@/lib/auth';
import { fetchGuildRoles } from '@/lib/discord-roles';
import { isSafeAutomatedRole } from '@/lib/discordRoleSafety';


function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// Only real Discord snowflake ids (all digits) — guards against junk being saved into the config
// the role sync reads (a bad id there would just no-op, but keep it clean).
function cleanIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && /^\d+$/.test(x));
}

// GET — the guild's roles (for the picker) + which are currently assigned as default / guest roles.
// Moderators get the role list too: they may pick a competition's ping role (api/admin/weekly
// saves pingRoleId for them). The default / guest role config stays admin-only.
export async function GET() {
  const clan = await requireClan();
  const isAdmin = await verifyAdmin();
  if (!isAdmin && !(await verifyAdminOrModerator())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const roles = await fetchGuildRoles(clan.id);
  // Top-of-server first (matches Discord); drop @everyone and bot-managed roles (can't be assigned).
  const sorted = roles
    .filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, ''))
    .sort((a, b) => b.position - a.position);

  if (!isAdmin) return NextResponse.json({ roles: sorted });
  return NextResponse.json({
    roles: sorted,
    defaultRoleIds: parseIds(await getSetting(clan.id, 'discord_default_role_ids')),
    guestRoleIds: parseIds(await getSetting(clan.id, 'discord_guest_role_ids')),
  });
}

// POST — save which roles the sync gives every member (default) and every guest.
export async function POST(request: Request) {
  const clan = await requireClan();
  const isAdmin = await verifyAdmin();
  if (!isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // The roles the ROSTER sync hands out; a creator space has no roster to sync.
  const refused = refuseCreatorSpace(clan);
  if (refused) return refused;

  const body = (await request.json().catch(() => null)) as
    | { defaultRoleIds?: unknown; guestRoleIds?: unknown }
    | null;
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const defaultRoleIds = cleanIds(body.defaultRoleIds);
  const guestRoleIds = cleanIds(body.guestRoleIds);
  const requested = new Set([...defaultRoleIds, ...guestRoleIds]);
  const roles = await fetchGuildRoles(clan.id);
  const safe = new Set(
    roles
      .filter((role) => role.name !== '@everyone' && isSafeAutomatedRole(role, ''))
      .map((role) => role.id),
  );
  if ([...requested].some((id) => !safe.has(id))) {
    return NextResponse.json(
      { error: 'One of those roles is missing, bot-managed, or has administrative/moderation permissions.' },
      { status: 400 },
    );
  }

  await setSetting(clan.id, 'discord_default_role_ids', JSON.stringify(defaultRoleIds));
  await setSetting(clan.id, 'discord_guest_role_ids', JSON.stringify(guestRoleIds));

  return NextResponse.json({ success: true });
}
