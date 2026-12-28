'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import Input from '@/components/Input';
import { BOSSES } from '@/lib/constants';
import { METAL_LOOK, METALS, killTier, type Metal, type TierRead } from '@/lib/accountTiers';
import type { BossTask } from '@/lib/combatTasks';
import type { AccountProfile } from '@/lib/memberProfile';
import { personalBestEntries } from '@/lib/pbGroups';
import type { Trends } from '@/lib/statTrends';
import { activityImageUrl, bossIconForStatKey, bossImageForStatKey, itemIconUrl } from '@/lib/tileIcons';
import type { CollectionLogProps } from '@/app/members/[rsn]/CollectionLog';
import { CountUp, MetalShield, SectionHead, Segmented, Sprite, TierBar } from './parts';
import { PanelStat } from './SkillsTab';
import { setUrlParams } from '@/lib/urlState';

// Every boss they have killed as a tile in its kill-tier metal, and one panel that pulls together
// what used to sit on four tabs: kills, tier, hours, this week, best times and the log page.

type Sort = 'kills' | 'hours' | 'close' | 'week';

const bossLabel = (key: string) => BOSSES.find((b) => b.key === key)?.label ?? key;

export default function BossesTab({
  profile,
  trends,
  bossPages,
  collection,
  onOpenLogPage,
  killSteps,
  bossTasks,
  initialPick,
}: {
  profile: AccountProfile;
  trends: Trends;
  bossPages: Record<string, string>;
  collection: CollectionLogProps;
  onOpenLogPage: (page: string) => void;
  /** Each boss's own rungs (lib/accountTiers killStepsFor), keyed by stat key. */
  killSteps: Record<string, number[]>;
  /** Each killed boss's combat tasks, keyed by stat key. */
  bossTasks: Record<string, BossTask[]>;
  /** The boss to open on, when one was asked for. */
  initialPick?: string;
}) {
  const tierOf = useCallback((b: { key: string; kc: number }) => killTier(b.kc, killSteps[b.key]), [killSteps]);
  const bosses = useMemo(() => profile.bosses.filter((b) => b.kc > 0), [profile.bosses]);
  const [sort, setSort] = useState<Sort>('kills');
  const ordered = useMemo(() => {
    const list = bosses.slice();
    if (sort === 'kills') list.sort((a, b) => b.kc - a.kc);
    if (sort === 'hours') list.sort((a, b) => b.ehb - a.ehb);
    if (sort === 'close') list.sort((a, b) => closeness(tierOf(b)) - closeness(tierOf(a)));
    if (sort === 'week') list.sort((a, b) => (trends.bosses[b.key]?.week ?? 0) - (trends.bosses[a.key]?.week ?? 0) || b.kc - a.kc);
    return list;
  }, [bosses, sort, trends.bosses, tierOf]);
  const defaultKey = useMemo(() => {
    const busiest = bosses.reduce<{ key: string; week: number } | null>((best, b) => {
      const w = trends.bosses[b.key]?.week ?? 0;
      return w > 0 && (!best || w > best.week) ? { key: b.key, week: w } : best;
    }, null);
    return busiest?.key ?? bosses.slice().sort((a, b) => b.kc - a.kc)[0]?.key ?? null;
  }, [bosses, trends.bosses]);
  const [picked, setPickedState] = useState<string | null>(initialPick ?? null);
  // In the address, so a refresh or a shared link opens on the same boss.
  const setPicked = (key: string) => {
    setPickedState(key);
    setUrlParams({ boss: key });
  };
  // Warm every boss's art once, so switching bosses swaps the picture at once instead of waiting.
  useEffect(() => {
    for (const b of bosses) {
      const src = bossImageForStatKey(b.key);
      if (src) new Image().src = src;
    }
  }, [bosses]);
  const selected = bosses.find((b) => b.key === (picked ?? defaultKey)) ?? null;

  const totalKills = bosses.reduce((s, b) => s + b.kc, 0);
  const weekKills = bosses.reduce((s, b) => s + (trends.bosses[b.key]?.week ?? 0), 0);
  const byMetal = useMemo(() => {
    const out = new Map<Metal, number>();
    for (const b of bosses) {
      const m = tierOf(b).metal;
      out.set(m, (out.get(m) ?? 0) + 1);
    }
    return out;
  }, [bosses, tierOf]);

  if (bosses.length === 0) {
    return <p className="rounded-xl border border-dashed border-card-border p-8 text-center text-sm text-text-muted">No boss kills on the hiscores yet.</p>;
  }

  return (
    <div className="space-y-8">
      <section className="grid gap-3 rounded-2xl border border-card-border bg-card-bg p-5 sm:grid-cols-[auto_auto_auto_1fr] sm:items-center sm:gap-8">
        <Big label="Total kills" value={totalKills} />
        <Big label="Hours bossed" value={Math.round(profile.efficiency?.ehb ?? 0)} suffix="h" />
        <Big label="This week" value={weekKills} plus />
        <div>
          <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Kill tiers, {bosses.length} bosses</div>
          <div className="flex flex-wrap gap-2">
            {METALS.filter((m) => byMetal.get(m)).reverse().map((m) => (
              <span key={m} className="flex items-center gap-1.5 rounded-lg border bg-black/30 px-2 py-1" style={{ borderColor: `${METAL_LOOK[m].color}55` }}>
                <MetalShield metal={m} size={18} />
                <span className="text-sm font-black tabular-nums">{byMetal.get(m)}</span>
                <span className="text-[11px] text-text-muted">{METAL_LOOK[m].label}</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section>
          <SectionHead title="Bosses" aside="click one for everything about it">
            <Segmented
              label="Sort bosses"
              value={sort}
              onChange={setSort}
              options={[
                ['kills', 'Most kills'],
                ['hours', 'Most hours'],
                ['close', 'Next tier'],
                ['week', 'This week'],
              ]}
            />
          </SectionHead>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {ordered.map((b, i) => {
              const tier = tierOf(b);
              const look = METAL_LOOK[tier.metal];
              const week = trends.bosses[b.key]?.week ?? 0;
              const isSel = selected?.key === b.key;
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => setPicked(b.key)}
                  aria-pressed={isSel}
                  className={`arc-rise group relative overflow-hidden rounded-xl border p-3 text-left transition-transform hover:-translate-y-0.5 ${tier.metal === 'gilded' ? 'arc-glow' : ''}`}
                  style={{
                    borderColor: isSel ? look.light : `${look.color}55`,
                    background: isSel ? `linear-gradient(160deg, ${look.color}33, #1c1714 70%)` : `linear-gradient(160deg, ${look.color}14, #1c1714 60%)`,
                    animationDelay: `${Math.min(i, 30) * 18}ms`,
                  }}
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-text-muted" title={bossLabel(b.key)}>
                      {bossLabel(b.key)}
                    </span>
                    <MetalShield metal={tier.metal} size={20} shine shineDelay={(i % 12) * 180} title={`${look.label} tier`} className="-my-1" />
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <Sprite src={bossIconForStatKey(b.key)} size={26} />
                    <span className="text-xl font-black leading-tight tabular-nums">{b.kc.toLocaleString()}</span>
                  </div>
                  <TierBar progress={tier.progress} metal={tier.next ?? tier.metal} height={4} className="mt-2.5" />
                  <div className="mt-1 flex justify-between text-[10.5px] text-text-muted">
                    <span>{tier.next && tier.nextAt ? `${(tier.nextAt - b.kc).toLocaleString()} to ${METAL_LOOK[tier.next].label}` : 'Gilded'}</span>
                    {week > 0 && <span className="font-bold text-accent-green-light">+{week}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {selected && (
          <BossPanel
            boss={selected}
            trends={trends}
            page={bossPages[selected.key] ?? null}
            steps={killSteps[selected.key]}
            tasks={bossTasks[selected.key] ?? null}
            collection={collection}
            onOpenLogPage={onOpenLogPage}
          />
        )}
      </div>

      <BestTimes bests={collection.bests} />
    </div>
  );
}

/** How close a kill count is to its next tier, 0–1; a gilded boss sorts last. */
function closeness(t: TierRead): number {
  return t.next ? t.progress : -1;
}

function Big({ label, value, suffix = '', plus }: { label: string; value: number; suffix?: string; plus?: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">{label}</div>
      <div className={`text-3xl font-black ${plus && value > 0 ? 'text-accent-green-light' : 'text-foreground'}`}>
        {plus && value > 0 ? '+' : ''}
        <CountUp value={value} />
        {suffix}
      </div>
    </div>
  );
}

function BossPanel({
  boss,
  trends,
  page,
  collection,
  onOpenLogPage,
  steps,
  tasks,
}: {
  boss: AccountProfile['bosses'][number];
  trends: Trends;
  page: string | null;
  steps: number[] | undefined;
  tasks: BossTask[] | null;
  collection: CollectionLogProps;
  onOpenLogPage: (page: string) => void;
}) {
  const tier = killTier(boss.kc, steps);
  const look = METAL_LOOK[tier.metal];
  const trend = trends.bosses[boss.key];
  const weeks = trend?.weeks ?? [];
  const peak = Math.max(...weeks, 1);
  const logPage = page ? collection.pages.find((p) => p.name === page) ?? null : null;
  const times = page ? collection.bestsByPage[page] ?? [] : [];
  const art = bossImageForStatKey(boss.key);

  return (
    <aside className="lg:sticky lg:top-4">
      <div className="relative overflow-hidden rounded-2xl border p-5" style={{ borderColor: `${look.color}66`, background: `linear-gradient(170deg, ${look.color}2a, #1c1714 55%)` }}>
        {art && (
          // eslint-disable-next-line @next/next/no-img-element -- the boss's own picture, decoration
          <img key={art} src={art} alt="" className="arc-fade pointer-events-none absolute -top-4 -right-6 h-40 w-40 object-contain opacity-25" aria-hidden />
        )}
        <div className="relative">
          <div className="text-sm text-text-muted">{bossLabel(boss.key)}</div>
          <div className="mt-1 flex items-center gap-3">
            <span className="text-5xl font-black leading-none tabular-nums">{boss.kc.toLocaleString()}</span>
            <span className="text-sm text-text-muted">kills</span>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <MetalShield metal={tier.metal} size={44} shine />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-black uppercase tracking-wide" style={{ color: look.light }}>
                {look.label} tier
              </div>
              <TierBar progress={tier.progress} metal={tier.next ?? tier.metal} height={8} className="mt-1.5" />
              <div className="mt-1 text-[11px] text-text-muted">
                {tier.next && tier.nextAt ? `${(tier.nextAt - boss.kc).toLocaleString()} kills to ${METAL_LOOK[tier.next].label}, at ${tier.nextAt.toLocaleString()}` : 'The top tier'}
              </div>
            </div>
          </div>
        </div>

        <dl className="relative mt-5 grid grid-cols-2 gap-3">
          <PanelStat label="Hours" value={boss.ehb > 0 ? `${boss.ehb.toFixed(1)}h` : 'None'} />
          <PanelStat label="This week" value={trend && trend.week > 0 ? `+${trend.week}` : 'Quiet'} tone={trend && trend.week > 0 ? 'up' : undefined} />
          <PanelStat label="World rank" value={boss.rank > 0 ? `#${boss.rank.toLocaleString()}` : 'Unranked'} />
          <PanelStat label="Best time" value={times[0]?.time ?? 'None'} />
        </dl>

        {weeks.some((w) => w > 0) && (
          <div className="relative mt-5">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Kills, last 8 weeks</div>
            <div className="flex h-14 items-end gap-1.5">
              {weeks.map((w, i) => (
                <span key={i} className="flex h-full flex-1 items-end" title={`${w} kills`}>
                  <span className="arc-grow block w-full rounded-t" style={{ height: `${Math.max(4, (w / peak) * 100)}%`, background: i === weeks.length - 1 ? look.light : `${look.color}99`, animationDelay: `${i * 40}ms` }} />
                </span>
              ))}
            </div>
          </div>
        )}

        <BossDetails key={boss.key} page={logPage} times={times} tasks={tasks} collection={collection} onOpenLogPage={onOpenLogPage} accent={look.light} />
      </div>
    </aside>
  );
}

type Detail = 'log' | 'tasks' | 'times';

const CA_TIER_COLOR: Record<string, string> = {
  Easy: '#9ca3af', Medium: '#4fa96a', Hard: '#41b3d3', Elite: '#a78bfa', Master: '#d9483b', Grandmaster: '#e8b33a',
};

/** The boss's log page, its combat tasks and its best times, one at a time, right in the panel. */
function BossDetails({
  page,
  times,
  tasks,
  collection,
  onOpenLogPage,
  accent,
}: {
  page: CollectionLogProps['pages'][number] | null;
  times: { label: string; time: string; activity: string }[];
  tasks: BossTask[] | null;
  collection: CollectionLogProps;
  onOpenLogPage: (page: string) => void;
  accent: string;
}) {
  const options: [Detail, string][] = [];
  if (page) options.push(['log', `Log ${page.obtained}/${page.total}`]);
  if (tasks?.length) options.push(['tasks', `Tasks ${tasks.filter((t) => t.done).length}/${tasks.length}`]);
  if (times.length) options.push(['times', times.length > 1 ? `Times ${times.length}` : 'Time']);
  const [view, setView] = useState<Detail | null>(null);
  const shown = view && options.some(([k]) => k === view) ? view : options[0]?.[0] ?? null;
  if (!shown) return null;

  return (
    <div className="relative mt-5">
      <Segmented label="Boss details" value={shown} onChange={setView} options={options} />
      <div className="mt-3">
        {shown === 'log' && page && <LogGrid page={page} collection={collection} onOpenLogPage={onOpenLogPage} />}
        {shown === 'tasks' && tasks && <TaskList tasks={tasks} />}
        {shown === 'times' && (
          <div className="space-y-1 text-xs">
            {times.map((t) => (
              <div key={t.activity} className="flex justify-between gap-2 rounded-lg bg-black/25 px-2.5 py-1.5">
                <span className="truncate text-text-muted">{t.label}</span>
                <span className="font-mono font-bold" style={{ color: accent }}>{t.time}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LogGrid({ page, collection, onOpenLogPage }: { page: CollectionLogProps['pages'][number]; collection: CollectionLogProps; onOpenLogPage: (page: string) => void }) {
  const items = collection.catalogue[page.name] ?? [];
  const owned = useMemo(() => new Set(page.ownedIds), [page.ownedIds]);
  const kills = collection.killcounts?.[page.name] ?? [];
  return (
    <div>
      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-black/40">
        <div className="h-full rounded-full bg-gold" style={{ width: `${page.total > 0 ? (page.obtained / page.total) * 100 : 0}%` }} />
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {items.map((item) => {
          const has = owned.has(item.id);
          const qty = collection.quantities[item.id] ?? 0;
          return (
            <div
              key={item.id}
              title={has ? `${item.name}${qty > 1 ? `, ${qty.toLocaleString()} of them` : ''}` : `${item.name}, not yet`}
              className={`relative flex aspect-square items-center justify-center rounded-lg border ${has ? 'border-gold/45 bg-gold/10' : 'border-card-border/70 bg-black/30'}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- item sprite */}
              <img src={itemIconUrl(item.id)} alt={item.name} loading="lazy" className={`h-[70%] w-[70%] object-contain ${has ? '' : 'opacity-[0.12] grayscale'}`} />
              {has && qty > 1 && (
                <span className="absolute -top-1 -right-1 rounded border border-card-border bg-brown-dark px-0.5 font-mono text-[8.5px] text-gold">
                  {qty > 999 ? `${Math.round(qty / 1000)}k` : qty}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {kills.length > 1 && (
        <div className="mt-2 text-[11px] text-text-muted">{kills.map((k) => `${k.label}: ${k.count.toLocaleString()}`).join(', ')}</div>
      )}
      <button type="button" onClick={() => onOpenLogPage(page.name)} className="mt-2 text-xs font-semibold text-gold hover:underline">
        Open in the collection log
      </button>
    </div>
  );
}

function TaskList({ tasks }: { tasks: BossTask[] }) {
  const [all, setAll] = useState(false);
  const todo = tasks.filter((t) => !t.done);
  const list = all ? tasks : todo.length ? todo : tasks;
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-1">
        {Object.keys(CA_TIER_COLOR).map((tier) => {
          const of = tasks.filter((t) => t.tier === tier);
          if (!of.length) return null;
          const done = of.filter((t) => t.done).length;
          return (
            <span key={tier} className="rounded-md border bg-black/30 px-1.5 py-0.5 text-[10.5px]" style={{ borderColor: `${CA_TIER_COLOR[tier]}66` }}>
              <span style={{ color: CA_TIER_COLOR[tier] }}>{tier}</span> <span className="font-bold tabular-nums">{done}/{of.length}</span>
            </span>
          );
        })}
      </div>
      <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
        {list.map((t) => (
          <li key={t.name} className={`flex gap-2 rounded-lg px-2.5 py-1.5 ${t.done ? 'bg-accent-green/10' : 'bg-black/25'}`} title={t.description ?? undefined}>
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: CA_TIER_COLOR[t.tier] ?? '#888' }} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className={`block text-xs font-semibold ${t.done ? 'text-accent-green-light' : ''}`}>
                {t.done ? '✓ ' : ''}
                {t.name}
              </span>
              {t.description && <span className="block text-[11px] leading-snug text-text-muted">{t.description}</span>}
            </span>
          </li>
        ))}
      </ul>
      {todo.length > 0 && todo.length < tasks.length && (
        <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-semibold text-gold hover:underline">
          {all ? 'Only what is left' : `Show the ${tasks.length - todo.length} done too`}
        </button>
      )}
    </div>
  );
}

/** Every best time, one row per boss and mode; a raid's team sizes open from the row. */
function BestTimes({ bests }: { bests: CollectionLogProps['bests'] }) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? bests.filter((b) => b.activity.toLowerCase().includes(q)) : bests;
  }, [bests, filter]);
  const entries = useMemo(() => personalBestEntries(shown), [shown]);
  if (bests.length === 0) return null;
  return (
    <section>
      <SectionHead title="Personal bests" aside={`${bests.length} times`}>
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a time" className="w-48 px-2 py-1 text-xs" />
      </SectionHead>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((e) => {
          const expandable = e.variants.length > 0;
          const isOpen = open === e.name;
          return (
            <div key={e.name} className="rounded-xl border border-card-border bg-card-bg">
              <button
                type="button"
                disabled={!expandable}
                onClick={() => setOpen(isOpen ? null : e.name)}
                aria-expanded={expandable ? isOpen : undefined}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left enabled:hover:bg-gold/5 disabled:cursor-default"
              >
                <Sprite src={activityImageUrl(e.mode ? e.name : e.base)} size={26} />
                <span className="min-w-0 flex-1 truncate text-sm">{e.name}</span>
                <span className="font-mono text-sm font-bold text-gold">{e.best}</span>
                {expandable && <span className={`text-xs text-text-dim transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden>{'›'}</span>}
              </button>
              {isOpen && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 px-3 pb-3 text-xs">
                  {e.variants.map((v) => (
                    <div key={v.activity} className="flex justify-between gap-2">
                      <span className="text-text-muted">{v.team === 'Solo' ? 'Solo' : `${v.team} players`}</span>
                      <span className="font-mono text-gold">{v.time}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {entries.length === 0 && <p className="col-span-full py-4 text-center text-xs text-text-muted">No time matches that.</p>}
      </div>
    </section>
  );
}

