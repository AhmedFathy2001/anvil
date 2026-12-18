'use client';

import { useClanRelativePath } from '@/components/ClanLink';
import type { SidebarGroup } from '@/lib/railTypes';
import { RailGroupList } from './RailGroups';
import { RailSection } from './RailSlot';

/**
 * An event's pages in the side panel, for the rare page with no tab bar of its own (a co-host's
 * staff on the host's address). Everywhere else an event's pages are its tab bar, and the panel
 * keeps the Events menu open with the event lit (lib/staffNav), so nothing is listed twice.
 */
export default function RailHere({ title, note, groups }: { title: string; note: string; groups: SidebarGroup[] }) {
  const here = useClanRelativePath();
  if (groups.length === 0) return null;
  return (
    <RailSection>
      <div className="mt-2 flex items-center gap-2 px-2.5 pb-1">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-gold-light" title={title}>{title}</span>
        <span className="shrink-0 text-[11px] text-text-muted">{note}</span>
      </div>
      <div className="flex flex-col gap-3">
        <RailGroupList groups={groups} here={here} />
      </div>
    </RailSection>
  );
}
