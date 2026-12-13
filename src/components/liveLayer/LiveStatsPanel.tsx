'use client';

import { useEffect, useState } from 'react';

import Switch from '@/components/Switch';
import { wikiImageUrl } from '@/lib/assetUrls';
import { formatGp } from '@/lib/itemPrices';
import { clock, signedClock, type LiveStats } from '@/lib/liveLayer/stats';
import { SKILL_NAMES } from '@/lib/studio/events';

import { useLiveLayer, type LayerState } from './LiveLayerProvider';
import { useNpcCard } from './lookupCache';

/** The overlay's switch, per viewer (this browser). Off by default. */
export const OVERLAY_KEY = 'anvil-live-stats-overlay';
export const OVERLAY_EVENT = 'anvil:live-stats-overlay';

export function readOverlayOn(): boolean {
  try {
    return localStorage.getItem(OVERLAY_KEY) === '1';
  } catch {
    return false;
  }
}

function setOverlayOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(OVERLAY_KEY, '1');
    else localStorage.removeItem(OVERLAY_KEY);
  } catch {
    // Private mode: for this visit.
  }
  window.dispatchEvent(new CustomEvent(OVERLAY_EVENT, { detail: on }));
}

/** The overlay switch as a hook: on/off and the setter, kept in step across the page. */
export function useOverlayOn(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(readOverlayOn());
    const l = (e: Event) => setOn(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener(OVERLAY_EVENT, l);
    return () => window.removeEventListener(OVERLAY_EVENT, l);
  }, []);
  return [on, setOverlayOn];
}

const skillIcon = (skill: number): string | null => {
  const n = SKILL_NAMES[skill];
  return n ? wikiImageUrl(`${n}_icon.png`) : null;
};

const short = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n)));

