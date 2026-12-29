'use client';

// A clan's own gear prices (lib/gearPrices): what an earned item (an Infernal cape, Barrows gloves)
// counts for on gear budget tiles. With `eventId`, one event's own prices over the clan's. Backed by
// /api/admin/gear-prices. Inside an event's settings it saves with the page's save bar.

import { useEffect, useRef, useState } from 'react';

import Input from '@/components/Input';
import ThingIcon from '@/components/ThingIcon';
import { UnsavedIndicator, useUnsavedChanges } from '@/components/UnsavedChanges';
import { useSaveBar } from '@/app/admin/events/[eventId]/settings/SaveBar';
import { parseGpInput } from '@/lib/adminEventsFormat';
import { clanFetch } from '@/lib/clanFetch';
import { MAX_GEAR_PRICES, MAX_GEAR_PRICE_GP, gearPriceInput, type GearPrice } from '@/lib/gearPrices';
import { itemIconUrl } from '@/lib/tileIcons';

interface Row {
  id: number;
  name: string;
  /** As typed ("10m"). */
  gp: string;
  ids: number[];
}

const toRow = (p: GearPrice): Row => ({ id: p.id, name: p.name, gp: gearPriceInput(p.gp), ids: p.ids });
const gpOf = (r: Row): number | null => {
  const n = parseGpInput(r.gp);
  return n != null && n <= MAX_GEAR_PRICE_GP ? n : null;
};
const key = (rows: Row[]) => JSON.stringify(rows.map((r) => [r.id, r.gp.trim()]));
const FIELD = 'min-h-11 rounded-lg border border-card-border bg-brown-dark px-3 text-sm text-foreground disabled:opacity-50';

export default function GearPricesSetting({ eventId }: { eventId?: number }) {
  const url = `/api/admin/gear-prices${eventId != null ? `?eventId=${eventId}` : ''}`;
  const [rows, setRows] = useState<Row[]>([]);
  const [saved, setSaved] = useState<Row[]>([]);
  const [clan, setClan] = useState<GearPrice[]>([]);
  const [suggested, setSuggested] = useState<GearPrice[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: number; name: string }[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    let live = true;
    clanFetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: { prices: GearPrice[]; clan?: GearPrice[]; suggested?: GearPrice[] }) => {
        if (!live) return;
        setRows(d.prices.map(toRow));
        setSaved(d.prices.map(toRow));
        setClan(d.clan ?? []);
        setSuggested(d.suggested ?? []);
        setState('ready');
      })
      .catch(() => live && setState('failed'));
    return () => {
      live = false;
    };
  }, [url]);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const d = await clanFetch(`/api/admin/gear-prices?q=${encodeURIComponent(query)}`)
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
      if (mine === seq.current) setHits(((d as { items?: { id: number; name: string }[] }).items ?? []).slice(0, 8));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const dirty = state === 'ready' && key(rows) !== key(saved);
  const bad = rows.some((r) => gpOf(r) == null);
  // An item whose own id is already on the list: a Slayer helmet (i) is the Slayer helmet to the plugin.
  const has = (ids: number[]) => rows.some((r) => r.ids[0] === ids[0]);

  async function save(): Promise<boolean> {
    if (bad) {
      setMsg({ ok: false, text: 'Give each item a price like 10m or 500k (0 is free).' });
      return false;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await clanFetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prices: rows.map((r) => ({ id: r.id, gp: gpOf(r) })) }) });
      const d = (await res.json().catch(() => ({}))) as { prices?: GearPrice[]; error?: string };
      if (!res.ok || !d.prices) {
        setMsg({ ok: false, text: d.error || 'Could not save the prices.' });
        return false;
      }
      setRows(d.prices.map(toRow));
      setSaved(d.prices.map(toRow));
      setMsg({ ok: true, text: 'Saved. Tiles that open from now on use these; tiles already open keep theirs.' });
      return true;
    } catch {
      setMsg({ ok: false, text: 'Could not save the prices.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const inBar = useSaveBar('gear-prices', 'Gear prices', dirty, save, () => setRows(saved));
  useUnsavedChanges(dirty && !inBar);

  async function add(id: number) {
    setQ('');
    setHits([]);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/admin/gear-prices?pick=${id}`);
      const item = res.ok ? ((await res.json()) as { item: GearPrice }).item : null;
      if (!item) throw new Error();
      if (has(item.ids)) return setMsg({ ok: false, text: `${item.name} is already on the list (some versions of an item look the same to the plugin).` });
      setRows((prev) => [...prev, { id: item.id, name: item.name, gp: '', ids: item.ids }]);
    } catch {
      setMsg({ ok: false, text: 'That item couldn’t be added just now. Try again.' });
    }
  }

  if (state === 'loading') return <p className="text-sm text-text-muted">Loading the prices…</p>;
  if (state === 'failed') return <p className="text-sm text-red-400">The prices couldn’t be loaded. Refresh to try again.</p>;

  const missing = suggested.filter((s) => !has(s.ids));
  const full = rows.length >= MAX_GEAR_PRICES;
  return (
    <div className="space-y-4">
      {eventId != null && clan.length > 0 && (
        <p className="text-sm text-text-muted">
          From your clan: {clan.slice(0, 6).map((p) => `${p.name} ${p.gp > 0 ? gearPriceInput(p.gp) : 'free'}`).join(', ')}
          {clan.length > 6 ? ` and ${clan.length - 6} more` : ''}. Add an item here only to change its price for this event.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-card-border/60 rounded-lg border border-card-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-1.5">
              <ThingIcon src={itemIconUrl(r.id)} alt="" size={24} />
              <span className="min-w-0 flex-1 text-sm leading-tight">{r.name}</span>
              <Input
                value={r.gp}
                onChange={(e) => setRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, gp: e.target.value } : x)))}
                placeholder="10m"
                aria-label={`${r.name} counts for`}
                aria-invalid={gpOf(r) == null}
                disabled={saving}
                className={`${FIELD} w-20 text-right sm:w-24 tabular-nums ${r.gp.trim() && gpOf(r) == null ? 'border-red-400' : ''}`}
              />
              <button type="button" onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))} disabled={saving} aria-label={`Remove ${r.name}`} className="grid h-11 w-9 place-items-center text-lg text-text-muted hover:text-red-400">
                &times;
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add an item, e.g. Infernal cape" aria-label="Add an item" disabled={saving || full} className={`${FIELD} w-full`} />
        {q.trim().length >= 2 && hits.length > 0 && (
          <ul className="absolute z-10 mt-1 max-h-60 w-full divide-y divide-card-border/60 overflow-y-auto rounded-lg border border-card-border bg-brown-dark shadow-xl">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => add(h.id)} className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-gold/10">
                  <ThingIcon src={itemIconUrl(h.id)} alt="" />
                  {h.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {missing.length > 0 && !full && (
        <button type="button" onClick={() => setRows((prev) => [...prev, ...missing.map(toRow)])} disabled={saving} className="min-h-11 rounded-lg border border-card-border px-3 text-sm text-text-muted hover:border-gold/40 hover:text-foreground">
          {rows.length ? `Add the other ${missing.length} common earned items` : 'Start from common earned items'}
        </button>
      )}
      <p className="text-xs text-text-muted">Covers every version of the item, max capes included. Your price wins over the market price, and 0 makes an item free. Players see these on the tile.</p>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-accent-green-light' : 'text-red-400'}`}>{msg.text}</p>}
      {!inBar && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={save} disabled={saving || !dirty} className="min-h-11 rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
          <UnsavedIndicator dirty={dirty} />
        </div>
      )}
    </div>
  );
}
