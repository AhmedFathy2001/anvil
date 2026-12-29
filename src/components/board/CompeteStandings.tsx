'use client';

// A competitive tile's leaderboard (lib/competeRules): each team's best result, leader first, how a
// custom score was reached, and the kit the run was done in. The leader holds the tile until the
// event ends, when it becomes theirs. Under the board: the runs that didn't count, and why.

import { useEffect, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { COMPETE_LABEL, type CompeteMeasure, isCompeteMeasure, resultWords } from '@/lib/competeRules';
import type { Kit } from '@/lib/competeKit';
import { formatGp } from '@/lib/itemPrices';
import { clanFetch } from '@/lib/clanFetch';
import { itemIconUrl } from '@/lib/tileIcons';

interface Row {
  teamId: number;
  team: string;
  value: number;
  by: string | null;
  words?: string;
  sentence?: string | null;
  kit?: Kit | null;
  /** Cheapest team gear: every member's own kit. */
  kits?: { by: string | null; kit: Kit }[];
}

interface Out {
  teamId: number;
  team: string;
  by: string | null;
  at: number;
  why: string;
}

export default function CompeteStandings({ eventId, tileId, measure, ended, myTeamId }: { eventId: number; tileId: number; measure: string | null | undefined; ended: boolean; myTeamId?: number | null }) {
  const [data, setData] = useState<{ rows: Row[]; out: Out[] } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    if (!isCompeteMeasure(measure)) return;
    let live = true;
    clanFetch(`/api/events/${eventId}/compete`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { tiles?: { tileId: number; standings: Row[]; out?: Out[] }[] } | null) => {
        const t = d?.tiles?.find((x) => x.tileId === tileId);
        if (live) setData({ rows: t?.standings ?? [], out: t?.out ?? [] });
      })
      .catch(() => live && setData({ rows: [], out: [] }));
    return () => {
      live = false;
    };
  }, [eventId, tileId, measure]);
  if (!isCompeteMeasure(measure)) return null;
  const m: CompeteMeasure = measure;
  const rows = data?.rows;
  return (
    <div className="rounded-lg border border-gold/30 bg-gold/5 p-3 space-y-2">
      <p className="text-xs text-foreground/85">
        <span className="font-semibold text-gold">{COMPETE_LABEL[m]} wins.</span>{' '}
        {ended ? 'The leader at the end took this tile.' : 'The leader holds this tile until the event ends; beat their result to take it.'}
      </p>
      {(m === 'supplies' || m === 'food') && (
        <p className="text-[11px] text-text-muted">
          {m === 'food' ? 'Each bite' : 'Each bite and each potion sip'} the plugin saw in the fight counts as one. A fight it didn’t see eat or drink can’t rank; equal counts go to whoever did it first.
        </p>
      )}
      {m === 'longest' && (
        <p className="text-[11px] text-text-muted">Each fight is timed from the player’s first hit to the kill or their death, so a time can read a little short. Fights with the plugin off aren’t seen.</p>
      )}
      {rows == null ? (
        <p className="text-xs text-text-muted">Loading the standings…</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-text-muted">No results yet.</p>
      ) : (
        <ol className="space-y-1.5">
          {rows.slice(0, 10).map((r, i) => (
            <li key={r.teamId} className="text-xs">
              <div className={`flex items-baseline justify-between gap-3 ${r.teamId === myTeamId ? 'text-gold' : 'text-foreground/85'}`}>
                <span className="truncate">
                  <span className="text-text-muted tabular-nums">{i + 1}.</span> {r.team}
                  {r.by && <span className="text-text-muted"> ({r.kits?.length ? r.kits.map((k) => k.by ?? 'a teammate').join(', ') : r.by})</span>}
                </span>
                <span className="tabular-nums shrink-0">{r.words ?? resultWords(m, r.value, formatGp)}</span>
              </div>
              {r.sentence && <p className="pl-4 text-[11px] text-text-muted tabular-nums">{r.sentence}</p>}
              {r.kit && (
                <div className="pl-4">
                  <button
                    type="button"
                    onClick={() => setOpen(open === r.teamId ? null : r.teamId)}
                    aria-expanded={open === r.teamId}
                    className="text-[11px] text-gold/80 hover:text-gold underline-offset-2 hover:underline"
                  >
                    {open === r.teamId ? 'Hide kit' : r.kits?.length ? 'Everyone’s kit' : 'Kit'}
                  </button>
                  {open === r.teamId &&
                    (r.kits?.length ? (
                      r.kits.map((k, n) => (
                        <div key={n}>
                          <p className="mt-1 text-[11px] font-medium text-foreground/85">{k.by ?? 'A teammate'}</p>
                          <KitView kit={k.kit} more={n > 0} />
                        </div>
                      ))
                    ) : (
                      <KitView kit={r.kit} />
                    ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {data && data.out.length > 0 && (
        <div className="border-t border-card-border pt-2 space-y-1">
          <p className="text-[11px] font-medium text-text-muted">Runs that didn’t count</p>
          <ul className="space-y-0.5">
            {[...data.out].sort((a, b) => b.at - a.at).slice(0, 10).map((o, i) => (
              <li key={`${o.teamId}-${o.at}-${i}`} className="text-[11px] text-foreground/75">
                {o.team}
                {o.by && <span className="text-text-muted"> ({o.by})</span>}: {o.why}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function KitView({ kit, more = false }: { kit: Kit; more?: boolean }) {
  const price = (gp: number | null) => (gp != null ? formatGp(gp) : kit.priced === false ? 'no price' : 'no market price');
  const total = kit.gear.reduce((a, g) => a + (g.gp ?? 0), 0);
  return (
    <div className="mt-1 mb-1 space-y-2 rounded border border-card-border bg-brown-dark/60 p-2">
      {kit.gear.length > 0 && (
        <div>
          <p className="text-[11px] text-text-muted mb-1">Gear{kit.priced !== false && <span>, {formatGp(total)} in all</span>}</p>
          {kit.frozen === false && !more && <p className="text-[11px] text-text-muted mb-1">No prices were saved before this tile opened, so each run was judged at the prices of its own day. Today&apos;s prices are shown.</p>}
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
            {kit.gear.map((g) => (
              <li key={g.id} className="flex items-center gap-1.5 min-w-0">
                <ThingIcon src={itemIconUrl(g.id)} alt={g.name} size={18} />
                <span className="min-w-0">
                  <span className="block truncate">{g.name}</span>
                  {g.notes?.length ? <span className="block text-[10px] leading-tight text-text-muted">{g.notes.join(', ')}</span> : null}
                </span>
                <span className="ml-auto shrink-0 tabular-nums text-text-muted">{price(g.gp)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {kit.supplies.length > 0 && (
        <div>
          <p className="text-[11px] text-text-muted mb-1">Supplies</p>
          <ul className="flex flex-wrap gap-1.5">
            {kit.supplies.map((g) => (
              <li key={g.id} title={g.name} className="flex items-center gap-1 rounded bg-card-bg px-1.5 py-0.5">
                <ThingIcon src={itemIconUrl(g.id)} alt={g.name} size={16} />
                <span className="text-[11px]">{g.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Uses title="Eaten" items={kit.eaten} />
      <Uses title="Drunk" items={kit.drunk} />
      {kit.gear.length === 0 && kit.supplies.length === 0 && kit.eaten.length === 0 && kit.drunk.length === 0 && <p className="text-[11px] text-text-muted">Nothing was seen.</p>}
    </div>
  );
}

function Uses({ title, items }: { title: string; items: Kit['eaten'] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-[11px] text-text-muted mb-1">{title}</p>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((u) => (
          <li key={u.id} className="flex items-center gap-1 rounded bg-card-bg px-1.5 py-0.5">
            <ThingIcon src={itemIconUrl(u.id)} alt={u.name} size={16} />
            <span className="text-[11px]">
              {u.name} <span className="tabular-nums text-text-muted">x{u.n}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