/** The rail's Stats tab (canvas B2a): the kill on now with its splits, the last kills, loot, deaths, damage, trips and experience an hour. */
export default function LiveStatsPanel({ delayLabel }: { delayLabel?: string }) {
  const layer = useLiveLayer();
  const [overlay, setOverlay] = useOverlayOn();
  if (!layer) return null;
  const { stats, running, tick } = layer;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="live-layer-stats">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[13px]">
        {!stats && !running ? (
          <p className="text-xs text-text-muted">Numbers show once the picture starts. They count only what the picture has shown.</p>
        ) : (
          <>
            <KillCard stats={stats} running={running} headMs={tick.headMs} />
            {stats?.focus && stats.focus.recent.length > 1 && <RecentKills stats={stats} />}
            <section className="grid grid-cols-2 gap-2">
              <Tile label="Loot this stream" value={stats ? formatGp(stats.lootGp) : '0'} gold>
                {stats && stats.loot.length > 0 && <p className="mt-1 truncate text-[11.5px] text-text-muted">{stats.loot.slice(-2).map((l) => l.label).join(', ')}</p>}
              </Tile>
              <Tile label="Deaths" value={String(stats?.deaths.length ?? 0)}>
                {!!stats?.deaths.length && (
                  <p className="mt-1 text-[12px] text-text-muted">
                    {stats.deaths.slice(-2).map((ms, i, all) => (
                      <span key={ms}>
                        <button type="button" className="text-gold hover:underline" onClick={() => layer.jump(ms, 'Death')}>
                          {clock(ms - layer.startMs)}
                        </button>
                        {i < all.length - 1 ? ' and ' : ' in'}
                      </span>
                    ))}
                  </p>
                )}
              </Tile>
              <Tile label="Damage" value={stats?.dps != null ? stats.dps.toFixed(1) : '0'} unit="a second">
                <p className="text-[12px] text-text-muted">{stats?.accuracy != null ? `${Math.round(stats.accuracy * 100)}% of shots hit` : 'No shots yet'}</p>
              </Tile>
              <Tile label="Trips" value={String(stats?.trips ?? 0)}>
                <p className="text-[12px] text-text-muted">{stats?.killsPerTrip != null ? `${stats.killsPerTrip.toFixed(1)} kills a trip` : 'No kills yet'}</p>
              </Tile>
            </section>
            {!!stats?.xpRates.length && (
              <section className="rounded-lg border border-card-border bg-card-bg p-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Experience an hour</p>
                <ul className="mt-1.5 space-y-1 text-[12.5px]">
                  {stats.xpRates.slice(0, 6).map((r) => {
                    const icon = skillIcon(r.skill);
                    return (
                      <li key={r.skill} className="flex items-center gap-2">
                        {/* eslint-disable-next-line @next/next/no-img-element -- our own wiki image cache */}
                        {icon && <img alt="" src={icon} className="h-4 [image-rendering:pixelated]" />}
                        {SKILL_NAMES[r.skill] ?? 'Skill'}
                        <span className="ml-auto font-mono tabular-nums">{short(r.perHour)}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-card-border px-4 py-2.5 text-[12.5px]">
        <Switch checked={overlay} onChange={setOverlay}>
          Show on the picture
        </Switch>
        <span className="ml-auto text-[11.5px] text-text-muted">{delayLabel ? `From the stream, ${delayLabel.toLowerCase()}` : 'From the stream'}</span>
      </div>
    </div>
  );
}

function Tile({ label, value, unit, gold, children }: { label: string; value: string; unit?: string; gold?: boolean; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-card-border bg-card-bg p-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">{label}</p>
      <p className="mt-1">
        <span className={`font-mono text-[20px] font-semibold tabular-nums ${gold ? 'text-gold-light' : ''}`}>{value}</span>
        {unit && <span className="text-[12px] text-text-muted"> {unit}</span>}
      </p>
      {children}
    </div>
  );
}

function KillCard({ stats, running, headMs }: { stats: LiveStats | null; running: LayerState['running']; headMs: number | null }) {
  const focus = stats?.focus ?? null;
  const npcId = running?.npcId ?? focus?.npcId ?? null;
  const card = useNpcCard(npcId != null && npcId >= 0 ? npcId : null);
  const name = card?.name ?? focus?.name ?? 'Fight';
  const sameNpc = focus && running && running.npcId === focus.npcId;
  const killNo = (sameNpc || !running ? focus?.kills ?? 0 : 0) + (running ? 1 : 0);
  const timer = running && headMs != null ? headMs - running.startMs : focus ? focus.recent[focus.recent.length - 1] : null;
  const pb = focus?.pbMs ?? null;
  return (
    <section className="rounded-lg border border-card-border bg-card-bg p-3" data-testid="live-layer-kill">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">{killNo ? `Kill ${killNo}, ${name}` : name}</p>
        {!!stats?.trips && <span className="text-[11.5px] text-text-muted">Trip {stats.trips}</span>}
      </div>
      <div className="mt-1 flex items-baseline gap-3">
        <span className="font-mono text-[30px] font-semibold leading-none tabular-nums">{timer != null ? clock(timer) : '0:00'}</span>
        {pb != null && (
          <span className="text-[12.5px] text-text-muted">
            PB <b className="font-mono font-semibold text-gold-light">{clock(pb)}</b>
          </span>
        )}
      </div>
      {focus && (!running || sameNpc) && (
        <table className="mt-2.5 w-full text-[12px]">
          <thead>
            <tr className="text-text-muted">
              <td>Split</td>
              <td className="text-right">{running ? 'Now' : 'Last'}</td>
              <td className="text-right">Best</td>
              <td className="text-right">+/-</td>
            </tr>
          </thead>
          <tbody>
            {focus.splits.map((r) => (
              <tr key={r.label}>
                <td className="py-0.5 text-text-muted">{r.label}</td>
                <td className="text-right font-mono">{running ? (r.label === 'Kill' ? <span className="text-text-muted">running</span> : '') : r.now != null ? clock(r.now) : ''}</td>
                <td className="text-right font-mono text-text-muted">{r.best != null ? clock(r.best) : ''}</td>
                <td className={`text-right font-mono ${r.diff == null || running ? '' : r.diff > 0 ? 'text-accent-red' : 'text-accent-green-light'}`}>{!running && r.diff != null ? signedClock(r.diff) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function RecentKills({ stats }: { stats: LiveStats }) {
  const f = stats.focus!;
  const max = Math.max(...f.recent, f.pbMs ?? 0);
  const first = f.kills - f.recent.length + 1;
  return (
    <section className="rounded-lg border border-card-border bg-card-bg p-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Last {f.recent.length} kills</p>
        <span className="text-[11.5px] text-text-muted">
          avg {clock(f.averageMs)}, best today {clock(f.bestMs)}
        </span>
      </div>
      <div className="relative mt-2 flex h-[74px] items-end gap-1.5">
        {f.recent.map((ms, i) => (
          <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={clock(ms)}>
            <span className={`w-full rounded-t-sm ${ms === f.bestMs ? 'bg-gold-light' : 'bg-gold/55'}`} style={{ height: `${Math.max(4, (ms / max) * 80)}%` }} />
            <span className="text-[10px] text-text-muted">{first + i}</span>
          </div>
        ))}
        {f.pbMs != null && (
          <>
            <span className="pointer-events-none absolute inset-x-0 border-t border-dashed border-gold-light/70" style={{ bottom: `calc(16px + ${(f.pbMs / max) * 80 * 0.78}%)` }} />
            <span className="absolute -top-1 right-0 text-[10.5px] text-gold-light">PB {clock(f.pbMs)}</span>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * The compact stats overlay on the stage (canvas B2b): drawn as page HTML over OUR 3D picture only,
 * never over an embedded video. Off by default, per viewer; any corner, remembered.
 */
export function LiveStatsOverlay() {
  const layer = useLiveLayer();
  const [on] = useOverlayOn();
  const [corner, setCorner] = useState<'tl' | 'tr' | 'bl' | 'br'>('tl');
  useEffect(() => {
    try {
      const c = localStorage.getItem(`${OVERLAY_KEY}:corner`);
      if (c === 'tl' || c === 'tr' || c === 'bl' || c === 'br') setCorner(c);
    } catch {
      // Default corner.
    }
  }, []);
  if (!layer || !on) return null;
  const { stats, running, tick } = layer;
  const timer = running && tick.headMs != null ? tick.headMs - running.startMs : null;
  const killNo = (stats?.focus && running?.npcId === stats.focus.npcId ? stats.focus.kills : 0) + (running ? 1 : 0);
  const topXp = stats?.xpRates[0];
  const next = (c: typeof corner) => {
    setCorner(c);
    try {
      localStorage.setItem(`${OVERLAY_KEY}:corner`, c);
    } catch {
      // For this visit.
    }
  };
  const pos = { tl: 'left-3 top-12', tr: 'right-3 top-12', bl: 'left-3 bottom-3', br: 'right-3 bottom-3' }[corner];
  const order: (typeof corner)[] = ['tl', 'tr', 'br', 'bl'];
  return (
    <div className={`pointer-events-auto absolute z-[12] ${pos} flex items-stretch gap-3 rounded-lg border border-white/15 bg-black/70 px-3 py-2 text-white shadow-lg backdrop-blur-sm`} data-testid="live-layer-overlay">
      {killNo > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wider text-white/60">Kill {killNo}</p>
          <p className="font-mono text-[18px] font-semibold leading-tight tabular-nums">{timer != null ? clock(timer) : clock(stats?.focus?.recent.at(-1) ?? 0)}</p>
          {stats?.focus?.pbMs != null && <p className="text-[10.5px] text-white/60">PB {clock(stats.focus.pbMs)}</p>}
        </div>
      )}
      <div>
        <p className="font-mono text-[15px] font-semibold leading-tight text-gold-light">{formatGp(stats?.lootGp ?? 0)}</p>
        <p className="text-[10.5px] text-white/60">loot</p>
      </div>
      {topXp && (
        <div>
          <p className="font-mono text-[15px] font-semibold leading-tight">{short(topXp.perHour)}</p>
          <p className="text-[10.5px] text-white/60">{SKILL_NAMES[topXp.skill]} xp/h</p>
        </div>
      )}
      <div className="text-[10.5px] text-white/60">
        {!!stats?.trips && <p>Trip {stats.trips}</p>}
        <p>{stats?.deaths.length === 1 ? '1 death' : `${stats?.deaths.length ?? 0} deaths`}</p>
      </div>
      <button
        type="button"
        onClick={() => next(order[(order.indexOf(corner) + 1) % order.length])}
        className="-mr-1 self-start rounded px-1 text-[11px] text-white/50 hover:text-white"
        title="Move to the next corner"
        aria-label="Move the stats to the next corner"
      >
        ⤢
      </button>
    </div>
  );
}
