'use client';

import { useSyncExternalStore } from 'react';

import ClanLink from '@/components/ClanLink';

/** Where the list keeps its own address (search, filter, sort, length) for the way back. Per tab. */
const LIST_KEY = 'anvil:members-list';

/** The members list as it stands now, remembered for "All members". `path` keeps two clans' lists apart. */
export function rememberList(url: URL): void {
  const search = new URLSearchParams(url.search);
  search.delete('who');
  try {
    sessionStorage.setItem(LIST_KEY, JSON.stringify({ path: url.pathname, search: search.toString() }));
  } catch {
    /* no storage: the plain link */
  }
}

function lastSearch(): string {
  try {
    const was = JSON.parse(sessionStorage.getItem(LIST_KEY) ?? 'null') as { path?: string; search?: string } | null;
    return was?.search && window.location.pathname.startsWith(`${was.path}/`) ? `?${was.search}` : '';
  } catch {
    return '';
  }
}

const never = () => () => {};

/** "All members" above a profile: the list as it was left, in this clan. */
export default function BackToMembers() {
  const search = useSyncExternalStore(never, lastSearch, () => '');
  return (
    <ClanLink href={`/members${search}`} className="text-sm text-text-muted hover:text-gold">
      ← All members
    </ClanLink>
  );
}
