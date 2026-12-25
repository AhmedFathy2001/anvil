'use client';

import type { ReactNode } from 'react';

import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import { CheckboxBox } from '@/components/Checkbox';
import PathChip from '@/components/PathChip';
import { SORTS, SOURCE_LABEL, onAnvil, type RosterMember, type RosterSort, type RosterSortKey, type RosterView } from '@/lib/manageRoster';
import { ACTIVE_DAYS, agoLabel, daysSince, joinedMs, stampMs, type MemberActivity } from '@/lib/rosterActivity';

import AnvilReportStatus from './AnvilReportStatus';
import { DiscordLink, PendingRoleBadge, RankChip, SeenCell } from './RosterBadges';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Guest", "Added manually" -> "Guest, added manually". Names stay as they are: only the words after a comma drop their capital. */
const sentence = (parts: string[]) => parts.map((p, i) => (i === 0 ? p : p.charAt(0).toLowerCase() + p.slice(1))).join(', ');
const dayText = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** What sets this row apart from the line above the table, in words. Empty for an ordinary member. */
function differs(m: RosterMember, view: RosterView, altOf: string | undefined): string[] {
  return [
    altOf ? `Alt of ${altOf}` : '',
    m.leftAt ? (m.isGuest ? 'Was a guest' : view === 'left' ? '' : 'Left') : m.isGuest && view !== 'guests' ? 'Guest' : '',
    m.source === 'roster' ? '' : SOURCE_LABEL[m.source] ?? m.source,
  ].filter(Boolean);
}

function Tick({ checked, some = false, onChange, label }: { checked: boolean; some?: boolean; onChange: () => void; label: string }) {
  return (
    <label className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center" title={label}>
      <CheckboxBox
        ref={(el) => {
          if (el) el.indeterminate = some && !checked;
        }}
        checked={checked}
        onChange={onChange}
        aria-label={label}
        className="h-5 w-5"
      />
    </label>
  );
}

