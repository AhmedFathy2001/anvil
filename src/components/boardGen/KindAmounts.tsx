'use client';

// How many tiles of each kind (lib/boardGen/areas). Folded, with the numbers said in one line. A kind is
// automatic until the host gives it a number; the automatic ones share what is left.

import { useState } from 'react';
import Input from '@/components/Input';
import { AREAS, type Area } from '@/lib/boardGen/areas';
import { cn } from '@/lib/utils';
import { btn, link } from './parts';

type Amounts = Partial<Record<Area, number>>;

export default function KindAmounts({ amounts, dealt, want, onChange }: { amounts: Amounts; dealt: Record<Area, number>; want: number; onChange: (next: Amounts) => void }) {
  const [open, setOpen] = useState(false);
  const fixed = AREAS.filter((a) => amounts[a.key] != null);
  // More than there is of a kind takes no room from the others.
  const used = (key: Area) => (amounts[key] == null ? 0 : Math.min(amounts[key], dealt[key]));
  const asked = fixed.reduce((n, a) => n + used(a.key), 0);
  const step = want < 60 ? 1 : 5;
  const put = (key: Area, n: number) => {
    const most = want - (asked - used(key));
    const next = Math.max(0, Math.min(most, Math.round(n)));
    if (next !== amounts[key]) onChange({ ...amounts, [key]: next });
  };
  const commit = (key: Area, raw: string) => {
    if (raw.trim() && Number.isFinite(Number(raw)) && Number(raw) !== (amounts[key] ?? dealt[key])) put(key, Number(raw));
  };
  const auto = (key: Area) => onChange(Object.fromEntries(Object.entries(amounts).filter(([k]) => k !== key)));
  const line = AREAS.filter((a) => dealt[a.key]).sort((a, b) => dealt[b.key] - dealt[a.key]).map((a) => `${a.name} ${dealt[a.key]}`);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={link}>{open ? 'Hide the numbers' : 'Choose how many of each kind'}</button>
      <p className="text-sm text-text-muted">{line.length ? `On the list: ${line.join(', ')}.` : 'Nothing on the list yet.'}</p>
      {open && (
        <div className="mt-3 rounded-xl border border-card-border bg-brown-dark p-4">
          <ul className="grid gap-x-8 md:grid-cols-2 xl:grid-cols-3">
            {AREAS.map((a) => {
              const mine = amounts[a.key];
              const n = mine ?? dealt[a.key];
              const short = mine != null && dealt[a.key] < mine;
              return (
                <li key={a.key} className="flex items-center gap-3 border-b border-card-border-soft py-2.5">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold">{a.name}</p>
                    <p className="text-xs text-text-muted">{short ? `Only ${dealt[a.key]} fit this event` : a.text}</p>
                    {mine != null && <button type="button" aria-label={`${a.name}: back to automatic`} onClick={() => auto(a.key)} className={cn(link, 'text-xs')}>Back to automatic</button>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" disabled={n === 0} aria-label={`Fewer ${a.name}`} onClick={() => put(a.key, n - step)} className={cn(btn, 'w-11 px-0')}>-</button>
                    <Input
                      key={`${n}-${mine == null}`}
                      type="number"
                      min={0}
                      max={want}
                      defaultValue={n}
                      aria-label={`How many: ${a.name}`}
                      className={cn('min-h-11 w-16 px-1 text-center tabular-nums', mine == null && 'text-text-muted')}
                      onBlur={(e) => commit(a.key, e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        commit(a.key, e.currentTarget.value);
                      }}
                    />
                    <button type="button" disabled={short || asked - used(a.key) + n >= want} aria-label={`More ${a.name}`} onClick={() => put(a.key, n + step)} className={cn(btn, 'w-11 px-0')}>+</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4">
            <p className="text-xs text-text-muted">{fixed.length === AREAS.length && asked < want ? `Every kind has a number and they add up to ${asked}, not ${want}.` : fixed.length ? `Your numbers fill ${asked} of ${want}. ${want > asked ? `The automatic kinds share the other ${want - asked}.` : 'There is no room for the automatic kinds.'}` : 'All automatic. Give a kind a number, 0 for none, and the rest share what is left.'}</p>
            {fixed.length > 0 && <button type="button" onClick={() => onChange({})} className={link}>All back to automatic</button>}
          </div>
        </div>
      )}
    </div>
  );
}
