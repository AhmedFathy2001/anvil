'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { clanUrl } from '@/lib/clanFetch';
import { BOARD_RULES_ANCHORS, boardRulesHref } from '@/lib/eventSettingsTabs';

/**
 * A link to a setting that moved to the Board & rules drawer (#reveal, #tab-rules, …): bookmarks, old
 * Discord posts and pages that still say /settings#… land on the drawer, opened at it. The hash never
 * reaches the server, so this runs here. Not on a goals board, whose settings stayed.
 */
export default function MovedSettingRedirect({ eventId, goals }: { eventId: number; goals: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (goals) return;
    const anchor = window.location.hash.replace(/^#/, '');
    if (BOARD_RULES_ANCHORS.has(anchor)) router.replace(clanUrl(boardRulesHref(eventId, anchor)));
  }, [router, eventId, goals]);
  return null;
}
