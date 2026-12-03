import ClanLink from '@/components/ClanLink';
import EventApiHost from '@/components/EventApiHost';
import { notFound } from 'next/navigation';

import { ensureLabClan, LAB_CLAN_SLUG, labEvent } from '@/lib/lab';
import { hasPlatformRole } from '@/lib/clanRoles';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { CAN_WRITE, requirePlatformPage } from '@/lib/platformAccess';
import { logStaffAccess } from '@/lib/staffAccess';

import LabSessionClient from './LabSessionClient';

export const dynamic = 'force-dynamic';

/** One lab session: its board, what got credited, and what its characters pushed (lib/lab). */
export default async function StaffLabSessionPage({ params }: { params: Promise<{ eventId: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const event = await labEvent(Number((await params).eventId));
  if (!event) notFound();
  // The board shows every credit's proof (screenshots, plugin notes): written down like any staff look.
  await logStaffAccess(actor.user.userId, { kind: 'lab_board', clanId: event.clanId, term: `#${event.id} ${event.name}` });
  // The board's admin actions and "Edit tiles" use the lab clan's ordinary admin routes, which need a
  // seat on its staff. Writers get one on the way in; read-only support does not, and sees the board
  // read-only.
  const canManage = hasPlatformRole(actor.role, CAN_WRITE);
  if (canManage) await ensureLabClan(actor.user.userId);
  return (
    <div>
      {/* This page sits on the apex; the event's own API answers at the lab clan's address. */}
      <EventApiHost eventId={event.id} prefix={clanBasePath({ slug: LAB_CLAN_SLUG })} />
      <p className="mb-2 text-sm">
        <ClanLink href="/staff/lab" className="text-text-muted hover:text-gold">← Tile lab</ClanLink>
      </p>
      <LabSessionClient eventId={event.id} canManage={canManage} />
    </div>
  );
}
