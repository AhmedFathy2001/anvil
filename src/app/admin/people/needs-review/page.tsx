import { redirect } from 'next/navigation';

import { clanHref } from '@/lib/clanPath';

// Moved: Needs review is part of Joining (app/admin/people/layout). Old links, notifications and Discord posts land here.
export default async function Moved() {
  redirect(await clanHref('/admin/people/joining'));
}
