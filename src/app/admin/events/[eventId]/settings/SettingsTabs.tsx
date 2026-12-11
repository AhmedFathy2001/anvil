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

export function SettingsTabsProvider({ first, children }: { first: SettingsTab; children: React.ReactNode }) {
  const [active, setActive] = useState<SettingsTab>(first);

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

  const select = useCallback((k: SettingsTab) => {
    setActive(k);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#tab-${k}`);
    window.scrollTo({ top: 0 });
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
