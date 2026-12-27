import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import OrInitial from '@/components/OrInitial';
import { MotionImage, ProfileAvatar } from '@/components/ProfileMedia';
import { CA_TIERS, fmtCompact } from '@/components/character/arcade/fmtCompact';
import { Flame, MetalShield } from '@/components/character/arcade/parts';
import { accountTypeLabel } from '@/lib/accountType';
import { METAL_LOOK, PILLARS, metalRank, type PillarKey } from '@/lib/accountTiers';
import { clanBasePath } from '@/lib/clanScopedPaths'; // a character's clan is its in-game clan, never a space
import type { Badge, MatchResult, Side } from '@/lib/compareMatch';
import type { MemberCard } from '@/lib/memberCardTypes';
import type { PlayerCard } from '@/lib/playerCardShape';
import type { ReactNode } from 'react';

import { ChangeSide, SwapSides } from './CompareSwitch';
import { SIDE } from './CompareParts';
import { Crown } from './Crown';
import { BadgeRow } from './MatchParts';

// The top of /compare: the two profiles' own headers facing each other in one card, the score between
// them, and the five sides of an account (lib/accountTiers) set against each other underneath.

interface Corner {
  card: PlayerCard;
  top: MemberCard;
}

const VALUE: Record<PillarKey, (n: number) => string> = {
  skilling: (n) => n.toLocaleString('en-US'),
  bossing: (n) => `${Math.round(n).toLocaleString('en-US')}h`,
  collection: (n) => n.toLocaleString('en-US'),
  feats: (n) => CA_TIERS[n] ?? 'None',
  wealth: fmtCompact,
};
const UNIT: Record<PillarKey, string> = { skilling: 'total level', bossing: 'bossed', collection: 'log slots', feats: 'combat achievements', wealth: 'log value' };

