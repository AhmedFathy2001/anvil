'use client';

// The Gear limit card's banned items (lib/gearRules `banned`): any item, gear or not (a Stamina
// potion, a teleport tab, a food). The admin searches for one item; the whole family it belongs to
// goes in (lib/bannedGear: potion doses, recolours, kits, imbued and plain), listed so any wrong one
// can be unticked. Forms the plugin reports under one id are one tick: they can only be banned
// together.

import { useContext, useEffect, useMemo, useRef, useState } from 'react';

import { AuthoringApiContext } from '@/components/AuthoringApi';
import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import ThingIcon from '@/components/ThingIcon';
import type { BannedFamily, BannedItem } from '@/lib/bannedGear';
import { clanFetch } from '@/lib/clanFetch';
import { MAX_BANNED_ITEMS } from '@/lib/gearRules';
import { itemIconUrl } from '@/lib/tileIcons';
import { FOCUS, TAP } from './parts';

/** A family's items grouped by the id the plugin reports them under, in the family's order. */
function byPluginId(items: BannedItem[]): BannedItem[][] {
  const groups = new Map<number, BannedItem[]>();
  for (const it of items) groups.set(it.base, [...(groups.get(it.base) ?? []), it]);
  return [...groups.values()];
}

export default function BannedGear({
  banned,
  onBanned,
  onNames,
  disabled,
}: {
  banned: number[];
  onBanned: (ids: number[] | null) => void;
  /** The names of the banned ids, for the card's summary. */
  onNames?: (names: Map<number, string>) => void;
  disabled?: boolean;
}) {
  const api = useContext(AuthoringApiContext);
  const [families, setFamilies] = useState<BannedFamily[]>([]);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: number; name: string }[]>([]);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const on = useMemo(() => new Set(banned), [banned]);

  // Saved bans the list doesn't know yet (a tile opened for editing): fetch their families once.
  const knownIds = useMemo(() => new Set(families.flatMap((f) => f.items.map((i) => i.id))), [families]);
  const unknownKey = banned.filter((id) => !knownIds.has(id)).join(',');
  useEffect(() => {
    if (!unknownKey) return;
    let cancelled = false;
    clanFetch(`${api}/banned-gear?ids=${unknownKey}`)
      .then((r) => (r.ok ? r.json() : { families: [] }))
      .then((d: { families?: BannedFamily[] }) => {
        if (cancelled) return;
        setFamilies((prev) => [...prev, ...(d.families ?? []).filter((f) => !f.items.some((i) => prev.some((p) => p.items.some((x) => x.id === i.id))))]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [unknownKey, api]);

  useEffect(() => {
    if (!onNames) return;
    onNames(new Map(families.flatMap((f) => f.items.map((i) => [i.id, i.name] as [number, string]))));
  }, [families, onNames]);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const res = await clanFetch(`${api}/banned-gear?q=${encodeURIComponent(query)}`);
        const data = res.ok ? ((await res.json()) as { items?: { id: number; name: string }[] }) : {};
        if (mine === seq.current) setHits((data.items ?? []).slice(0, 8));
      } catch {
        if (mine === seq.current) setHits([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, api]);

  const save = (next: Set<number>) => onBanned(next.size ? [...next].slice(0, MAX_BANNED_ITEMS) : null);

  async function pick(id: number) {
    setQ('');
    setHits([]);
    setError('');
    try {
      const res = await clanFetch(`${api}/banned-gear?pick=${id}`);
      const d = res.ok ? ((await res.json()) as { family?: BannedFamily }) : {};
      const fam = d.family;
      if (!fam) throw new Error();
      const next = new Set(on);
      for (const it of fam.items) next.add(it.id);
      if (next.size > MAX_BANNED_ITEMS) {
        setError(`A tile can ban up to ${MAX_BANNED_ITEMS} items. Remove some first.`);
        return;
      }
      setFamilies((prev) => [...prev.filter((f) => !f.items.some((i) => fam.items.some((x) => x.id === i.id))), fam]);
      save(next);
    } catch {
      setError('That item couldn’t be added just now. Try again.');
    }
  }

  const toggle = (ids: number[], v: boolean) => {
    const next = new Set(on);
    for (const id of ids) {
      if (v) next.add(id);
      else next.delete(id);
    }
    save(next);
  };

  // A family stays listed while any of it is banned.
  const shown = families.filter((f) => f.items.some((i) => on.has(i.id)));

  return (
    <div className="space-y-2 pt-1">
      <p className="text-xs font-medium text-foreground/85">Banned items</p>
      <p className="text-xs text-text-muted">Ban any item: gear, a potion, a food, a teleport. Every version of it is banned with it: potion doses, recolours, ornament kits, imbued and plain. Untick any that shouldn’t be.</p>
      {shown.map((f) => {
        const groups = byPluginId(f.items);
        const together = groups.some((g) => new Set(g.map((i) => i.name)).size > 1);
        return (
          <div key={f.items[0].id} className="rounded-lg border border-card-border bg-brown-dark/60 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ThingIcon src={itemIconUrl(f.items[0].id)} alt="" size={22} />
                No {f.name}
              </span>
              <button
                type="button"
                onClick={() => toggle(f.items.map((i) => i.id), false)}
                disabled={disabled}
                className={`${TAP} ${FOCUS} rounded-lg border border-card-border px-3 text-xs text-text-muted hover:text-foreground disabled:opacity-50`}
              >
                Remove
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
              {groups.map((g) => {
                // Forms that share a name (a potion's doses from another game mode) are listed once.
                const names = [...new Set(g.map((i) => i.name))];
                return (
                  <Checkbox
                    key={g[0].id}
                    checked={g.some((i) => on.has(i.id))}
                    onChange={(v: boolean) => toggle(g.map((i) => i.id), v)}
                    disabled={disabled}
                    label={names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} more`}
                    description={names.length > 1 ? names.slice(1).join(', ') : undefined}
                    className="text-xs"
                  />
                );
              })}
            </div>
            {together && <p className="text-xs text-text-muted">The Anvil plugin sees potion doses and imbued, recoloured and charged forms as the same item, so those are banned together.</p>}
          </div>
        );
      })}
      <div className="relative">
        <Input
          aria-label="Ban an item"
          placeholder="Ban an item, e.g. Stamina potion or Slayer helmet (i)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          disabled={disabled}
          className={`w-full ${TAP} px-3 rounded-lg bg-brown-dark border border-card-border text-sm text-foreground disabled:opacity-50`}
        />
        {q.trim().length >= 2 && hits.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-card-border bg-brown-dark divide-y divide-card-border/60 shadow-xl">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => pick(h.id)} className={`${FOCUS} w-full min-h-11 text-left px-3 text-sm hover:bg-gold/10 flex items-center gap-2.5`}>
                  <ThingIcon src={itemIconUrl(h.id)} alt="" />
                  {h.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {banned.length > 0 && <p className="text-xs text-text-muted">A fight counts only if none of these was worn, carried, eaten or drunk at any point in it.</p>}
    </div>
  );
}
