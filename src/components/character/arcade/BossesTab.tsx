'use client';

import { useCallback, useMemo, useState } from 'react';

import Input from '@/components/Input';
import { BOSSES } from '@/lib/constants';
import { METAL_LOOK, METALS, killTier, type Metal, type TierRead } from '@/lib/accountTiers';
import type { AccountProfile } from '@/lib/memberProfile';
import { personalBestEntries } from '@/lib/pbGroups';
import type { Trends } from '@/lib/statTrends';
import { activityImageUrl, bossIconForStatKey, bossImageForStatKey } from '@/lib/tileIcons';
import type { CollectionLogProps } from '@/app/members/[rsn]/CollectionLog';
import { CountUp, MetalShield, SectionHead, Segmented, Sprite, TierBar } from './parts';
import { PanelStat } from './SkillsTab';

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
}: {
  profile: AccountProfile;
  trends: Trends;
  bossPages: Record<string, string>;
  collection: CollectionLogProps;
  onOpenLogPage: (page: string) => void;
  /** Each boss's own rungs (lib/accountTiers killStepsFor), keyed by stat key. */
  killSteps: Record<string, number[]>;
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
  const [picked, setPicked] = useState<string | null>(null);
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
                  <MetalShield metal={tier.metal} size={18} title={`${look.label} tier`} className="absolute top-2 right-2" />
                  <div className="truncate pr-5 text-xs text-text-muted" title={bossLabel(b.key)}>
                    {bossLabel(b.key)}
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
}: {
  boss: AccountProfile['bosses'][number];
  trends: Trends;
  page: string | null;
  steps: number[] | undefined;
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
          <img src={art} alt="" className="pointer-events-none absolute -top-4 -right-6 h-40 w-40 object-contain opacity-25" aria-hidden />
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

        {times.length > 1 && (
          <div className="relative mt-5">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Best times</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              {times.slice(0, 8).map((t) => (
                <div key={t.activity} className="flex justify-between gap-2">
                  <span className="truncate text-text-muted">{t.label}</span>
                  <span className="font-mono text-gold">{t.time}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {logPage && (
          <button
            type="button"
            onClick={() => onOpenLogPage(logPage.name)}
            className="relative mt-5 flex w-full items-center gap-3 rounded-xl border border-card-border bg-black/30 px-3 py-2.5 text-left transition-colors hover:border-gold/50"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">Collection log</div>
              <div className="text-sm font-bold">
                {logPage.obtained} of {logPage.total} {logPage.complete ? 'done' : 'slots'}
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/40">
                <div className="h-full rounded-full bg-gold" style={{ width: `${logPage.total > 0 ? (logPage.obtained / logPage.total) * 100 : 0}%` }} />
              </div>
            </div>
            <span className="text-xs font-semibold text-gold">Open page</span>
          </button>
        )}
      </div>
    </aside>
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