export default function Corners({ match, a, b, badges, tape }: { match: MatchResult; a: Corner; b: Corner; badges: Badge[]; tape: ReactNode }) {
  const verdict =
    match.winner === 'a' ? `${a.card.rsn} takes it` : match.winner === 'b' ? `${b.card.rsn} takes it` : match.winner === 'tie' ? 'All square' : 'Nothing to settle yet';
  const lit = (s: Side) => (match.winner === s ? SIDE[s].text : 'text-text-muted');
  return (
    <section className="relative mt-3 rounded-2xl border border-gold/25 bg-[#1a130f]">
      <h1 className="sr-only">
        {a.card.rsn} against {b.card.rsn}
      </h1>
      {/* The backdrop clips to the card; the card itself does not, so the name picker can open past it. */}
      <div className="absolute inset-0 overflow-hidden rounded-2xl" aria-hidden>
        <div className="absolute inset-0" style={{ background: 'radial-gradient(50% 70% at 0% 0%, #ff8a3d30, transparent 70%), radial-gradient(50% 70% at 100% 0%, #8fb4d42e, transparent 70%), linear-gradient(180deg, #2b1a0e 0%, #1d140e 45%, #1a130f 100%)' }} />
        <Banner media={a.top.banner} side="a" />
        <Banner media={b.top.banner} side="b" />
        <div className="absolute inset-x-0 top-0 h-[3px]" style={{ background: 'linear-gradient(90deg, #e8b33a, #e8b33a55 45%, #8fb4d455 55%, #8fb4d4)' }} />
      </div>

      <div className="relative px-3 pt-6 pb-4 sm:px-6 sm:pt-8 sm:pb-5">
        <div className="grid grid-cols-2 items-start gap-x-4 gap-y-5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-x-6">
          <div className="min-w-0 sm:order-1">
            <Fighter corner={a} side="a" badges={badges} other={b.card.rsn} />
          </div>
          <div className="min-w-0 sm:order-3">
            <Fighter corner={b} side="b" badges={badges} other={a.card.rsn} />
          </div>
          <div className="col-span-2 flex flex-col items-center text-center sm:order-2 sm:col-span-1 sm:pt-3">
            <div className="fh-slam flex items-center gap-3 text-5xl font-black tabular-nums sm:text-6xl">
              <span className={lit('a')}>{match.a}</span>
              <SwapSides
                basePath="/compare"
                a={a.card.rsn}
                b={b.card.rsn}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-card-border bg-[#1a130f] text-[11px] font-bold uppercase tracking-widest text-text-muted"
              />
              <span className={lit('b')}>{match.b}</span>
            </div>
            <div className={`mt-2 max-w-[11rem] text-sm font-bold ${match.winner === 'a' || match.winner === 'b' ? SIDE[match.winner].text : 'text-text-muted'}`}>
              {(match.winner === 'a' || match.winner === 'b') && <Crown />}
              {verdict}
            </div>
            <div className="mt-0.5 text-xs text-text-dim">{match.rounds.length} rounds</div>
          </div>
        </div>

        {/* The five sides, one card each; on a phone they scroll sideways as they do on a profile. */}
        <ul className="-mx-3 mt-6 flex snap-x gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-5">
          {a.top.sides.map((sa, i) => {
            const sb = b.top.sides.find((x) => x.key === sa.key)!;
            const win: Side | null = sa.value > sb.value ? 'a' : sb.value > sa.value ? 'b' : null;
            // A combat achievement tier is a step, not an amount: split by steps, the others by share.
            const sum = sa.value + sb.value;
            const pa = sum > 0 ? (sa.value / sum) * 100 : 50;
            return (
              <li
                key={sa.key}
                className="arc-rise w-[172px] shrink-0 snap-start rounded-xl border border-card-border p-3 sm:w-auto"
                style={{ background: 'linear-gradient(180deg, #2d1f15 0%, #21170f 60%, #1c140e 100%)', boxShadow: `inset 0 2px 0 ${win === 'a' ? '#e8b33a' : win === 'b' ? '#8fb4d4' : '#5c4c3c'}`, animationDelay: `${80 * i}ms` }}
              >
                <div className="flex items-center justify-between gap-1">
                  <MetalShield metal={sa.metal} size={34} title={METAL_LOOK[sa.metal].label} className={metalRank(sa.metal) < metalRank(sb.metal) ? 'opacity-60' : ''} />
                  <div className="min-w-0 text-center">
                    <div className="text-xs font-bold">{PILLARS[sa.key].label}</div>
                    <div className="text-[10px] leading-tight text-text-muted">{UNIT[sa.key]}</div>
                  </div>
                  <MetalShield metal={sb.metal} size={34} title={METAL_LOOK[sb.metal].label} className={metalRank(sb.metal) < metalRank(sa.metal) ? 'opacity-60' : ''} />
                </div>
                <div className={`mt-2.5 flex items-baseline justify-between gap-2 font-black tabular-nums ${sa.key === 'feats' ? 'text-xs' : 'text-lg'}`}>
                  <span className={win === 'a' ? SIDE.a.text : 'text-text-muted'}>{VALUE[sa.key](sa.value)}</span>
                  <span className={win === 'b' ? SIDE.b.text : 'text-text-muted'}>{VALUE[sb.key](sb.value)}</span>
                </div>
                <div className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                  <div className={`arena-pull-a h-full ${SIDE.a.bg} ${win === 'a' ? '' : 'opacity-40'}`} style={{ width: `${pa}%` }} />
                  <div className={`arena-pull-b h-full ${SIDE.b.bg} ${win === 'b' ? '' : 'opacity-40'}`} style={{ width: `${100 - pa}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3">{tape}</div>
      </div>
    </section>
  );
}

/** Their own banner behind their half, fading out before the score. */
function Banner({ media, side }: { media: MemberCard['banner']; side: Side }) {
  if (!media) return null;
  const mask = `linear-gradient(${side === 'a' ? '90deg' : '270deg'}, #000 30%, transparent 96%), linear-gradient(180deg, #000 40%, transparent 100%)`;
  return (
    <div className={`absolute top-0 h-[260px] w-1/2 ${side === 'a' ? 'left-0' : 'right-0'}`} style={{ maskImage: mask, WebkitMaskImage: mask, maskComposite: 'intersect', WebkitMaskComposite: 'source-in' }}>
      <MotionImage media={media} eager className="h-full w-full object-cover opacity-40" style={{ objectPosition: `50% ${media.position}%` }} />
    </div>
  );
}

function Fighter({ corner: { card, top }, side, badges, other }: { corner: Corner; side: Side; badges: Badge[]; other: string }) {
  const look = METAL_LOOK[top.metal];
  const b = side === 'b';
  const type = accountTypeLabel(card.accountType);
  const initial = <span aria-hidden className={`text-[36px] font-black leading-none sm:text-[48px] ${SIDE[side].text}`}>{(card.rsn.trim()[0] ?? '?').toUpperCase()}</span>;
  return (
    <div className={`flex flex-col gap-3 ${b ? 'items-end text-right' : 'items-start'} lg:items-start lg:gap-5 ${b ? 'lg:flex-row-reverse' : 'lg:flex-row'}`}>
      <div className="relative shrink-0">
        <div className="rounded-[18px] p-[3px]" style={{ background: `linear-gradient(160deg, ${look.light}, ${look.color} 45%, ${look.dark})` }}>
          <div className="flex h-[72px] w-[72px] items-center justify-center overflow-hidden rounded-[15px] bg-brown-dark sm:h-[92px] sm:w-[92px]">
            {top.avatar ? (
              <OrInitial fallback={initial}>
                <ProfileAvatar avatar={top.avatar} size={92} eager className="rounded-none" />
              </OrInitial>
            ) : (
              initial
            )}
          </div>
        </div>
        {top.combatLevel != null && (
          <span className={`absolute -bottom-2 rounded-lg border-2 border-[#1a130f] bg-gold px-1.5 py-0.5 text-sm font-black leading-none tabular-nums text-brown-dark ${b ? '-left-2' : '-right-2'}`} title={`Combat level ${top.combatLevel}`}>
            {top.combatLevel}
          </span>
        )}
      </div>
      <div className={`flex min-w-0 max-w-full flex-col ${b ? 'items-end' : 'items-start'}`}>
        <ClanLink href={`/p/${encodeURIComponent(card.rsn)}`} className={`display block max-w-full truncate text-[clamp(1.15rem,3.2vw,1.9rem)] font-semibold leading-tight hover:underline ${SIDE[side].text}`}>
          {card.rsn}
        </ClanLink>
        <div className={`mt-1 flex items-center gap-2 ${b ? 'flex-row-reverse' : ''}`}>
          <MetalShield metal={top.metal} size={30} shine />
          <span className="text-sm font-black" style={{ color: look.light }}>
            {look.label} account
          </span>
        </div>
        <div className={`mt-1.5 flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-text-muted ${b ? 'justify-end' : ''}`}>
          {card.clan ? (
            <ClanLink href={clanBasePath(card.clan)} className="flex min-w-0 items-center gap-1.5 hover:text-gold">
              <ClanCrest name={card.clan.name} logoUrl={card.clan.logoUrl ?? null} size={16} />
              <span className="truncate">{card.clan.name}</span>
            </ClanLink>
          ) : (
            <span>No clan</span>
          )}
          {type && <span>{type}</span>}
          {top.streak && (
            <span className="flex items-center gap-1 font-bold text-[#ff8a3d]">
              <Flame size={14} /> {top.streak} weeks
            </span>
          )}
        </div>
        <BadgeRow badges={badges} side={side} align={b ? 'right' : 'left'} />
        <ChangeSide basePath="/compare" side={side} current={card.rsn} other={other} noun="player" maxLength={12} align={b ? 'right' : 'left'} />
      </div>
    </div>
  );
}
