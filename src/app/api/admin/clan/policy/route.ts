import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clans } from '@/db/schema';
import { requireClan } from '@/lib/clanContext';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { isGuestPolicy } from '@/lib/guestAdmission';
import { getSettingMap, setSetting } from '@/lib/settings';
import { forgetLinkCards } from '@/lib/ogKit';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { LEAVER_KEY, OUTSIDERS_KEY, isLeaverPolicy, isOutsidersMode, parseLeaverPolicy, parseOutsiders } from '@/lib/guestRules';

/**
 * How somebody gets into this clan as a guest, what happens to leavers, and whether it is listed in
 * the Clan Hall. Every clan is readable by anyone: `clans.visibility` has no switch any more.
 *
 * `guest_policy` is a column on `clans` and the rest are settings rows; the route hides the split.
 *
 * ADMIN, not moderator. Each of these changes who can reach the clan, which is the same class of
 * decision as handing out a staff seat.
 */

const SHOWCASE = 'public_showcase';

export async function GET() {
  const clan = await requireClan();
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const row = await db.query.clans.findFirst({
    where: eq(clans.id, clan.id),
    columns: { guestPolicy: true },
  });
  const settings = await getSettingMap(clan.id, [SHOWCASE, OUTSIDERS_KEY, LEAVER_KEY]);

  return NextResponse.json({
    guestPolicy: row?.guestPolicy ?? 'approval',
    // Absent means on — the same default getPublicShowcase applies.
    listed: (settings.get(SHOWCASE) || 'on') !== 'off',
    // lib/guestRules: both settings rows, with their defaults when absent.
    outsiders: parseOutsiders(settings.get(OUTSIDERS_KEY)),
    leavers: parseLeaverPolicy(settings.get(LEAVER_KEY)),
  });
}

export async function PATCH(request: Request) {
  // In-game clans only: a creator space has no roster, weeklies or coffer (lib/creatorGuard).
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const clan = await requireClan();
  // `verifyAdmin` answers the gate; the session carries who is doing it, for the audit line below.
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const actor = await verifyUser();

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  }

  const patch: { guestPolicy?: string } = {};

  if ('guestPolicy' in body) {
    if (!isGuestPolicy(body.guestPolicy)) {
      return NextResponse.json({ error: 'Guest policy must be approval, open or closed' }, { status: 400 });
    }
    patch.guestPolicy = body.guestPolicy;
  }

  if (Object.keys(patch).length > 0) {
    await db.update(clans).set(patch).where(eq(clans.id, clan.id));
  }

  if ('outsiders' in body) {
    if (!isOutsidersMode(body.outsiders)) return NextResponse.json({ error: 'Outsiders must be event or guest' }, { status: 400 });
    await setSetting(clan.id, OUTSIDERS_KEY, body.outsiders);
  }
  if ('leavers' in body) {
    if (!isLeaverPolicy(body.leavers)) return NextResponse.json({ error: 'Leavers must be ask, guest or remove' }, { status: 400 });
    await setSetting(clan.id, LEAVER_KEY, body.leavers);
  }

  if ('listed' in body) {
    await setSetting(clan.id, SHOWCASE, body.listed ? 'on' : 'off');
    // An unlisted clan drops out of /compare/clans, so its head-to-head cards go too.
    if (!body.listed) forgetLinkCards();
  }

  // WORTH RECORDING. Shutting the door on guests changes who can play, and the person who wonders why
  // should be able to find out when it changed and who changed it.
  await db
    .insert(clanAuditLog)
    .values({
      clanId: clan.id,
      eventType: 'clan_policy_changed',
      actorUserId: actor?.userId ?? null,
      newValue: JSON.stringify({
        ...patch,
        ...('listed' in body ? { listed: !!body.listed } : {}),
        ...('outsiders' in body ? { outsiders: body.outsiders } : {}),
        ...('leavers' in body ? { leavers: body.leavers } : {}),
      }),
      notes: 'who plays with the clan as a guest, and whether it is listed',
    })
    .catch(() => {});

  return NextResponse.json({ success: true });
}
