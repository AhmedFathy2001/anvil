'use client';

import ScrollStrip from '@/components/ScrollStrip';
import ClanLink, { useClanRelativePath } from '@/components/ClanLink';

// Pages that share one rail item (Clans + Ghost clans, Discord + Event chat, …) keep their own
// addresses — bookmarks, digests and API links still work — and get a tab strip here instead of a
// rail line each. Decided client-side: the staff layout doesn't re-render between its children.

interface Tab {
  href: string;
  label: string;
  badge?: number;
  /** Other addresses that are this tab (an Inbox tab holds its queue's own tabs). */
  match?: string[];
}

export interface StaffSection {
  tabs: Tab[];
  /** Sub-paths of a tab that are their own screen (a clan's detail page) and want no strip. */
  exact?: boolean;
  /** The strip over the others (the Inbox): drawn first, with the matching inner strip under it. */
  outer?: boolean;
}

export default function StaffSectionTabs({ sections }: { sections: StaffSection[] }) {
  const here = useClanRelativePath();
  const on = (s: StaffSection, href: string) => (s.exact ? here === href : here === href || here.startsWith(`${href}/`));
  const hit = (s: StaffSection, t: Tab) => [t.href, ...(t.match ?? [])].some((h) => on(s, h));
  // The Inbox strip, then the queue's own (Reports: character, viewer, voice).
  const outer = sections.find((s) => s.outer && s.tabs.some((t) => hit(s, t)));
  const inner = sections.find((s) => !s.outer && s.tabs.some((t) => hit(s, t)));
  if (!outer && !inner) return null;
  return (
    <>
      {outer && <Strip section={outer} hit={hit} />}
      {inner && <Strip section={inner} hit={hit} small={!!outer} />}
    </>
  );
}

function Strip({ section, hit, small = false }: { section: StaffSection; hit: (s: StaffSection, t: Tab) => boolean; small?: boolean }) {
  return (
    <ScrollStrip as="div" className={`${small ? 'mb-4 -mt-3' : 'mb-5'} flex gap-1 border-b border-card-border overflow-x-auto overflow-y-hidden scroll-quiet`}>
      {section.tabs.map((t) => {
        const active = hit(section, t);
        return (
          <ClanLink
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 transition-colors ${small ? 'px-2.5 py-1.5 text-[13px]' : 'px-3 py-2 text-sm'} ${
              active ? 'border-gold text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'
            }`}
          >
            {t.label}
            {!!t.badge && (
              <span className="ml-1.5 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold">{t.badge}</span>
            )}
          </ClanLink>
        );
      })}
    </ScrollStrip>
  );
}
