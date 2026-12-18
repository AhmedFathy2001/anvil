import { redirect } from 'next/navigation';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { clanHref } from '@/lib/clanPath';
import UsersClient from './UsersClient';

export const dynamic = 'force-dynamic';

// "Staff & roles" tab of Manage members: staff roles and ownership. The rules that give roles from
// in-game rank live on Ranks & points, beside the ladder. UsersClient's mutations are admin-gated at
// the API too. Admins only, as the tab: anyone else goes to the Roster.
export default async function ClanStaffPage() {
  if (!(await verifyAdmin())) redirect(await clanHref('/admin/people'));
  const session = await verifyUser();
  return <UsersClient currentUserId={session?.userId ?? null} />;
}
