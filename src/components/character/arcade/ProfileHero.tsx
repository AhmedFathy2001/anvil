import type { ReactNode } from 'react';

import OrInitial from '@/components/OrInitial';
import { MotionImage } from '@/components/ProfileMedia';
import type { ShownProfileMedia } from '@/lib/profileMediaRules';
import { METAL_LOOK, PILLARS, type Metal, type PillarRead } from '@/lib/accountTiers';
import { CA_TIERS, fmtCompact } from './fmtCompact';
import { CountUp, Flame, MetalShield, TierBar, type NumberFormat } from './parts';

// The top of a character's profile: who they are, what metal the account is, and the five sides
// that make it that metal — each with how far it is to the next rung. Everything a visitor opens
// the page to judge sits here; the tabs below are for digging.

function pillarValue(p: PillarRead, logTotal: number, caPoints: number | null): { big: number; format: NumberFormat; sub: string | null } {
  switch (p.key) {
    case 'skilling':
      return { big: p.value, format: 'int', sub: 'total level' };
    case 'bossing':
      return { big: p.value, format: 'hours', sub: 'bossed' };
    case 'collection':
      return { big: p.value, format: 'int', sub: logTotal > 0 ? `of ${logTotal.toLocaleString()} slots` : 'log slots' };
    case 'feats':
      return { big: p.value, format: 'ca', sub: caPoints ? `${caPoints.toLocaleString()} CA points` : 'combat achievements' };
    case 'wealth':
      return { big: p.value, format: 'compact', sub: 'log value' };
  }
}

function toNext(p: PillarRead): string {
  if (!p.next || p.nextAt == null || !Number.isFinite(p.nextAt)) return 'Top of the ladder';
  const gap = p.nextAt - p.value;
  const metal = METAL_LOOK[p.next].label;
  switch (p.key) {
    case 'skilling':
      return `${Math.ceil(gap).toLocaleString()} levels to ${metal}`;
    case 'bossing':
      return `${Math.ceil(gap).toLocaleString()}h to ${metal}`;
    case 'collection':
      return `${Math.ceil(gap).toLocaleString()} slots to ${metal}`;
    case 'feats':
      return `${CA_TIERS[p.nextAt] ?? 'Next tier'} for ${metal}`;
    case 'wealth':
      return `${fmtCompact(gap)} to ${metal}`;
  }
}

export interface HeroSupporter {
  /** Supporter, Champion, Patron. */
  tier: string;
  /** "1 year, 2 months" of unbroken support, when known. */
  since: string | null;
  /** Their name colours (the tier's, or the ones they picked), at least two stops. */
  colors: string[];
  /** Patron colours keep moving. */
  moving: boolean;
}

export interface ProfileHeroProps {
  banner: ShownProfileMedia['banner'];
  supporter: HeroSupporter | null;
  avatar: ReactNode;
  /** The first letter of their name, for a character with no picture. */
  initial: string;
  combatLevel: number | null;
  name: ReactNode;
  /** Verified, account type, clan rank and the like. */
  tags: ReactNode;
  pastNames: string[];
  /** The clan line: clan, in-game clan, clan profile link. */
  clanLine: ReactNode;
  /** Wrapped, Compare, Settings, Gift. */
  actions: ReactNode;
  /** The owner's other characters, when they are looking at one of their own. */
  switcher: ReactNode;
  metal: Metal;
  nextMetal: { metal: Metal; sides: number } | null;
  pillars: PillarRead[];
  logTotal: number;
  caPoints: number | null;
  streak: { weeks: number; best: number } | null;
  statsLine: ReactNode;
}

