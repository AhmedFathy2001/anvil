import type { ReactNode } from 'react';

import { MotionImage } from '@/components/ProfileMedia';
import type { ShownProfileMedia } from '@/lib/profileMediaRules';
import { METAL_LOOK, PILLARS, type Metal, type PillarRead } from '@/lib/accountTiers';
import { fmtCompact } from './fmtCompact';
import { CountUp, Flame, MetalShield, TierBar, type NumberFormat } from './parts';

// The top of a character's profile: who they are, what metal the account is, and the five sides
// that make it that metal — each with how far it is to the next rung. Everything a visitor opens
// the page to judge sits here; the tabs below are for digging.

const CA_NAMES = ['None', 'Easy', 'Medium', 'Hard', 'Elite', 'Master', 'Grandmaster'];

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
      return `${CA_NAMES[p.nextAt] ?? 'Next tier'} for ${metal}`;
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
  const look = METAL_LOOK[p.metal];
  const sup = p.supporter;
  const supGrad = sup ? `linear-gradient(90deg, ${(sup.moving ? [...sup.colors, sup.colors[0]] : sup.colors).join(', ')})` : '';
  return (
    <section
      className="relative mt-3 mb-6 overflow-hidden rounded-2xl border bg-[#0f0c0a]"
      style={{ borderColor: `${look.color}55`, boxShadow: `0 0 0 1px #00000080, 0 24px 60px -30px ${look.color}66` }}
    >
      {/* A band across the top: their banner shown clearly, or without one a warm forge glow tinted
          by the account's metal. The name row overlaps its lower edge, where it melts into the card. */}
      <div className="absolute inset-x-0 top-0 h-36 sm:h-40" aria-hidden>
        {p.banner ? (
          <MotionImage media={p.banner} eager className="h-full w-full object-cover" style={{ objectPosition: `50% ${p.banner.position}%` }} />
        ) : (
          <div
            className="h-full w-full"
            style={{
              background: `radial-gradient(60% 140% at 85% 0%, ${look.color}66, transparent 65%), radial-gradient(50% 120% at 10% 0%, #ff8a3d40, transparent 60%), linear-gradient(120deg, #3b1d0c, #6e3412 45%, #241510)`,
            }}
          />
        )}
        <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #0f0c0a00 35%, #0f0c0acc 78%, #0f0c0a 100%)' }} />
      </div>
      {/* The account's metal, glowing up from the bottom of the card. */}
      <div
        className="absolute inset-0"
        aria-hidden
        style={{ background: `radial-gradient(70% 60% at 50% 115%, ${look.color}2e, transparent 70%), radial-gradient(40% 50% at 100% 60%, ${look.color}1a, transparent 70%)` }}
      />

      {/* A Supporter's colours run along the top edge of their card. */}
      {sup && (
        <div
          className={`absolute inset-x-0 top-0 h-[3px] ${sup.moving ? 'arc-band' : ''}`}
          style={{ background: supGrad, backgroundSize: sup.moving ? '200% 100%' : undefined }}
          aria-hidden
        />
      )}

      <div className="relative px-5 pt-20 pb-5 sm:px-7 sm:pt-24">
        <div className="flex flex-wrap items-center gap-5 sm:gap-7">
          {/* Avatar with the combat level pinned to it, where a player looks for it in game. */}
          <div className="relative shrink-0">
            {/* A Supporter's avatar sits in a frame of their colours; everyone else's in their metal. */}
            <div
              className={`rounded-[18px] p-[3px] shadow-[0_10px_30px_-10px_#000] ${sup?.moving ? 'arc-band' : ''}`}
              style={{ background: sup ? supGrad : `${look.color}aa`, backgroundSize: sup?.moving ? '200% 100%' : undefined }}
            >
              <div className="flex h-[92px] w-[92px] items-center justify-center overflow-hidden rounded-[15px] bg-brown-dark">
                {p.avatar ?? <span className="text-4xl font-black text-gold/70">{'?'}</span>}
              </div>
            </div>
            {p.combatLevel != null && (
              <span
                className="absolute -right-3 -bottom-3 flex h-10 min-w-10 flex-col items-center justify-center rounded-xl border-2 border-[#0f0c0a] bg-gold px-1.5 leading-none text-brown-dark shadow-lg"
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
          <div className="flex items-center gap-4 rounded-2xl border bg-black/35 px-4 py-3 backdrop-blur-sm" style={{ borderColor: `${look.color}44` }}>
            <MetalShield metal={p.metal} size={74} shine />
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-text-muted">Account tier</div>
              <div className="text-2xl font-black uppercase leading-tight tracking-wide" style={{ color: look.light }}>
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
        <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {p.pillars.map((pl, i) => {
            const v = pillarValue(pl, p.logTotal, p.caPoints);
            const m = METAL_LOOK[pl.metal];
            return (
              <div
                key={pl.key}
                className="arc-rise relative overflow-hidden rounded-xl border p-3 backdrop-blur-sm"
                style={{
                  borderColor: `${m.color}66`,
                  background: `linear-gradient(160deg, ${m.color}2b 0%, ${m.dark}55 55%, #0b0907cc 100%)`,
                  animationDelay: `${80 * i}ms`,
                }}
                title={`${PILLARS[pl.key].label}: ${m.label}, measured by ${PILLARS[pl.key].unit}`}
              >
                <div className="pointer-events-none absolute -top-8 -right-8 h-24 w-24 rounded-full blur-2xl" style={{ background: `${m.color}55` }} aria-hidden />
                <div className="flex items-center gap-2.5">
                  <MetalShield metal={pl.metal} size={30} />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">{PILLARS[pl.key].label}</div>
                    <div className="text-[11px] font-bold" style={{ color: m.light }}>
                      {m.label}
                    </div>
                  </div>
                </div>
                <div className="mt-2 text-2xl font-black leading-none" style={{ color: m.light }}>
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
