import { notFound, redirect } from 'next/navigation';

import { requirePlatformPage } from '@/lib/platformAccess';
import { staffPending } from '@/lib/staffPending';
import { INBOX_BADGE_KEY, INBOX_TABS } from '@/lib/platformNav';
import { platformBadgeMap } from '@/lib/platformNavDb';

export const dynamic = 'force-dynamic';

/**
 * The Inbox row (lib/platformNav): opens the first of its queues with something waiting, else
 * Feedback. Each queue keeps its own address, and the Inbox tab strip sits on all of them.
 */
export default async function StaffInboxPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const badges = await platformBadgeMap(await staffPending());
  const first = INBOX_TABS.find((t) => (badges[INBOX_BADGE_KEY[t.href]] ?? 0) > 0) ?? INBOX_TABS[0];
  redirect(first.href); // clan-prefix: platform -- /staff lives on the apex
}