export default function ProfileHero(p: ProfileHeroProps) {
  const initial = <span aria-hidden className="text-[42px] font-black leading-none text-gold sm:text-[56px]">{p.initial}</span>;
  const look = METAL_LOOK[p.metal];
  const sup = p.supporter;
  const supGrad = sup ? `linear-gradient(90deg, ${(sup.moving ? [...sup.colors, sup.colors[0]] : sup.colors).join(', ')})` : '';
  return (
    <section
      className="relative mt-3 mb-6 overflow-hidden rounded-2xl border"
      style={{
        borderColor: '#e8b33a40',
        background: '#1a130f',
        boxShadow: `0 0 0 1px #00000080, 0 28px 70px -34px #ff8a3d80, 0 24px 60px -40px ${look.color}`,
      }}
    >
      {/* The card is always forge-warm, whatever the account's metal: the metal shows on the shields,
          labels, bars and edges, so a Rune account glows as much as a Dragon one. Their banner sits
          behind the top of the card, dimmed so it adds texture without fighting the name. */}
      <div className="absolute inset-0" aria-hidden>
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(55% 70% at 0% 0%, #ff8a3d38, transparent 70%), radial-gradient(50% 60% at 100% 0%, #e8b33a2e, transparent 70%), radial-gradient(60% 50% at 85% 100%, ${look.color}24, transparent 70%), linear-gradient(180deg, #2b1a0e 0%, #1d140e 45%, #1a130f 100%)`,
          }}
        />
        {p.banner && (
          <div
            className="absolute inset-x-0 top-0 h-[300px] sm:h-[280px]"
            style={{ WebkitMaskImage: 'linear-gradient(180deg, #000 40%, transparent 100%)', maskImage: 'linear-gradient(180deg, #000 40%, transparent 100%)' }}
          >
            <MotionImage media={p.banner} eager className="h-full w-full object-cover opacity-80" style={{ objectPosition: `50% ${p.banner.position}%` }} />
            {/* Shade behind the name so it always reads, warm so the picture sits in the forge light. */}
            <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, #1a130fee 0%, #1a130fb3 40%, #2b1a0e55 75%, #1a130f88 100%)' }} />
          </div>
        )}
      </div>

      {/* A Supporter's colours run along the top edge of their card; everyone else gets a gold one. */}
      <div
        className={`absolute inset-x-0 top-0 h-[3px] ${sup?.moving ? 'arc-band' : ''}`}
        style={sup ? { background: supGrad, backgroundSize: sup.moving ? '200% 100%' : undefined } : { background: 'linear-gradient(90deg, transparent, #e8b33a 30%, #ff8a3d 70%, transparent)' }}
        aria-hidden
      />

      <div className="relative px-4 pt-5 pb-4 sm:px-7 sm:pt-8 sm:pb-5">
        <div className="flex flex-wrap items-start gap-4 sm:items-center sm:gap-7">
          {/* Avatar with the combat level pinned to it, where a player looks for it in game. */}
          <div className="relative shrink-0">
            {/* A Supporter's avatar sits in a frame of their colours; everyone else's in their metal. */}
            <div
              className={`rounded-[20px] p-[3px] shadow-[0_14px_34px_-10px_#000] ${sup?.moving ? 'arc-band' : ''}`}
              style={{ background: sup ? supGrad : `linear-gradient(160deg, ${look.light}, ${look.color} 45%, ${look.dark})`, backgroundSize: sup?.moving ? '200% 100%' : undefined }}
            >
              <div className="flex h-[76px] w-[76px] items-center justify-center overflow-hidden rounded-[15px] bg-brown-dark sm:h-[100px] sm:w-[100px] sm:rounded-[17px]">
                {p.avatar ? <OrInitial fallback={initial}>{p.avatar}</OrInitial> : initial}
              </div>
            </div>
            {p.combatLevel != null && (
              <span
                className="absolute -right-3 -bottom-3 flex h-10 min-w-10 flex-col items-center justify-center rounded-xl border-2 border-[#1a130f] bg-gold px-1.5 leading-none text-brown-dark shadow-lg"
                title={`Combat level ${p.combatLevel}`}
              >
                <span className="text-[15px] font-black tabular-nums">{p.combatLevel}</span>
                <span className="text-[7px] font-bold tracking-[0.12em]">CMB</span>
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {p.name}
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-black uppercase tracking-[0.12em] shadow-[0_0_16px_-4px_currentColor]"
                style={{ background: look.color, color: look.dark }}
              >
                {look.label} account
              </span>
              {p.tags}
            </div>
            {sup && (
              <div className="mt-1.5 inline-flex items-center rounded-full p-px" style={{ background: supGrad }}>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0f0c0a]/90 px-2.5 py-0.5 text-[11px] font-bold">
                  <span className="uppercase tracking-[0.14em]" style={{ color: sup.colors[0] }}>
                    {sup.tier}
                  </span>
                  {sup.since && <span className="font-medium text-text-muted">for {sup.since}</span>}
                </span>
              </div>
            )}
            {p.pastNames.length > 0 && (
              <p className="mt-1 text-[13px] text-text-muted">
                Formerly{' '}
                {p.pastNames.slice(0, 4).map((n, i) => (
                  <span key={n}>
                    {i > 0 && ', '}
                    <span className="font-semibold text-foreground/85">{n}</span>
                  </span>
                ))}
                {p.pastNames.length > 4 && <span> and {p.pastNames.length - 4} more</span>}
              </p>
            )}
            {p.clanLine}
            <div className="mt-3 flex flex-wrap items-center gap-2">{p.actions}</div>
          </div>

          {/* The account's rank, the one badge the whole page builds to. */}
          <div
            className="flex w-full items-center gap-3 rounded-2xl border px-3 py-2 backdrop-blur-sm sm:w-auto sm:gap-4 sm:px-4 sm:py-3"
            style={{ borderColor: `${look.color}80`, background: `radial-gradient(90% 120% at 15% 50%, ${look.color}38, transparent 70%), #1a130fd9`, boxShadow: `0 12px 34px -14px ${look.color}` }}
          >
            <span className="sm:hidden">
              <MetalShield metal={p.metal} size={46} shine />
            </span>
            <span className="hidden sm:block">
              <MetalShield metal={p.metal} size={74} shine />
            </span>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-text-muted">Account tier</div>
              <div className="text-xl font-black uppercase leading-tight tracking-wide sm:text-2xl" style={{ color: look.light }}>
                {look.label}
              </div>
              {p.nextMetal ? (
                <div className="text-xs text-text-muted">
                  {p.nextMetal.sides === 1 ? 'One more side' : `${p.nextMetal.sides} more sides`} at{' '}
                  <span className="font-semibold" style={{ color: METAL_LOOK[p.nextMetal.metal].light }}>
                    {METAL_LOOK[p.nextMetal.metal].label}
                  </span>{' '}
                  to rank up
                </div>
              ) : (
                <div className="text-xs text-gold">The top of the ladder</div>
              )}
              {p.streak && p.streak.weeks > 0 && (
                <div className="mt-1 flex items-center gap-1 text-xs font-bold text-[#ff8a3d]" title={`Best streak ${p.streak.best} weeks`}>
                  <Flame size={15} /> {p.streak.weeks}-week streak
                </div>
              )}
            </div>
          </div>
        </div>

        {p.switcher}

        {/* The five sides. */}
        {/* On a phone the five sides scroll sideways in one row instead of stacking into a tower. */}
        <div className="-mx-4 mt-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:mt-6 sm:grid sm:grid-cols-3 sm:gap-2.5 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-5">
          {p.pillars.map((pl, i) => {
            const v = pillarValue(pl, p.logTotal, p.caPoints);
            const m = METAL_LOOK[pl.metal];
            return (
              <div
                key={pl.key}
                className="arc-rise relative w-[150px] shrink-0 snap-start overflow-hidden rounded-xl border p-3 backdrop-blur-sm sm:w-auto"
                style={{
                  borderColor: `${m.color}55`,
                  background: 'linear-gradient(180deg, #2d1f15 0%, #21170f 60%, #1c140e 100%)',
                  boxShadow: `inset 0 2px 0 ${m.color}, 0 10px 26px -18px ${m.color}`,
                  animationDelay: `${80 * i}ms`,
                }}
                title={`${PILLARS[pl.key].label}: ${m.label}, measured by ${PILLARS[pl.key].unit}`}
              >
                <div className="pointer-events-none absolute -top-10 -left-6 h-24 w-28 rounded-full blur-2xl" style={{ background: `${m.color}40` }} aria-hidden />
                <div className="flex items-center gap-2.5">
                  <MetalShield metal={pl.metal} size={36} />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">{PILLARS[pl.key].label}</div>
                    <div className="text-[11px] font-bold" style={{ color: m.light }}>
                      {m.label}
                    </div>
                  </div>
                </div>
                <div className="mt-2 text-2xl font-black leading-none tracking-tight text-foreground sm:text-[28px]">
                  <CountUp value={v.big} format={v.format} />
                </div>
                {v.sub && <div className="mt-0.5 text-[11px] text-text-muted">{v.sub}</div>}
                {/* Combat achievement tiers are steps, with nothing measured between them: no bar. */}
                {pl.key === 'feats' ? (
                  <div className="mt-2.5 flex gap-1" aria-hidden>
                    {[1, 2, 3, 4, 5, 6].map((t) => (
                      <i key={t} className="block h-1.5 flex-1 rounded-full" style={{ background: t <= pl.value ? m.color : '#00000066' }} />
                    ))}
                  </div>
                ) : (
                  <TierBar progress={pl.progress} metal={pl.next ?? pl.metal} className="mt-2.5" delay={120 * i} />
                )}
                <div className="mt-1 text-[11px] text-text-muted">{toNext(pl)}</div>
              </div>
            );
          })}
        </div>
        <div className="mt-3 text-[11px] text-text-dim">{p.statsLine}</div>
      </div>
    </section>
  );
}
