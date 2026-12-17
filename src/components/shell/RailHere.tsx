'use client';

import ClanLink, { useClanRelativePath } from '@/components/ClanLink';
import type { SidebarGroup } from '@/lib/railTypes';
import { RailGroupList, rowClass, under } from './RailGroups';
import { RailSection } from './RailSlot';

export interface RailHereRow {
  href: string;
  label: string;
  count: number;
  attn: boolean;
}

/**
 * The page's "where you are" box at the top of the side panel: an event's name, how it stands, and
 * the queue waiting on it. Its pages are the event's tab bar, not listed here again.
 *
 * Always the same rows for a kind of page (lib/railHere), because the panel keeps their room from
 * the first paint and fills it in here. `groups` is for the rare page with no tab bar (a co-host's
 * staff on the host's address): its pages are listed under the rows.
 */
export default function RailHere({ title, note, rows, groups }: { title: string; note: string; rows: RailHereRow[]; groups?: SidebarGroup[] }) {
  const here = useClanRelativePath();
  return (
    <RailSection>
      <div className="flex items-center gap-2 px-1.5 pb-1">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-gold-light" title={title}>{title}</span>
        <span className="shrink-0 text-[11px] text-text-muted">{note}</span>
      </div>
      {rows.map((r) => {
        const active = r.href === rows[0]?.href ? here === r.href : under(here, r.href);
        return (
          <ClanLink key={r.href} prefetch={false} href={r.href} aria-current={active ? 'page' : undefined} className={rowClass(active)}>
            <span className="truncate">{r.label}</span>
            {r.count > 0 && (
              <span className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${r.attn ? 'bg-gold/20 text-gold-light' : 'bg-white/[0.06] text-text-muted'}`}>
                {r.count}
              </span>
            )}
          </ClanLink>
        );
      })}
      {groups && groups.length > 0 && (
        <div className="mt-2 flex flex-col gap-3">
          <RailGroupList groups={groups} here={here} />
        </div>
      )}
    </RailSection>
  );
}
