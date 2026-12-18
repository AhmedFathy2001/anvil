'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import { WORLD_MAP_URL } from '@/lib/assetUrls';
import { slotDay } from '@/lib/gameModes/territory';

export interface PoolTile {
  id: number;
  label: string;
  icon: string | null;
  /** "Fastest", "Most"; null = not a competitive tile yet. */
  measure: string | null;
}

export interface RegionPoolRow {
  key: string;
  name: string;
  worth: number;
  /** A raid region (worth more on the starter board). */
  raid: boolean;
  /** How many entries the region's content list has (Swap draws from it). */
  listSize: number;
  /** Entries of the region's list its pool doesn't have yet ("Pick your own" offers them). */
  unused: string[];
  /** Where the live tile sits in the pool (null: no tiles). */
  live: number | null;
  tiles: PoolTile[];
}

const FIRST_ROWS = 4;

function regionPrefix(label: string, name: string): string {
  return label.startsWith(`${name}: `) ? label.slice(name.length + 2) : label;
}

/**
 * Territory war on the Tiles tab: the regions and their POOLS (lib/gameModes/territory). With
 * rotation on, each region plays its pool in order, one tile live at a time; the war needs one tile a
 * rotation. The "Fill the map" card fills every short region from its own list (lib/gameModes/territoryStarter),
 * each region row shows "N of M" (green full, amber short and when its tiles start repeating), and
 * a tile can be swapped for another from the region's list, dragged into a new order, removed, or a
 * spare tile from the editor below picked into the region. Tiles lock at the start, and pools with them.
 * Edit opens a tile's drawer below (?tile=), the competitive tile editor.
 */
