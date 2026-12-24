'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import { useRevealTarget } from '@/components/HashReveal';
import type { SettingsTab } from '@/lib/eventSettingsTabs';

/**
 * ONE SECTION AT A TIME. Every section of an event's Settings is on the page (so search, links to a
 * setting and the save bar see all of them), but only the chosen one shows: the page was one
 * 7,000-pixel scroll. The section list beside it (SettingsNav) picks which; a link or a search
 * result for a setting (#reveal, #fee) opens the section that holds it, then HashReveal rings it.
 */
const Ctx = createContext<{ active: SettingsTab; select: (k: SettingsTab) => void } | null>(null);

export function useSettingsTab() {
  return useContext(Ctx);
}

export function SettingsTabsProvider({ tabs, children }: { tabs: SettingsTab[]; children: React.ReactNode }) {
  const [picked, setActive] = useState<SettingsTab>(tabs[0] ?? 'event');
  // The section can go while it is showing: choosing Solo under Teams leaves the board with no Teams
  // section, and what was in it is under Sign-ups.
  const active = tabs.includes(picked) ? picked : picked === 'joining' && tabs.includes('signups') ? 'signups' : (tabs[0] ?? 'event');

  // Which section holds this id: the section itself (#tab-joining), or any setting inside one.
  const sectionFor = useCallback((id: string): SettingsTab | null => {
    const el = document.getElementById(id);
    const sec = el?.closest<HTMLElement>('[data-settings-tab]');
    return (sec?.dataset.settingsTab as SettingsTab | undefined) ?? null;
  }, []);

  // Arriving with a hash, and every later reveal (search, links): open the section that holds it.
  useRevealTarget((id) => {
    const k = sectionFor(id);
    if (k) setActive(k);
  });

  // NO JUMP ON A TAB CLICK. This used to scroll to the very top of the page (above the event's hero)
  // on every click, and the page's height changed under it as sections of different lengths swapped.
  // Now the page stays where it is, anchored to the section list; only when the top of the settings
  // is above the screen does it come back to meet the list (whose rail is sticky, so it never moves).
  // The column's min-height (layout) keeps a short section from shrinking the page under the reader.
  const select = useCallback((k: SettingsTab) => {
    setActive(k);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#tab-${k}`);
    const root = document.querySelector<HTMLElement>('[data-settings-root]');
    if (!root) return;
    const top = root.getBoundingClientRect().top;
    // The phone's sticky section strip sits under the 56px top bar; on a desktop the rail is at top-6.
    const offset = window.matchMedia('(min-width: 1024px)').matches ? 24 : 72;
    if (top < 0) window.scrollTo({ top: window.scrollY + top - offset });
  }, []);

  return <Ctx.Provider value={{ active, select }}>{children}</Ctx.Provider>;
}

/** One section: on the page always, shown only when it is the chosen one. */
export function SettingsPane({ tab, id, labelledBy, children }: { tab: SettingsTab; id: string; labelledBy: string; children: React.ReactNode }) {
  const ctx = useSettingsTab();
  const shown = !ctx || ctx.active === tab;
  return (
    <section data-settings-tab={tab} data-reveal="top" id={id} aria-labelledby={labelledBy} hidden={!shown} className="scroll-mt-28 space-y-6">
      {children}
    </section>
  );
}
