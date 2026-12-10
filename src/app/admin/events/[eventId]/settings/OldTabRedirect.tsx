'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { clanUrl } from '@/lib/clanFetch';

/**
 * An old Settings tab address (/settings/board and the rest) now that Settings is one page. A server
 * redirect cannot see the #setting a link carried, so this keeps it when there is one and otherwise
 * opens the tab's section.
 */
export default function OldTabRedirect({ eventId, section }: { eventId: number; section: string }) {
  const router = useRouter();
  useEffect(() => {
    const hash = window.location.hash || `#${section}`;
    router.replace(clanUrl(`/admin/events/${eventId}/settings${hash}`));
  }, [router, eventId, section]);
  return <p className="text-sm text-text-muted">Opening Settings…</p>;
}
