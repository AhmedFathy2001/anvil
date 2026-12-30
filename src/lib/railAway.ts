import { cookies } from 'next/headers';
import type { UserPayload } from '@/lib/auth';
import type { ClanContext } from '@/lib/clanContext';
import { resolveClanById } from '@/lib/clanContext';
import { clanGrant } from '@/lib/clanGrants';
import { settingsEventIdsForUser } from '@/lib/eventEditors';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { staffNavFor, type StaffNav } from '@/lib/staffNav';
import { countLiveTeamInvolvements } from '@/lib/myTeamNav';
import { getClanFeatures } from '@/lib/clanFeatures';
import { clanHasCoffer } from '@/lib/coffer';
import { clanRunsFund, fundConfigured } from '@/lib/clanFund';
import { getDiscordInviteUrl } from '@/lib/pluginConfig';
import { isCreatorSpace } from '@/lib/creatorSpaces';

/** Written by the rail (components/shell/AppRail) on every clan page: `clan:<slug>` or `creator:<slug>`. */
export const RAIL_PLACE_COOKIE = 'anvil_rail_place';

export interface RailAway {
  clan: ClanContext;
  prefix: string;
  staff: StaffNav | null;
  clanPages: { myTeams: number; coffer: boolean; fund: boolean; discordInvite: string | null };
}

/**
 * THE RAIL STAYS PUT. On Anvil's own pages (Clan Hall, Hall of Records, your settings) there is no
 * clan in the address, and the rail used to drop the clan's rows, move Anvil's to the top and list
 * your clans instead: every row in a new place, and back again on the next clan page. It now keeps
 * the clan you were last in (else your first), with its rows linking there, so the rail is the same
 * menu everywhere.
 *
 * The staff rows follow the person's real seat in that clan (clan_staff), read here because the
 * session's role belongs to the clan in the address, and there is none. Every page still checks.
 */
export async function railAwayFor(
  session: UserPayload,
  places: { id: number; slug: string; kind?: string | null }[],
): Promise<RailAway | null> {
  const usable = places.filter((p) => p.kind === 'clan' || p.kind === 'creator' || p.kind == null);
  if (usable.length === 0) return null;
  const want = (await cookies()).get(RAIL_PLACE_COOKIE)?.value;
  const key = (p: { slug: string; kind?: string | null }) => `${p.kind === 'creator' ? 'creator' : 'clan'}:${p.slug}`;
  const pick = usable.find((p) => key(p) === want) ?? usable[0];
  const clan = await resolveClanById(pick.id);
  if (!clan) return null;

  const grant = await clanGrant(clan.id, session.userId);
  const seat: UserPayload = {
    ...session,
    role: grant?.role ?? 'member',
    editorScope: grant?.editorScope ?? 'all',
    treasurerScope: grant?.treasurerScope ?? 'all',
    // That clan's boards, not this one's; the rail lists no board tabs, so it is not looked up.
    boardMoney: false,
    canEditTiles: grant?.canEditTiles === true,
    canEditGuides: grant?.canEditGuides === true,
    canCreateEvents: grant?.canCreateEvents === true,
    settingsScope: grant?.canEditSettings ? 'all' : (await settingsEventIdsForUser(session.userId, clan.id)).length > 0 ? 'assigned' : 'none',
    isOwner: grant?.isOwner === true,
    actingAs: null,
  };
  const creator = isCreatorSpace(clan);
  const [staff, myTeams, coffer, fund, discordInvite] = await Promise.all([
    staffNavFor(seat, clan),
    countLiveTeamInvolvements(session.userId, new Date(), creator ? clan.id : undefined),
    creator ? Promise.resolve(false) : getClanFeatures(clan.id).then(async (f) => f.on('coffer') && (await clanHasCoffer(clan.id))),
    !creator && fundConfigured() ? clanRunsFund(clan.id) : Promise.resolve(false),
    getDiscordInviteUrl(clan.id),
  ]);
  return { clan, prefix: clanBasePath({ slug: clan.slug, kind: clan.kind }), staff, clanPages: { myTeams, coffer, fund, discordInvite } };
}
