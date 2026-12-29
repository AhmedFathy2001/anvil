import { redirect } from 'next/navigation';

import { idParam } from '@/lib/routeIds';

/** The roster is the People tab of the clan's page now; its old address keeps working. */
export default async function StaffClanMembersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string; show?: string; page?: string }> }) {
  const sp = await searchParams;
  const p = new URLSearchParams({ tab: 'people' });
  for (const k of ['q', 'show', 'page'] as const) if (typeof sp[k] === 'string' && sp[k]) p.set(k, sp[k]);
  redirect(`/staff/clans/${idParam((await params).id)}?${p}`); // clan-prefix: platform -- /staff lives on the apex
}