/** A column head that sorts: one click for its usual order, again to flip it, a third time to reset. */
function Head({ k, label, sort, onSort }: { k: RosterSortKey; label: string; sort: RosterSort; onSort: (k: RosterSortKey) => void }) {
  const on = sort.key === k;
  return (
    <span role="columnheader" aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className="min-w-0">
      <button type="button" onClick={() => onSort(k)} title={on ? `Sorted: ${sort.dir === 1 ? SORTS[k].up : SORTS[k].down}` : `Sort by ${label.toLowerCase()}`} className={`inline-flex min-h-9 items-center gap-1 text-left hover:text-foreground ${on ? 'text-gold-light' : ''}`}>
        {label}
        {on && (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className={sort.dir === 1 ? '' : 'rotate-180'}>
            <path d="M2 6.5 5 3.5l3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
    </span>
  );
}

/**
 * The roster rows: a table from md up, and the same rows as two-line entries on a phone. One set of
 * elements for both, so a page of rows is drawn once.
 */
export default function RosterTable({
  rows,
  view,
  activity,
  alts,
  now,
  showPlayed,
  selected,
  onToggle,
  onTogglePage,
  sort,
  onSort,
  onOpen,
  actionsFor,
  empty,
}: {
  /** The rows of this page. */
  rows: RosterMember[];
  view: RosterView;
  activity: Map<number, MemberActivity>;
  alts: Map<number, string>;
  now: number;
  showPlayed: boolean;
  selected: ReadonlySet<number>;
  onToggle: (id: number) => void;
  onTogglePage: () => void;
  sort: RosterSort;
  onSort: (k: RosterSortKey) => void;
  onOpen: (id: number) => void;
  actionsFor: (m: RosterMember) => ActionItem[];
  empty: ReactNode;
}) {
  const ticked = rows.filter((m) => selected.has(m.id)).length;
  const cols = showPlayed
    ? 'md:grid-cols-[2.75rem_minmax(0,1.5fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,.9fr)_5.5rem]'
    : 'md:grid-cols-[2.75rem_minmax(0,1.9fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_6rem]';
  const left = view === 'left';

  return (
    <div role="table" aria-label="Clan roster" className="rounded-xl border border-card-border bg-card-bg text-sm">
      <div role="row" className={`hidden items-center gap-x-2 xl:gap-x-3 border-b border-card-border pl-1.5 pr-3 text-[13px] text-text-muted md:grid ${cols}`}>
        <span role="columnheader" aria-label="Tick">
          <Tick checked={rows.length > 0 && ticked === rows.length} some={ticked > 0} onChange={onTogglePage} label="Tick everyone on this page" />
        </span>
        <Head k="rsn" label="Character" sort={sort} onSort={onSort} />
        <Head k="rank" label="Rank" sort={sort} onSort={onSort} />
        <Head k="plugin" label="On Anvil" sort={sort} onSort={onSort} />
        {showPlayed && <Head k="played" label="Last played" sort={sort} onSort={onSort} />}
        {left ? <Head k="left" label="Left" sort={sort} onSort={onSort} /> : <Head k="joined" label="Joined" sort={sort} onSort={onSort} />}
        <span role="columnheader" className="sr-only">
          Actions
        </span>
      </div>

      {rows.map((m) => {
        const on = selected.has(m.id);
        const act = activity.get(m.id);
        const linked = onAnvil(m);
        const plugged = act?.lastPlugin.at ?? null;
        const played = act?.lastPlayed.at ?? null;
        const joined = joinedMs(m.joinedAt, m.ingameJoinedOn);
        const leftAt = stampMs(m.leftAt);
        const when = m.leftAt ? leftAt : joined;
        const days = daysSince(when, now);
        const whenText = when == null || days == null ? '' : m.leftAt ? dayText(when) : agoLabel(days);
        const fresh = !m.leftAt && days != null && days < ACTIVE_DAYS * 2;
        const extra = differs(m, view, alts.get(m.id));
        const account = linked === 'plugin' ? 'Account and plugin' : linked === 'account' ? 'Account, no plugin' : '';
        const playedDays = daysSince(played, now);
        // The phone's second line: the columns it has no room for.
        const facts = [
          m.rank,
          whenText && (m.leftAt ? `left ${whenText}` : `joined ${whenText}`),
          playedDays != null && `played ${agoLabel(playedDays)}`,
          account && account.toLowerCase(),
        ].filter((x): x is string => !!x);
        const menu = actionsFor(m);

        return (
          <div
            key={m.id}
            role="row"
            className={`grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-1 border-b border-card-border/60 py-1.5 pl-1 pr-3 transition-colors last:rounded-b-xl last:border-b-0 md:gap-x-2 xl:gap-x-3 md:pl-1.5 md:py-1 ${cols} ${on ? 'bg-gold/10' : 'hover:bg-card-bg-hover'}`}
          >
            <span role="cell">
              <Tick checked={on} onChange={() => onToggle(m.id)} label={`Tick ${m.rsn}`} />
            </span>
            <div role="cell" className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <button type="button" onClick={() => onOpen(m.id)} className={`min-h-7 min-w-0 truncate text-left font-semibold underline-offset-4 hover:text-gold hover:underline max-md:min-h-11 ${m.leftAt && !left ? 'text-text-muted' : ''}`}>
                  {m.rsn}
                </button>
                <span className="hidden md:inline">
                  <DiscordLink id={m.effectiveDiscordId ?? m.discordId} rsn={m.rsn} />
                </span>
                {m.userBanned && <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] font-medium text-red-300">Banned</span>}
              </div>
              {facts.length > 0 && (
                <p className="text-[13px] leading-snug text-text-muted max-md:-mt-1.5 md:hidden">{cap(facts.join(', '))}</p>
              )}
              {extra.length > 0 && <p className="text-[13px] leading-snug text-foreground/80">{sentence(extra)}</p>}
              {/* On a phone the On Anvil column is gone, so its marks sit here. */}
              {!m.leftAt && m.path && m.path !== 'plugin' && (
                <span className="mt-1 inline-block md:hidden">
                  <PathChip path={m.path} />
                </span>
              )}
              {(m.pendingRole || m.anvilReport) && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <PendingRoleBadge m={m} />
                  {m.anvilReport && <AnvilReportStatus report={m.anvilReport} showKind />}
                </div>
              )}
            </div>
            <div role="cell" className="hidden min-w-0 md:block">
              <RankChip rank={m.rank} />
            </div>
            <div role="cell" className="hidden min-w-0 md:block">
              {account ? <span className="block">{account}</span> : view !== 'unlinked' && <span className="block text-text-muted">No account</span>}
              {plugged != null && (
                <span className="block text-xs">
                  <SeenCell seen={act!.lastPlugin} rsn={m.rsn} now={now} kind="plugin" />
                </span>
              )}
              {!m.leftAt && m.path !== 'plugin' && <PathChip path={m.path} />}
            </div>
            {showPlayed && (
              <div role="cell" className="hidden min-w-0 md:block">
                {played != null && <SeenCell seen={act!.lastPlayed} rsn={m.rsn} now={now} kind="played" />}
              </div>
            )}
            <div role="cell" className={`hidden min-w-0 md:block ${fresh ? 'text-gold' : 'text-text-muted'}`} title={when == null ? undefined : dayText(when)}>
              {whenText && (m.leftAt && !left ? `Left ${whenText}` : cap(whenText))}
            </div>
            <div role="cell" className="text-right">
              <ActionMenu
                items={menu}
                ariaLabel={`Actions for ${m.rsn}`}
                triggerClassName="inline-flex min-h-9 items-center rounded-lg border border-card-border px-3 text-[13px] font-medium transition-colors hover:border-gold/40 max-md:min-h-11"
              />
            </div>
          </div>
        );
      })}
      {rows.length === 0 && <div className="px-4 py-10 text-center text-text-muted">{empty}</div>}
    </div>
  );
}
