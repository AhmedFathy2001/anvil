'use client';

import ScrollStrip from '@/components/ScrollStrip';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import ClanLink, { useClanRelativePath } from '@/components/ClanLink';
import { clanUrl } from '@/lib/clanFetch';
import { revealHash } from '@/components/HashReveal';
import { boardRulesHref, searchSettings, tabHref, type BoardRulesPartInfo, type SettingsKind, type TabInfo } from '@/lib/eventSettingsTabs';
import { useSettingsTab } from './SettingsTabs';

/**
 * The Settings sections list and search box (lib/eventSettingsTabs). The list picks which section
 * shows (SettingsTabs). `/` focuses the search anywhere on
 * the page; arrows move, Enter opens, Esc closes. Opening a result goes to its tab and brings the
 * setting into view with a brief ring, so "where did it go" has an answer you can see.
 */
export default function SettingsNav({ eventId, kind, tabs, boardParts = [], holder = false, discord = false }: { eventId: number; kind: SettingsKind; tabs: TabInfo[]; boardParts?: BoardRulesPartInfo[]; /** May change settings, is no admin (eventSettingsTabs holderTabsFor). */ holder?: boolean; /** List the event's Discord page (a page of its own) after Chat. */ discord?: boolean }) {
  const router = useRouter();
  const pathname = useClanRelativePath();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const sideInput = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => searchSettings(q, eventId, kind, undefined, holder), [q, eventId, kind, holder]);

  // `/` from anywhere that isn't already a text field.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      (sideInput.current?.offsetParent ? sideInput : input).current?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Arriving with #setting (a search result, or a link from elsewhere) is components/HashReveal's job:
  // the admin layout mounts it, and it waits for the tab to stream in, scrolls and rings the setting.

  // Which section shows (SettingsTabs): the list picks it, a search result or link opens it.
  const tabsCtx = useSettingsTab();
  const current = tabsCtx?.active ?? tabs[0]?.key;
  // Discord sits after Chat, where people look for it.
  const discordAfter = !discord ? null : tabs.some((t) => t.key === 'chat') ? 'chat' : tabs[tabs.length - 1]?.key;
  const discordHref = `/admin/events/${eventId}/discord`;

  function go(href: string) {
    setOpen(false);
    setQ('');
    input.current?.blur();
    sideInput.current?.blur();
    const [path, hash] = href.split('#');
    // This page (Settings is one page now): ring it in place rather than navigating.
    if (path === pathname && hash) {
      window.history.replaceState(null, '', `${window.location.pathname}#${hash}`);
      revealHash(hash);
      return;
    }
    router.push(clanUrl(href));
  }

  function jump(key: TabInfo['key']) {
    tabsCtx?.select(key);
  }

  const searchBox = (wide: boolean) => (
      <div className={wide ? 'relative w-full' : 'relative mb-2 ml-auto w-full sm:w-64'}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          ref={wide ? sideInput : input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((n) => Math.min(n + 1, Math.max(0, hits.length - 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((n) => Math.max(0, n - 1));
            } else if (e.key === 'Enter' && hits[sel]) {
              e.preventDefault();
              go(hits[sel].href);
            } else if (e.key === 'Escape') {
              setOpen(false);
              (e.target as HTMLInputElement).blur();
            }
          }}
          placeholder="Search settings"
          aria-label="Search settings"
          aria-expanded={open && hits.length > 0}
          aria-controls={wide ? 'settings-search-results-side' : 'settings-search-results'}
          role="combobox"
          className="h-10 w-full rounded-lg border border-card-border bg-brown-dark pl-9 pr-9 text-sm placeholder:text-text-dim focus:border-gold/60 focus:outline-none"
        />
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-card-border px-1.5 text-[11px] text-text-muted" aria-hidden>
          /
        </kbd>
        {open && q.trim() !== '' && (
          <div
            id={wide ? 'settings-search-results-side' : 'settings-search-results'}
            role="listbox"
            className={`absolute top-12 z-40 w-full min-w-[18rem] overflow-hidden rounded-xl border border-card-border bg-card-bg-hover p-1.5 shadow-[0_18px_44px_rgba(0,0,0,.55)] ${wide ? 'left-0 sm:w-96' : 'right-0 sm:w-96'}`}
          >
            {hits.length === 0 ? (
              <p className="px-3 py-2.5 text-sm text-text-muted">Nothing called that. Try a word like “reveal”, “dates” or “co-host”.</p>
            ) : (
              hits.map((h, i) => (
                <button
                  key={h.id}
                  type="button"
                  role="option"
                  aria-selected={i === sel}
                  onMouseEnter={() => setSel(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => go(h.href)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${i === sel ? 'bg-brown-light' : ''}`}
                >
                  <span className="truncate">{h.label}</span>
                  <span className={`shrink-0 text-xs ${h.elsewhere ? 'text-gold' : 'text-text-muted'}`}>
                    {h.where}
                    {h.elsewhere ? ' ↗' : ''}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
  );

  return (
    <>
      {/* Phones and narrow windows: a strip across the top. */}
      <div className="sticky top-0 z-30 -mx-1 mb-6 bg-brown-dark/95 px-1 pt-2 backdrop-blur max-lg:top-14 lg:hidden">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-card-border">
      <ScrollStrip className="-mb-px flex max-w-full flex-none gap-1 overflow-x-auto overflow-y-hidden scroll-quiet" aria-label="Settings sections">
        {tabs.map((t) => {
          const active = current === t.key;
          return (
            <Fragment key={t.key}>
              <a
                href={`#${sectionId(eventId, t.key)}`}
                onClick={(e) => {
                  e.preventDefault();
                  jump(t.key);
                }}
                aria-current={active ? 'page' : undefined}
                className={`relative whitespace-nowrap px-3 py-2.5 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center text-sm font-medium transition-colors ${active ? 'text-gold' : 'text-text-muted hover:text-foreground'}`}
              >
                {t.label}
                {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gold" aria-hidden />}
              </a>
              {discordAfter === t.key && (
                <ClanLink href={discordHref} className="whitespace-nowrap px-3 py-2.5 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center text-sm font-medium text-text-muted transition-colors hover:text-foreground">
                  Discord
                </ClanLink>
              )}
            </Fragment>
          );
        })}
        {/* One entry for the drawer on a phone's strip: its own headings name the parts. */}
        {boardParts.length > 0 && (
          <ClanLink
            href={boardRulesHref(eventId)}
            className="whitespace-nowrap border-l border-card-border px-3 py-2.5 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center text-sm font-medium text-text-muted transition-colors hover:text-foreground"
          >
            Board &amp; rules
          </ClanLink>
        )}
      </ScrollStrip>

          {searchBox(false)}
        </div>
      </div>
      {/* Wide: a list beside the sections, so the page reads as one page and not a second row of tabs. */}
      <aside className="sticky top-6 hidden self-start lg:block" aria-label="Settings sections">
        {searchBox(true)}
        <nav className="mt-4 flex flex-col border-l border-card-border">
          {tabs.map((t) => {
            const active = current === t.key;
            return (
              <Fragment key={t.key}>
                <a
                  href={`#${sectionId(eventId, t.key)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    jump(t.key);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`-ml-px border-l-2 py-1.5 pl-3 text-[13px] transition-colors ${active ? 'border-gold font-medium text-gold' : 'border-transparent text-text-muted hover:text-foreground'}`}
                >
                  {t.label}
                </a>
                {discordAfter === t.key && (
                  <ClanLink href={discordHref} className="-ml-px border-l-2 border-transparent py-1.5 pl-3 text-[13px] text-text-muted transition-colors hover:text-foreground">
                    Discord
                  </ClanLink>
                )}
              </Fragment>
            );
          })}
        </nav>
        {/* How the board plays is set on the Board, where it shows (BoardRules): listed here so nothing is missing. */}
        {boardParts.length > 0 && (
          <nav className="mt-5" aria-labelledby="settings-on-the-board">
            <p id="settings-on-the-board" className="text-[13px] font-semibold text-foreground">
              Board &amp; rules
            </p>
            <p className="mb-1.5 text-xs text-text-muted">Opens on the Board</p>
            <div className="flex flex-col border-l border-card-border">
              {boardParts.map((p) => (
                <ClanLink
                  key={p.key}
                  href={boardRulesHref(eventId, p.anchor)}
                  className="-ml-px border-l-2 border-transparent py-1.5 pl-3 text-[13px] text-text-muted transition-colors hover:text-foreground"
                >
                  {p.label}
                </ClanLink>
              ))}
            </div>
          </nav>
        )}
      </aside>
    </>
  );
}

/** A section's element id on the one Settings page: the part of its tabHref after #. */
function sectionId(eventId: number, key: TabInfo['key']): string {
  return tabHref(eventId, key).split('#')[1] ?? 'tab-event';
}
