'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import AccountTypePicker from '@/components/AccountTypePicker';
import type { PlayerHit } from '@/components/PlayerHitRow';
import { hiscoresHitHref, sameTypedName, useHiscoresLookup } from '@/components/useHiscoresLookup';
import { rosterTypeLabel } from '@/lib/accountType';
import { noPlayerLine, type SearchType } from '@/lib/searchTypes';
import type { SearchResponse, SearchResult } from '@/app/api/search/route';

/** The rail's search button and the dialog are separate; this is how one opens the other. */
const OPEN_EVENT = 'anvil:open-search';

export function openGlobalSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Anvil's own pages, matched here: they are the same for everyone. */
const ANVIL_PAGES: { label: string; href: string; words: string }[] = [
  { label: 'Clan Hall', href: '/clans', words: 'clans find join start clan hall' },
  { label: 'Hall of Records', href: '/leaderboard', words: 'records leaderboard hiscores top' },
  { label: 'Challenges', href: '/challenges', words: 'challenges duel versus h2h' },
  { label: 'Guides', href: '/guides', words: 'guides gear setups bossing' },
  { label: 'Help', href: '/help', words: 'help plugin how support faq' },
  { label: 'Your settings', href: '/settings', words: 'settings profile account characters notifications' },
];

async function ask<T>(asked: Promise<Response>): Promise<T | null> {
  const res = await asked.catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

interface Group {
  title: string;
  rows: SearchResult[];
}

/**
 * ONE SEARCH (Ctrl/Cmd K, or the rail's magnifier): your settings, your clans' events, and the admin
 * settings of every clan you help run, from anywhere on the site (api/search). A setting you have in
 * several clans is one row with a button per clan. Players on Anvil come up too (api/players/search);
 * picking an account type looks for players of that type and nothing else.
 */
export default function GlobalSearch({ clans }: { clans: { name: string; href: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<SearchType | null>(null);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [players, setPlayers] = useState<PlayerHit[]>([]);
  const [loading, setLoading] = useState(false);
  /** What the answer on screen was asked for. */
  const [answered, setAnswered] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const listId = `${useId()}-list`;

  const show = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setQuery('');
    setType(null);
    setPlayers([]);
    setData(null);
    setActive(0);
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    returnFocus.current?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) close();
        else show();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, [open, show, close]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Ask the server once typing pauses; the newest answer wins.
  useEffect(() => {
    const q = query.trim();
    if (!open || !q) return;
    let live = true;
    const t = window.setTimeout(async () => {
      setLoading(true);
      const enc = encodeURIComponent(q);
      const [body, found] = await Promise.all([
        type ? null : ask<SearchResponse>(fetch(`/api/search?q=${enc}`)),
        // Names only: "events next week" isn't one.
        q.length >= 2 && q.length <= 12 ? ask<{ results?: PlayerHit[] }>(fetch(`/api/players/search?q=${enc}${type ? `&type=${type}` : ''}`)) : null,
      ]);
      if (live) {
        setData(body);
        setPlayers(found?.results ?? []);
        setAnswered(`${type ?? ''}:${q}`);
        setLoading(false);
        setActive(0);
      }
    }, 180);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [query, open, type]);

  const anvil = useMemo((): Group[] => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [{ title: 'Your clans', rows: clans.map((c) => ({ id: `clan-${c.href}`, label: c.name, detail: '', places: [{ clan: '', href: c.href }] })) }].filter((g) => g.rows.length);
    }
    // Somebody in your clans is already under Members.
    const known = new Set((data?.members ?? []).map((m) => m.label.toLowerCase()));
    const playerRows = players
      .filter((p) => !known.has(p.rsn.toLowerCase()))
      .slice(0, type ? 8 : 5)
      .map((p) => ({
        id: `player-${p.rsn.toLowerCase()}`,
        label: p.rsn,
        detail: [p.type && p.type !== 'normal' ? rosterTypeLabel(p.type) : null, p.clanName].filter(Boolean).join(', ') || 'Player',
        places: [{ clan: 'Profile', href: `/p/${encodeURIComponent(p.rsn)}` }, ...(p.boardId != null ? [{ clan: 'Goals', href: `/goals/${p.boardId}` }] : [])],
      }));
    if (type) return playerRows.length ? [{ title: 'Players', rows: playerRows }] : [];
    const words = q.split(/\s+/);
    const pages = ANVIL_PAGES.filter((p) => words.every((w) => `${p.label} ${p.words}`.toLowerCase().includes(w))).map((p) => ({
      id: `page-${p.href}`,
      label: p.label,
      detail: 'Anvil',
      places: [{ clan: '', href: p.href }],
    }));
    return [
      { title: 'Events and competitions', rows: data?.events ?? [] },
      { title: 'Members', rows: data?.members ?? [] },
      { title: 'Players', rows: playerRows },
      { title: 'Settings in your clans', rows: data?.settings ?? [] },
      { title: 'Your settings', rows: data?.you ?? [] },
      { title: 'Guides', rows: data?.guides ?? [] },
      { title: 'Anvil', rows: pages },
    ].filter((g) => g.rows.length);
  }, [query, data, players, type, clans]);

  // Nothing on Anvil matches: it may be a player's name, so ask the hiscores. Only then, since most of
  // what is typed here ("webhook", "deaths") would pass for a name.
  const typed = query.trim();
  // With a type picked it is a name, so the hiscores are asked unless that exact player is on Anvil.
  const nobody = type ? !players.some((p) => sameTypedName(p.rsn, typed)) : anvil.length === 0;
  const outside = useHiscoresLookup(open && !loading && answered === `${type ?? ''}:${typed}` && typed.length >= 2 && typed.length <= 12 && nobody ? typed : null, type);
  const hit = outside.hit;
  const groups = useMemo(
    (): Group[] =>
      hit
        ? [...anvil, { title: 'Hiscores', rows: [{ id: `hs-${hit.rsn}`, label: hit.rsn, detail: `Not on Anvil, found on the ${hit.on ? `${hit.on} hiscores` : 'hiscores'}`, places: [{ clan: '', href: hiscoresHitHref(hit) }] }] }]
        : anvil,
    [hit, anvil],
  );

  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

  const go = (href: string) => {
    close();
    router.push(href);
  };

  if (!open) return null;
  let i = -1;
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="w-full max-w-xl overflow-hidden rounded-xl border border-card-border bg-card-bg shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col border-b border-card-border sm:flex-row sm:items-center">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(rows.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter' && rows[active]) {
              e.preventDefault();
              go(rows[active].places[0].href);
            }
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          placeholder={type ? 'A player’s name' : 'Search events, players, guides, settings…'}
          className="w-full min-w-0 flex-1 bg-transparent px-4 py-3.5 text-[15px] text-foreground outline-none placeholder:text-text-dim"
        />
          <AccountTypePicker value={type} onChange={setType} className="mx-4 mb-3 sm:mx-2 sm:mb-0 sm:w-[180px] sm:shrink-0" />
        </div>
        <div id={listId} role="listbox" aria-label="Results" className="max-h-[60vh] overflow-y-auto py-1.5">
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <p className="px-4 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-dim">{g.title}</p>
              {g.rows.map((r) => {
                i += 1;
                const on = i === active;
                const idx = i;
                return (
                  <div
                    key={r.id}
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => !on && setActive(idx)}
                    className={`flex items-center gap-3 px-4 py-2 ${on ? 'bg-brown-light' : ''}`}
                  >
                    <button type="button" onClick={() => go(r.places[0].href)} className="min-w-0 flex-1 text-left">
                      <span className="block truncate text-sm text-foreground">{r.label}</span>
                      {r.detail && <span className="block truncate text-xs text-text-muted">{r.detail}</span>}
                    </button>
                    {/* The same setting in several clans: one row, a button for each. */}
                    {r.places.length > 1 &&
                      r.places.map((p) => (
                        <button
                          key={p.href}
                          type="button"
                          onClick={() => go(p.href)}
                          className="shrink-0 rounded-md border border-card-border px-2 py-1 text-xs text-text-muted hover:border-gold/50 hover:text-gold"
                        >
                          {p.clan}
                        </button>
                      ))}
                  </div>
                );
              })}
            </div>
          ))}
          {query.trim() && !loading && rows.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-text-muted">{outside.looking ? 'Checking the hiscores…' : type ? noPlayerLine(type) : <>Nothing matches. Try an event, a member&rsquo;s name, a boss, or a word like &ldquo;webhook&rdquo; or &ldquo;deaths&rdquo;.</>}</p>
          )}
          {!query.trim() && (
            <p className="px-4 pb-3 pt-2 text-xs text-text-dim">Players, events, competitions and members of your clans, guides, settings in every clan you help run, and your own.</p>
          )}
        </div>
      </div>
    </div>
  );
}
