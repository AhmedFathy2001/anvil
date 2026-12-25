'use client';

import { useState, type ReactNode } from 'react';

import Input from '@/components/Input';
import ScrollStrip from '@/components/ScrollStrip';
import Select, { type SelectOption } from '@/components/Select';
import { PLUGIN_USE_LABEL, ROLE_FILTERS, type GuestSub, type RosterFilters as Filters, type RosterView } from '@/lib/manageRoster';
import { INACTIVITY_KEYS, INACTIVITY_LABEL, type InactivityKey } from '@/lib/rosterActivity';

// Selects are 38px on their own: 44px under the table breakpoint, where they are tapped.
const SEL = 'max-md:[&>button]:min-h-11';

export interface ViewOption {
  key: RosterView;
  label: string;
  count: number;
  /** Somebody in it is waiting on staff. */
  attn?: boolean;
}

/** Who to list, then search and the narrower filters. On a phone the narrower ones fold away. */
export default function RosterFilters({
  views,
  filters,
  onChange,
  onClear,
  rankOptions,
  guestOptions,
  inactive,
  inactiveCounts,
  onInactive,
  exportMenu,
}: {
  views: ViewOption[];
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
  onClear: () => void;
  rankOptions: SelectOption[];
  guestOptions: SelectOption[];
  inactive: InactivityKey;
  inactiveCounts: Record<InactivityKey, number>;
  onInactive: (k: InactivityKey) => void;
  exportMenu: ReactNode;
}) {
  const [more, setMore] = useState(false);
  // The ones a phone folds away, so its button can say how many are on.
  const folded = [filters.role !== 'any', filters.use !== 'any', inactive !== 'any'].filter(Boolean).length;
  const any = folded > 0 || filters.rank !== 'any' || filters.search.trim() !== '' || (filters.view === 'guests' && filters.guestSub !== 'all');
  const fold = more ? 'max-md:order-1 max-md:col-span-3' : 'max-md:hidden';

  return (
    <div className="mb-3 space-y-2.5">
      <ScrollStrip as="div" className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg border border-card-border bg-card-bg p-1">
        {views.map((v) => {
          const on = v.key === filters.view;
          return (
            <button
              key={v.key}
              type="button"
              aria-pressed={on}
              data-active={on}
              onClick={() => onChange({ view: v.key })}
              className={`min-h-8 shrink-0 whitespace-nowrap rounded-md px-3 text-[13px] tabular-nums transition-colors max-md:min-h-11 ${on ? 'bg-gold/20 text-gold-light' : v.attn ? 'text-amber-300 hover:text-amber-200' : 'text-text-muted hover:text-foreground'}`}
            >
              {v.label} {v.count}
            </button>
          );
        })}
      </ScrollStrip>

      <div className="grid grid-cols-3 gap-2 md:flex md:flex-wrap md:items-center">
        <Input type="search" value={filters.search} onChange={(e) => onChange({ search: e.target.value })} placeholder="Search name or rank" aria-label="Search name or rank" className="max-md:col-span-3 max-md:min-h-11 md:w-60" />
        {filters.view === 'guests' && <Select className={`${SEL} max-md:col-span-3`} value={filters.guestSub} onChange={(v) => onChange({ guestSub: v as GuestSub })} ariaLabel="Which guests" options={guestOptions} />}
        <Select className={SEL} value={filters.rank} onChange={(v) => onChange({ rank: v })} ariaLabel="Filter by in-game rank" options={rankOptions} />
        <button type="button" aria-expanded={more} onClick={() => setMore((x) => !x)} className={`min-h-11 whitespace-nowrap rounded border px-2 text-center text-sm md:hidden ${folded ? 'border-gold/60 text-gold-light' : 'border-card-border bg-brown-dark'}`}>
          {more ? 'Fewer filters' : folded ? `Filters, ${folded} on` : 'More filters'}
        </button>
        <Select
          className={`${SEL} ${fold}`}
          value={filters.role}
          onChange={(v) => onChange({ role: v as Filters['role'] })}
          ariaLabel="Filter by site role"
          options={[{ value: 'any', label: 'Any role' }, ...ROLE_FILTERS.map((r) => ({ value: r.value, label: r.label }))]}
        />
        <Select
          className={`${SEL} ${fold}`}
          value={filters.use}
          onChange={(v) => onChange({ use: v as Filters['use'] })}
          ariaLabel="Filter by how they play"
          options={[
            { value: 'any', label: 'Any plugin use' },
            ...Object.entries(PLUGIN_USE_LABEL).map(([value, label]) => ({ value, label })),
            { value: 'none', label: 'No play seen in 14 days' },
          ]}
        />
        <Select
          className={`${SEL} ${fold}`}
          value={inactive}
          onChange={(v) => onInactive(v as InactivityKey)}
          ariaLabel="Filter by last played"
          options={INACTIVITY_KEYS.map((k) => ({
            value: k,
            label: k === 'any' ? 'Last played: anyone' : k === 'active' || k === 'never' ? `${INACTIVITY_LABEL[k]} (${inactiveCounts[k]})` : `Not for ${INACTIVITY_LABEL[k]} (${inactiveCounts[k]})`,
          }))}
        />
        {any && (
          <button type="button" onClick={onClear} className="min-h-9 px-1 text-left text-sm font-medium text-gold hover:text-gold-light max-md:order-1 max-md:col-span-3 max-md:min-h-11">
            Clear filters
          </button>
        )}
        <div className="md:ml-auto">{exportMenu}</div>
      </div>
    </div>
  );
}
