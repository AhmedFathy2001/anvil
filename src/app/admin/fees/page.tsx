import { redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';

/** Entry fees are a section of Money now (app/admin/money). */
export default async function FeesMoved() {
  redirect(await clanHref('/admin/money#fees'));
}
