import { redirect } from 'next/navigation';

import { clanHref } from '@/lib/clanPath';

// Moved: Clan points is part of Ranks & points (app/admin/people/layout). Old links, notifications and Discord posts land here.
export default async function Moved() {
  redirect(await clanHref('/admin/people/ranks-points#points'));
}
