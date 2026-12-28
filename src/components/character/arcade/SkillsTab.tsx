'use client';

import { useMemo, useState } from 'react';

import { SKILL_LABELS } from '@/lib/constants';
import type { AccountProfile } from '@/lib/memberProfile';
import type { LevelUp, Trends } from '@/lib/statTrends';
import { activityIconUrl, skillIconUrl } from '@/lib/tileIcons';
import { setUrlParams } from '@/lib/urlState';
import { progressToLevel } from '@/lib/xp';
import { CountUp, SectionHead, Segmented, Sprite, fmtCompact } from './parts';

// Every skill as a tile, the road to max above them, and one panel with everything about the skill
// that is picked. A 99 glows; 200m XP turns it gilded.

const XP_99 = 13_034_431;
const XP_GOALS = [25_000_000, 50_000_000, 100_000_000, 200_000_000];

type Sort = 'game' | 'level' | 'close' | 'week';

export default function SkillsTab({ profile, trends, levels, initialPick }: { profile: AccountProfile; trends: Trends; levels: Record<string, LevelUp[]>; /** The skill to open on, when one was asked for. */ initialPick?: string }) {
  const skills = useMemo(() => profile.skills.filter((s) => s.key !== 'overall'), [profile.skills]);
  const [sort, setSort] = useState<Sort>('game');
  const ordered = useMemo(() => {
    const list = skills.slice();
    if (sort === 'level') list.sort((a, b) => b.xp - a.xp);
    if (sort === 'close') list.sort((a, b) => remainingTo99(a.xp) - remainingTo99(b.xp));
    if (sort === 'week') list.sort((a, b) => (trends.skills[b.key]?.week ?? 0) - (trends.skills[a.key]?.week ?? 0));
    return list;
  }, [skills, sort, trends.skills]);

  // Opens on the skill they trained most this week, else the one nearest 99.
  const defaultKey = useMemo(() => {
    const busiest = skills.reduce<{ key: string; week: number } | null>((best, s) => {
      const w = trends.skills[s.key]?.week ?? 0;
      return w > 0 && (!best || w > best.week) ? { key: s.key, week: w } : best;
    }, null);
    if (busiest) return busiest.key;
    const near = skills.filter((s) => s.xp < XP_99).sort((a, b) => remainingTo99(a.xp) - remainingTo99(b.xp))[0];
    return near?.key ?? skills[0]?.key ?? null;
  }, [skills, trends.skills]);
  const [picked, setPickedState] = useState<string | null>(initialPick ?? null);
  // In the address, so a refresh or a shared link opens on the same skill.
  const setPicked = (key: string) => {
    setPickedState(key);
    setUrlParams({ skill: key });
  };
  const selected = skills.find((s) => s.key === (picked ?? defaultKey)) ?? null;

  const maxed = skills.filter((s) => s.xp >= XP_99).length;
  const xpToMax = skills.reduce((sum, s) => sum + Math.max(0, XP_99 - s.xp), 0);
  const maxPct = skills.length > 0 ? skills.reduce((sum, s) => sum + Math.min(1, s.xp / XP_99), 0) / skills.length : 0;
  const ttm = profile.efficiency?.ttm ?? null;

  const activities = profile.activities.filter((a) => a.group !== 'collection' && a.score > 0);

  if (skills.length === 0) {
    return <p className="rounded-xl border border-dashed border-card-border p-8 text-center text-sm text-text-muted">No skills read yet. They appear after the next hiscores check.</p>;
  }

  return (
    <div className="space-y-8">
      {/* The road to max: a bar per skill, filled toward 99. */}
      <section className="rounded-2xl border border-card-border bg-card-bg p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">Road to max cape</div>
            <div className="mt-1 flex items-baseline gap-3">
              <span className="text-4xl font-black text-gold">
                <CountUp value={maxed} />
              </span>
              <span className="text-sm text-text-muted">of {skills.length} skills at 99</span>
            </div>
          </div>
          <div className="flex gap-6 text-right">
            <Stat label="To max" value={xpToMax > 0 ? `${fmtCompact(xpToMax)} XP` : 'Maxed'} />
            {ttm != null && ttm >= 1 && <Stat label="Efficient hours left" value={`${Math.round(ttm).toLocaleString()}h`} />}
            <Stat label="Of the way" value={`${Math.floor(maxPct * 100)}%`} gold />
          </div>
        </div>
        <div className="mt-5 flex h-28 items-end gap-[3px] sm:gap-1.5">
          {skills.map((s, i) => {
            const pct = Math.min(1, s.xp / XP_99);
            const done = s.xp >= XP_99;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setPicked(s.key)}
                className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                title={`${SKILL_LABELS[s.key] ?? s.key}: level ${s.level}${done ? '' : `, ${fmtCompact(XP_99 - s.xp)} XP to 99`}`}
              >
                <span className="relative flex w-full flex-1 items-end overflow-hidden rounded-t-md bg-black/40">
                  <span
                    className={`arc-grow block w-full rounded-t-md ${done ? 'bg-gradient-to-t from-gold-dark to-gold-light' : 'bg-gradient-to-t from-[#3a2c18] to-gold/70'} group-hover:brightness-125`}
                    style={{ height: `${Math.max(4, pct * 100)}%`, animationDelay: `${i * 25}ms` }}
                  />
                </span>
                <Sprite src={skillIconUrl(s.key)} size={16} className={selected?.key === s.key ? '' : 'opacity-70 group-hover:opacity-100'} />
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section>
          <SectionHead title="Skills">
            <Segmented
              label="Sort skills"
              value={sort}
              onChange={setSort}
              options={[
                ['game', 'Game order'],
                ['level', 'Highest'],
                ['close', 'Closest to 99'],
                ['week', 'This week'],
              ]}
            />
          </SectionHead>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {ordered.map((s, i) => {
              const done = s.xp >= XP_99;
              const gilded = s.xp >= 200_000_000;
              const prog = progressToLevel(s.xp, 99);
              const week = trends.skills[s.key]?.week ?? 0;
              const isSel = selected?.key === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setPicked(s.key)}
                  aria-pressed={isSel}
                  className={`arc-rise group relative overflow-hidden rounded-xl border p-3 text-left transition-transform hover:-translate-y-0.5 ${
                    isSel ? 'border-gold bg-gold/10' : done ? 'border-gold/40 bg-[#21190f]' : 'border-card-border bg-card-bg hover:border-gold/40'
                  } ${gilded ? 'arc-glow' : ''}`}
                  style={{ animationDelay: `${i * 18}ms` }}
                >
                  {done && <span className="pointer-events-none absolute -top-6 -right-6 h-16 w-16 rounded-full bg-gold/20 blur-xl" aria-hidden />}
                  <div className="flex items-center gap-2.5">
                    <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${done ? 'bg-gold/15' : 'bg-black/30'}`}>
                      <Sprite src={skillIconUrl(s.key)} size={24} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs text-text-muted">{SKILL_LABELS[s.key] ?? s.key}</div>
                      <div className={`text-2xl font-black leading-none tabular-nums ${done ? 'text-gold' : 'text-foreground'}`}>{s.level}</div>
                    </div>
                  </div>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-black/40">
                    <div className={`h-full rounded-full ${done ? 'bg-gold' : 'bg-gold/60'}`} style={{ width: `${Math.max(2, (done ? Math.min(1, s.xp / 200_000_000) : prog.progress) * 100)}%` }} />
                  </div>
                  <div className="mt-1 flex justify-between gap-2 text-[10.5px] text-text-muted">
                    <span className="truncate">{done ? (gilded ? '200m XP, the cap' : `${fmtCompact(s.xp)} XP`) : `${fmtCompact(prog.xpToNext)} to 99`}</span>
                    {week > 0 && <span className="shrink-0 font-bold text-accent-green-light">+{fmtCompact(week)}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {selected && <SkillPanel skill={selected} trends={trends} levels={levels[selected.key] ?? []} />}
      </div>

      {activities.length > 0 && (
        <section>
          <SectionHead title="Clues and minigames" aside="from the hiscores" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {activities
              .slice()
              .sort((a, b) => b.score - a.score)
              .map((a) => (
                <div key={a.key} className="flex items-center gap-2.5 rounded-xl border border-card-border bg-card-bg px-3 py-2.5">
                  <Sprite src={activityIconUrl(a.key)} size={26} />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] text-text-muted">{a.label}</div>
                    <div className="text-lg font-black leading-tight tabular-nums">{a.score.toLocaleString()}</div>
                  </div>
                </div>
              ))}
          </div>
        </section>
      )}
    </div>
  );
}

function remainingTo99(xp: number): number {
  return xp >= XP_99 ? Number.POSITIVE_INFINITY : XP_99 - xp;
}

function Stat({ label, value, gold }: { label: string; value: string; gold?: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">{label}</div>
      <div className={`text-lg font-black tabular-nums ${gold ? 'text-gold' : 'text-foreground'}`}>{value}</div>
    </div>
  );
}

function SkillPanel({ skill, trends, levels }: { skill: AccountProfile['skills'][number]; trends: Trends; levels: LevelUp[] }) {
  const label = SKILL_LABELS[skill.key] ?? skill.key;
  const done = skill.xp >= XP_99;
  const trend = trends.skills[skill.key];
  // Past 99 the next goal is the next XP mark; before it, 99 itself.
  const goal = done ? XP_GOALS.find((g) => skill.xp < g) ?? null : XP_99;
  const from = done ? [XP_99, ...XP_GOALS].filter((g) => g <= skill.xp).pop() ?? XP_99 : 0;
  const pct = goal ? Math.min(1, (skill.xp - from) / (goal - from)) : 1;
  const weeks = trend?.weeks ?? [];
  const peak = Math.max(...weeks, 1);
  const lastUps = levels.slice(-4).reverse();

  return (
    <aside className="lg:sticky lg:top-4">
      <div className="relative overflow-hidden rounded-2xl border border-gold/30 bg-gradient-to-b from-[#241a0f] to-card-bg p-5">
        <div className="pointer-events-none absolute -top-10 -right-10 h-36 w-36 rounded-full bg-gold/15 blur-3xl" aria-hidden />
        <div className="flex items-center gap-4">
          <span className={`flex h-16 w-16 items-center justify-center rounded-2xl border ${done ? 'arc-glow border-gold/60 bg-gold/15' : 'border-card-border bg-black/30'}`}>
            <Sprite src={skillIconUrl(skill.key, 2)} size={40} />
          </span>
          <div>
            <div className="text-sm text-text-muted">{label}</div>
            <div className="text-5xl font-black leading-none text-gold tabular-nums">{skill.level}</div>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex justify-between text-xs">
            <span className="text-text-muted">{goal ? `Next: ${goal === XP_99 ? 'level 99' : `${fmtCompact(goal)} XP`}` : 'Capped at 200m'}</span>
            <span className="font-bold tabular-nums text-foreground">{goal ? `${fmtCompact(goal - skill.xp)} to go` : 'Done'}</span>
          </div>
          <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-black/50 ring-1 ring-white/5">
            <div className="arc-fill h-full rounded-full bg-gradient-to-r from-gold-dark via-gold to-gold-light" style={{ width: `${Math.max(2, pct * 100)}%` }} key={skill.key} />
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-3">
          <PanelStat label="XP" value={skill.xp.toLocaleString()} />
          <PanelStat label="Hours in it" value={skill.ehp > 0 ? `${Math.round(skill.ehp).toLocaleString()}h` : 'None'} />
          <PanelStat label="This week" value={trend && trend.week > 0 ? `+${fmtCompact(trend.week)}` : 'Quiet'} tone={trend && trend.week > 0 ? 'up' : undefined} />
          <PanelStat label="World rank" value={skill.rank > 0 ? `#${skill.rank.toLocaleString()}` : 'Unranked'} />
        </dl>

        {weeks.some((w) => w > 0) && (
          <div className="mt-5">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Last 8 weeks</div>
            <div className="flex h-16 items-end gap-1.5">
              {weeks.map((w, i) => (
                <span key={i} className="flex h-full flex-1 items-end" title={`${fmtCompact(w)} XP`}>
                  <span className={`arc-grow block w-full rounded-t ${i === weeks.length - 1 ? 'bg-gold' : 'bg-gold/45'}`} style={{ height: `${Math.max(4, (w / peak) * 100)}%`, animationDelay: `${i * 40}ms` }} />
                </span>
              ))}
            </div>
          </div>
        )}

        {lastUps.length > 0 && (
          <div className="mt-5 space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Recent levels</div>
            {lastUps.map((l) => (
              <div key={`${l.day}-${l.level}`} className="flex justify-between text-sm">
                <span className="font-bold">Level {l.level}</span>
                <span className="text-xs text-text-muted">{new Date(`${l.day}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

export function PanelStat({ label, value, tone }: { label: string; value: string; tone?: 'up' }) {
  return (
    <div className="rounded-lg bg-black/25 px-3 py-2">
      <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">{label}</dt>
      <dd className={`text-base font-black tabular-nums ${tone === 'up' ? 'text-accent-green-light' : 'text-foreground'}`}>{value}</dd>
    </div>
  );
}