export default function TerritoryRegionsPanel({
  eventId,
  rotateHours,
  need,
  days,
  locked,
  spare,
  rows,
}: {
  eventId: number;
  rotateHours: number;
  need: number;
  days: number | null;
  locked: boolean;
  spare: PoolTile[];
  rows: RegionPoolRow[];
}) {
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const [confirmOver, setConfirmOver] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ region: string; from: number } | null>(null);
  const [over, setOver] = useState<{ region: string; at: number } | null>(null);

  const rot = rotateHours > 0;
  // Short: fewer tiles than the war needs. Fillable: its list still has entries it doesn't use.
  const short = rows.filter((r) => rot && r.tiles.length < need);
  const fillable = short.filter((r) => r.tiles.length < r.listSize);
  // Rows needing attention first, so the host sees what is short without opening the rest.
  const ordered = [...rows].sort((a, b) => Number(rot && b.tiles.length < need) - Number(rot && a.tiles.length < need));
  const shown = all ? ordered : ordered.slice(0, FIRST_ROWS);

  async function post(body: Record<string, unknown>, ok?: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${eventId}/territory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMsg({ type: 'error', text: data.error || 'That did not work.' });
      else {
        if (ok) setMsg({ type: 'ok', text: ok });
        router.refresh();
      }
    } catch {
      setMsg({ type: 'error', text: 'That did not work.' });
    } finally {
      setBusy(false);
    }
  }

  const setPool = (r: RegionPoolRow, ids: number[]) => post({ action: 'set-pool', region: r.key, tileIds: ids });

  const plan = rot
    ? `${days ? `${days} day${days === 1 ? '' : 's'}, ` : ''}a new tile every ${rotateHours}h: ${need * rows.length} tiles across ${rows.length} regions`
    : `Rotation is off: one tile a region, ${rows.length} tiles`;
  const state = !rot
    ? 'Turn on "Rotate every" in Board & rules to give each region a pool of tiles.'
    : short.length === 0
      ? 'Every region is filled for the whole war. Each region mixes Most kills and Fastest from its own bosses, raids and minigames.'
      : fillable.length
        ? `${fillable.length} region${fillable.length === 1 ? ' needs' : 's need'} more tiles for this length. Nothing is lost, the rest are added.`
        : `${short.length} region${short.length === 1 ? '' : 's'} ran out of different tiles: ${short.length === 1 ? 'its' : 'their'} tiles repeat in order.`;

  return (
    <section id="territory-pools" className="mb-5 scroll-mt-28 space-y-3 rounded-xl border border-card-border bg-card-bg p-4" aria-label="Regions">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-5 w-1 rounded bg-gold" aria-hidden />
          <h2 className="text-[15px] font-bold">Regions</h2>
          <span className="text-xs text-text-muted">{rot ? 'grouped by region, in the order they play' : 'one challenge a region'}</span>
        </div>
        <ClanLink href={`/admin/events/${eventId}/tiles?rules=1#territory-regions`} className="inline-flex min-h-11 items-center text-xs font-semibold text-gold hover:underline">
          Rotation and region worth
        </ClanLink>
      </div>

      {/* Fill the map */}
      <div className={`flex flex-wrap items-center gap-4 rounded-xl border p-4 ${rot ? 'border-gold bg-[#2a2117]' : 'border-card-border bg-brown-dark'}`}>
        <div
          className="hidden h-16 w-[120px] shrink-0 rounded-lg border border-[#5a4526] bg-cover bg-center sm:block"
          style={{ backgroundImage: `url(${WORLD_MAP_URL})` }}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <div className="font-serif text-xl font-bold">Fill the map</div>
          <div className="text-[#d8cbb3]">{plan}</div>
          <div className={`text-xs ${rot && short.length ? 'text-[#f2b45a]' : 'text-text-muted'}`}>{locked ? 'The war has started: tiles and pools are locked.' : state}</div>
        </div>
        {rot && !locked && (
          <div className="flex flex-col items-stretch gap-1.5">
            {fillable.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => post({ action: 'fill-pools', mode: 'fill' }, 'Every region is filled from its own list.')}
                className="min-h-11 rounded-lg border border-gold bg-gold px-4 font-extrabold text-brown-dark disabled:opacity-50"
              >
                Fill every region
              </button>
            )}
            {confirmOver ? (
              <span className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmOver(false);
                    void post({ action: 'fill-pools', mode: 'over' }, 'Every region was dealt again from its list.');
                  }}
                  className="min-h-11 rounded-lg border border-red-400/60 px-3 text-[13px] font-bold text-red-300 disabled:opacity-50"
                >
                  Yes, start over
                </button>
                <button type="button" onClick={() => setConfirmOver(false)} className="min-h-11 rounded-lg border border-[#5a4526] px-3 text-[13px] font-bold text-[#d8cbb3]">
                  Keep them
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmOver(true)}
                className="min-h-11 rounded-lg border border-[#5a4526] px-4 text-[13px] font-bold text-[#d8cbb3] disabled:opacity-50"
              >
                Start over
              </button>
            )}
          </div>
        )}
      </div>
      {msg && <p role="status" className={`text-sm ${msg.type === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>{msg.text}</p>}

      {/* One row per region: its pool in order */}
      {shown.map((r) => {
        const n = r.tiles.length;
        const full = !rot || n >= need;
        const amber = rot && !full;
        const pct = Math.min(100, Math.round((rot ? n / need : n ? 1 : 0) * 100));
        const liveIcon = r.live != null ? r.tiles[r.live]?.icon : null;
        const swapLeft = r.listSize > n;
        return (
          <div key={r.key} className={`space-y-2 rounded-xl border bg-brown-dark p-3 ${amber ? 'border-[#6b4a1f]' : 'border-card-border'}`}>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden>
                {liveIcon ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a small sprite from our image cache
                  <img src={liveIcon} alt="" width={24} height={24} className="h-6 w-6 object-contain [image-rendering:pixelated]" />
                ) : (
                  <span className="font-serif text-sm font-bold text-text-muted">{r.name[0]}</span>
                )}
              </span>
              <span className="text-[15px] font-extrabold">{r.name}</span>
              <span className="text-xs text-text-muted">{r.raid ? 'Raid region' : `+${r.worth} an hour`}</span>
              <span className="flex-1" />
              <span className="h-2 w-[100px] overflow-hidden rounded-full bg-[#2b241d]" aria-hidden>
                <span className={`block h-full ${amber ? 'bg-[#f2b45a]' : 'bg-[#8cc084]'}`} style={{ width: `${pct}%` }} />
              </span>
              <span className={`min-w-14 text-right text-[13px] font-extrabold ${amber ? 'text-[#f2b45a]' : 'text-[#8cc084]'}`}>{rot ? `${n} of ${need}` : `${Math.min(n, 1)} of 1`}</span>
            </div>
            {n === 0 ? (
              <p className="text-[13px] text-gold">No challenge: this region sits out.</p>
            ) : (
              <ol className="grid gap-1.5 sm:grid-cols-2" aria-label={`${r.name}'s tiles, in order`}>
                {r.tiles.map((t, i) => {
                  const isLive = rot && r.live === i;
                  const target = over?.region === r.key && over.at === i && drag?.region === r.key && drag.from !== i;
                  return (
                    <li
                      key={t.id}
                      draggable={!locked && n > 1}
                      onDragStart={(e) => {
                        setDrag({ region: r.key, from: i });
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        if (drag?.region !== r.key) return;
                        e.preventDefault();
                        setOver({ region: r.key, at: i });
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (!drag || drag.region !== r.key || drag.from === i) return;
                        const ids = r.tiles.map((x) => x.id);
                        const [moved] = ids.splice(drag.from, 1);
                        ids.splice(i, 0, moved);
                        setDrag(null);
                        setOver(null);
                        void setPool(r, ids);
                      }}
                      className={`flex min-h-11 items-center gap-1.5 rounded-lg border pl-1.5 text-xs ${
                        target ? 'border-gold border-dashed' : isLive ? 'border-gold bg-[#2a2117]' : 'border-[#2b241d] bg-card-bg'
                      } ${!locked && n > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    >
                      {!locked && n > 1 && (
                        <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden className="shrink-0">
                          <g fill="#6e604f">
                            <circle cx="2" cy="2" r="1.3" /><circle cx="6" cy="2" r="1.3" /><circle cx="2" cy="7" r="1.3" /><circle cx="6" cy="7" r="1.3" /><circle cx="2" cy="12" r="1.3" /><circle cx="6" cy="12" r="1.3" />
                          </g>
                        </svg>
                      )}
                      <span className="w-4 shrink-0 font-bold text-[#8f8170]">{i + 1}</span>
                      {t.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a small sprite from our image cache
                        <img src={t.icon} alt="" width={20} height={20} className="h-5 w-5 shrink-0 object-contain [image-rendering:pixelated]" />
                      ) : (
                        <span className="h-5 w-5 shrink-0" aria-hidden />
                      )}
                      <ClanLink
                        href={`/admin/events/${eventId}/tiles?tile=${t.id}`}
                        scroll={false}
                        className={`min-w-0 flex-1 truncate hover:underline ${isLive ? 'font-extrabold' : 'font-medium'}`}
                        title={`Edit ${t.label}`}
                      >
                        {regionPrefix(t.label, r.name)}
                        {t.measure == null && <span className="ml-1 text-gold">(not competitive yet)</span>}
                      </ClanLink>
                      {isLive && <span className="shrink-0 rounded bg-gold px-1.5 py-px text-[10px] font-extrabold text-brown-dark">Today</span>}
                      {!locked && n > 1 && (
                        // Dragging needs a mouse; on a touch screen the order moves a step at a time.
                        <span className="hidden shrink-0 pointer-coarse:flex">
                          {([[-1, 'up', 'M1 7l4-4 4 4'], [1, 'down', 'M1 3l4 4 4-4']] as const).map(([d, word, path]) => (
                            <button
                              key={word}
                              type="button"
                              disabled={busy || i + d < 0 || i + d >= n}
                              onClick={() => {
                                const ids = r.tiles.map((x) => x.id);
                                [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
                                void setPool(r, ids);
                              }}
                              className="flex h-11 w-8 items-center justify-center rounded-md hover:bg-white/5 disabled:opacity-30"
                              aria-label={`Move ${t.label} ${word}`}
                            >
                              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d={path} fill="none" stroke="#8f8170" strokeWidth="1.6" /></svg>
                            </button>
                          ))}
                        </span>
                      )}
                      {!locked && (
                        <>
                          {swapLeft && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => post({ action: 'swap-pool', region: r.key, tileId: t.id })}
                              className="min-h-11 shrink-0 rounded-md px-2 text-[11px] font-bold text-text-muted hover:text-gold disabled:opacity-50"
                              aria-label={`Swap ${t.label} for another from ${r.name}'s list`}
                            >
                              Swap
                            </button>
                          )}
                          {n > 1 && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setPool(r, r.tiles.filter((x) => x.id !== t.id).map((x) => x.id))}
                              className="flex h-11 w-9 shrink-0 items-center justify-center rounded-md hover:bg-white/5 disabled:opacity-50"
                              aria-label={`Remove ${t.label}`}
                            >
                              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M1 1l8 8M9 1l-8 8" stroke="#8f8170" strokeWidth="1.6" /></svg>
                            </button>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[#f2b45a]">
                {amber && n > 0 ? `${r.name} has ${n} of ${need} tiles. Its tiles repeat from day ${slotDay({ rotateHours }, n)}.` : ''}
              </span>
              {!locked && (
                <button
                  type="button"
                  onClick={() => setPicking((p) => (p === r.key ? null : r.key))}
                  aria-expanded={picking === r.key}
                  className="min-h-11 text-xs text-text-muted underline-offset-2 hover:text-gold hover:underline"
                >
                  Pick your own
                </button>
              )}
            </div>
            {picking === r.key && (
              <div className="space-y-2.5 rounded-lg border border-card-border bg-card-bg p-2.5 text-xs">
                {r.unused.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-text-muted">More from {r.name}&apos;s list:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {r.unused.map((label) => (
                        <button
                          key={label}
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPicking(null);
                            void post({ action: 'add-pool', region: r.key, label }, `${regionPrefix(label, r.name)} joins ${r.name}.`);
                          }}
                          className="min-h-11 rounded-lg border border-card-border px-3 font-semibold hover:border-gold/60 disabled:opacity-50"
                        >
                          Add {regionPrefix(label, r.name)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {spare.length > 0 ? (
                  <div>
                    <p className="mb-1.5 text-text-muted">Your own tiles from the editor below that decide no region yet:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {spare.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPicking(null);
                            void post({ action: 'set-pool', region: r.key, tileIds: [...r.tiles.map((x) => x.id), t.id] }, `${t.label} joins ${r.name}.`);
                          }}
                          className="min-h-11 rounded-lg border border-card-border px-3 font-semibold hover:border-gold/60 disabled:opacity-50"
                        >
                          Add {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-text-muted">To add a challenge of your own, make a tile in the editor below, then pick it here.</p>
                )}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {rows.length > FIRST_ROWS ? (
          <button type="button" onClick={() => setAll((v) => !v)} className="min-h-11 text-[13px] font-semibold text-gold hover:underline">
            {all ? 'Show fewer regions' : `Show the other ${rows.length - FIRST_ROWS} regions`}
          </button>
        ) : <span />}
        {!locked && <span className="text-xs text-text-muted">Swap rerolls one tile from that region&apos;s list. Drag to reorder, or use the arrows on a phone.</span>}
      </div>
    </section>
  );
}
