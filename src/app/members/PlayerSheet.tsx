/* eslint-disable @next/next/no-img-element -- boss renders through our own proxy */
'use client';

import { useEffect, useState, type ReactNode } from 'react';
import ClanLink from '@/components/ClanLink';
import { CA_TIERS, fmtCompact } from '@/components/character/arcade/fmtCompact';
import { Flame, MetalShield, TierBar } from '@/components/character/arcade/parts';
import DialogFrame from '@/components/DialogFrame';
import OrInitial from '@/components/OrInitial';
import { MotionImage } from '@/components/ProfileMedia';
import SupporterName from '@/components/SupporterName';
import { METAL_LOOK, PILLARS, type PillarKey } from '@/lib/accountTiers';
import { rosterTypeLabel } from '@/lib/accountType';
import { clanFetch } from '@/lib/clanFetch';
import type { HiscoresRosterView } from '@/lib/hiscoresMembers';
import { statOf, type RosterPlayer, type RosterStats } from '@/lib/memberRoster';
import type { MemberCard } from '@/lib/memberCardTypes';
import { shortAmount, xpShort, type MemberWeek, type WeekMetric } from '@/lib/memberWeek';
import { inkForSurface, supporterInk, type SupporterLook } from '@/lib/supporterStyle';
import AccountBadge from './AccountBadge';
import NotOnAnvilPanel from './NotOnAnvilPanel';
import { Picture } from './RankBadge';
import { MetricIcon } from './WeekRace';

const hours = (h: number) => (h >= 100 ? Math.round(h).toLocaleString('en-US') : h.toFixed(1));
const whole = (n: number) => Math.round(n).toLocaleString('en-US');

const SIDE_VALUE: Record<PillarKey, (v: number) => string> = {
  skilling: whole,
  bossing: (v) => `${whole(v)}h`,
  collection: whole,
  feats: (v) => CA_TIERS[Math.round(v)] ?? 'None',
  wealth: fmtCompact,
};

/** Their profile's tier and sides (api/members/[rsn]/card): 'none' when there is nothing to show. */
function useMemberCard(rsn: string, on: boolean): MemberCard | 'loading' | 'none' {
  const [card, setCard] = useState<MemberCard | 'loading' | 'none'>(on ? 'loading' : 'none');
  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    clanFetch(`/api/members/${encodeURIComponent(rsn)}/card`, { signal: stop.signal })
      .then(async (r) => {
        const got = r.ok ? ((await r.json()) as MemberCard) : null;
        // Nothing read yet is not a bronze account.
        setCard(got && got.sides.some((x) => x.value > 0) ? got : 'none');
      })
      .catch(() => {
        if (!stop.signal.aborted) setCard('none');
      });
    return () => stop.abort();
  }, [rsn, on]);
  return card;
}

const Heading = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <h3 className="mb-2.5 flex items-baseline justify-between gap-3">
    <span className="display text-[18px] font-semibold">{children}</span>
    {aside && <span className="text-[13px] text-text-muted">{aside}</span>}
  </h3>
);

/** One player beside the list: the top of their profile, their week, and how the viewer compares. */
export default function PlayerSheet({
  player: p,
  me,
  rankTitle,
  week,
  stats,
  held,
  among,
  hiscores,
  mayInvite,
  look,
  onClose,
}: {
  player: RosterPlayer;
  /** The viewer's own character to compare with; null for a stranger or somebody without one here. */
  me: RosterPlayer | null;
  rankTitle: string | null;
  week: MemberWeek;
  stats: RosterStats;
  /** The titles they hold. */
  held: WeekMetric[];
  /** Whom they beat to them: "in the clan". */
  among: string;
  hiscores?: HiscoresRosterView;
  /** The clan's own people: they may send an invite to a name not on Anvil. */
  mayInvite: boolean;
  look?: SupporterLook;
  onClose: () => void;
}) {
  const acts = (week.acts[p.id] ?? []).flatMap(([k, v]) => (week.metrics[k] ? [{ m: week.metrics[k], v }] : []));
  const art = acts.find((a) => a.m.art?.kind === 'figure')?.m.art;
  const when = week.over ? 'last week' : 'this week';
  const type = p.type && p.type !== 'normal' ? rosterTypeLabel(p.type) : null;
  const facts = [type, p.altWords ?? null, p.isGuest ? 'Guest' : (rankTitle ?? 'No clan rank yet')].filter(Boolean).map((f, i) => (i && f!.startsWith('No ') ? f!.toLowerCase() : f)).join(', ');
  const src = hiscores?.bySeat[p.id];
  const invite = src && src.source !== 'anvil' && !p.mine ? { seatId: p.id, accountId: p.accountId, rsn: p.rsn, source: src.source } : null;

  const card = useMemberCard(p.rsn, !invite);
  const loaded = typeof card === 'object' ? card : null;
  const against = me && !p.mine ? me : null;
  const mineDid = new Map(against ? (week.acts[against.id] ?? []) : []);
  const pair = (label: string, key: 'week' | 'streak' | 'ehp' | 'ehb' | 'xp', say: (n: number) => string) => ({
    label,
    theirs: statOf(p, key, stats) ?? 0,
    yours: (against && statOf(against, key, stats)) ?? 0,
    // Nothing this week is a zero; no all-time figure is a reading we do not have, and no comparison.
    needsBoth: key === 'ehp' || key === 'ehb' || key === 'xp',
    say,
  });
  const rows = !against
    ? []
    : [
        pair(`Hours ${when}`, 'week', (n) => n.toFixed(1)),
        // Their profile's own streak when it is here: the clan's column leaves guests out.
        { ...pair('Streak, weeks', 'streak', whole), ...(loaded?.streak != null ? { theirs: loaded.streak } : {}) },
        pair('Hours played', 'ehp', hours),
        pair('Hours bossed', 'ehb', hours),
        pair('Total XP', 'xp', xpShort),
        ...acts.filter((a) => mineDid.has(a.m.key)).slice(0, 5).map((a) => ({ label: `${a.m.label} ${when}`, theirs: a.v, yours: mineDid.get(a.m.key)!, needsBoth: true, say: (n: number) => shortAmount(a.m, n) })),
      ].filter((r) => (r.needsBoth ? r.theirs > 0 && r.yours > 0 : r.theirs > 0 || r.yours > 0));

  const metal = loaded ? METAL_LOOK[loaded.metal] : null;
  const ink = look ? inkForSurface(supporterInk(look.tier, look.style), 'dark') : null;
  const inkStops = ink ? (ink.grad && ink.grad.length > 1 ? ink.grad : [ink.color, ink.color]) : null;
  // As on their profile: a Supporter's colours frame the card, everyone else's metal does.
  const frame = inkStops ? `linear-gradient(90deg, ${inkStops.join(', ')})` : metal ? `linear-gradient(160deg, ${metal.light}, ${metal.color} 45%, ${metal.dark})` : 'linear-gradient(160deg, #ffe08a, #e8b33a 45%, #6e4c0c)';
  const best = new Set(held.map((m) => m.key));
  const topsHours = held.find((m) => m.kind === 'hours');
  const weekHours = statOf(p, 'week', stats) ?? 0;
  // What they are best at comes first.
  const did = [...acts].sort((a, b) => Number(best.has(b.m.key)) - Number(best.has(a.m.key))).slice(0, 9);
  const ahead = rows.filter((r) => r.yours > r.theirs).length;
  const behind = rows.filter((r) => r.theirs > r.yours).length;
  const face = (
    <Picture
      src={p.face}
      size={78}
      className="size-full"
      fallback={acts[0]?.m.icon ? <img src={acts[0].m.icon} alt="" className="size-[62%] object-contain" /> : <span aria-hidden className="text-[42px] font-black leading-none text-gold">{(p.rsn.trim()[0] ?? '?').toUpperCase()}</span>}
    />
  );

  return (
    <DialogFrame
      dirty={false}
      onClose={onClose}
      ariaLabel={p.rsn}
      overlayClassName="fixed inset-0 z-50 flex items-end justify-end bg-black/60 sm:items-stretch"
      panelClassName="flex w-full flex-col overflow-hidden border-[#e8b33a40] bg-[#1a130f] max-sm:max-h-[90dvh] max-sm:rounded-t-2xl max-sm:border-t sm:max-w-[460px] sm:border-l"
    >
      {(close) => (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {/* The top of their profile, at this size (components/character/arcade/ProfileHero). */}
            <header className="relative isolate overflow-hidden px-5 pb-5 pt-6">
              <div
                aria-hidden
                className="absolute inset-0 -z-20"
                style={{ background: `radial-gradient(80% 60% at 0% 0%, #ff8a3d38, transparent 70%), radial-gradient(70% 60% at 100% 0%, #e8b33a2e, transparent 70%), radial-gradient(80% 50% at 85% 100%, ${metal?.color ?? '#e8b33a'}24, transparent 70%), linear-gradient(180deg, #2b1a0e 0%, #1d140e 55%, #1a130f 100%)` }}
              />
              {loaded?.banner ? (
                <div aria-hidden className="arc-fade absolute inset-x-0 top-0 -z-10 h-[170px]" style={{ maskImage: 'linear-gradient(180deg, #000 40%, transparent)', WebkitMaskImage: 'linear-gradient(180deg, #000 40%, transparent)' }}>
                  <MotionImage media={loaded.banner} eager className="h-full w-full object-cover opacity-70" style={{ objectPosition: `50% ${loaded.banner.position}%` }} />
                  <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, #1a130fee, #1a130f99 55%, #1a130f55)' }} />
                </div>
              ) : (
                // Fades out towards the name and the card below, so words never sit on it.
                art && (
                  <div aria-hidden className="absolute right-0 top-0 -z-10 h-[132px] w-[42%]" style={{ maskImage: 'linear-gradient(90deg, transparent, #000 60%)', WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 60%)' }}>
                    <img src={art.url} alt="" className="size-full object-cover object-top opacity-60" style={{ maskImage: 'linear-gradient(180deg, #000 45%, transparent)', WebkitMaskImage: 'linear-gradient(180deg, #000 45%, transparent)' }} />
                  </div>
                )
              )}
              <div aria-hidden className="absolute inset-x-0 top-0 h-[3px]" style={{ background: inkStops ? frame : 'linear-gradient(90deg, transparent, #e8b33a 30%, #ff8a3d 70%, transparent)' }} />
              <button type="button" aria-label="Close" onClick={close} className="absolute right-3 top-3 grid size-11 place-items-center rounded-lg bg-[#1a130f99] text-text-muted hover:text-foreground">
                <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden className="size-3.5">
                  <path d="m2 2 8 8M10 2l-8 8" />
                </svg>
              </button>

              <div className="flex items-center gap-5 pr-10">
                <div className="relative shrink-0">
                  <div className="rounded-[18px] p-[3px] shadow-[0_14px_34px_-10px_#000]" style={{ background: frame }}>
                    <div className="grid size-[78px] place-items-center overflow-hidden rounded-[15px] bg-brown-dark">
                      {loaded?.avatar ? <OrInitial fallback={face}><MotionImage media={loaded.avatar} eager className="size-full object-cover" /></OrInitial> : face}
                    </div>
                  </div>
                  {loaded?.combatLevel != null && (
                    <span className="absolute -bottom-2.5 -right-2.5 flex h-9 min-w-9 flex-col items-center justify-center rounded-xl border-2 border-[#1a130f] bg-gold px-1 leading-none text-brown-dark shadow-lg" title={`Combat level ${loaded.combatLevel}`}>
                      <span className="text-[14px] font-black tabular-nums">{loaded.combatLevel}</span>
                      <span aria-hidden className="text-[7px] font-bold tracking-[0.12em]">CMB</span>
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-[27px] font-black leading-[1.1] tracking-tight text-gold [overflow-wrap:anywhere]">
                    <SupporterName name={p.rsn} tier={look?.tier} style={look?.style} tenure={look?.tenure} plain />
                  </h2>
                  <p className="mt-1 flex items-baseline gap-1.5 text-[13.5px] text-text-muted">
                    <AccountBadge type={p.type} />
                    <span className="min-w-0">{facts}</span>
                  </p>
                  {p.online && (
                    <p className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-accent-green-light">
                      <span aria-hidden className="size-2 rounded-full bg-accent-green-light" />
                      In game now
                    </p>
                  )}
                </div>
              </div>

              {/* Held open while it loads, so the week below does not jump. */}
              {card === 'loading' && <div aria-hidden className="mt-5 h-[186px] animate-pulse rounded-2xl bg-[#2d1f1566] motion-reduce:animate-none" />}
              {loaded && metal && (
                <div className="arc-fade mt-5 h-[186px] rounded-2xl border px-3.5 py-3" style={{ borderColor: `${metal.color}80`, background: `radial-gradient(90% 90% at 10% 20%, ${metal.color}38, transparent 70%), #1a130fd9` }}>
                  <div className="flex items-center gap-3.5">
                    <MetalShield metal={loaded.metal} size={52} shine />
                    <div className="min-w-0 flex-1">
                      <div className="text-xl font-black leading-tight" style={{ color: metal.light }}>{metal.label} account</div>
                      <div className="text-[13px] text-text-muted">
                        {loaded.next ? (
                          <>
                            {loaded.next.sides === 1 ? 'One more side' : `${loaded.next.sides} more sides`} to{' '}
                            <b className="font-semibold" style={{ color: METAL_LOOK[loaded.next.metal].light }}>{METAL_LOOK[loaded.next.metal].label}</b>
                          </>
                        ) : (
                          'The top of the ladder'
                        )}
                      </div>
                    </div>
                    {loaded.streak != null && (
                      <span className="flex shrink-0 items-center gap-1 text-[13px] font-bold text-[#ff8a3d]" title="Weeks in a row they have played">
                        <Flame size={18} />
                        {loaded.streak} {loaded.streak === 1 ? 'week' : 'weeks'}
                      </span>
                    )}
                  </div>
                  <dl className="mt-3 grid grid-cols-5 gap-2">
                    {loaded.sides.map((x, i) => (
                      <div key={x.key} className="flex min-w-0 flex-col items-center text-center" title={`${PILLARS[x.key].label}: ${METAL_LOOK[x.metal].label}, measured by ${PILLARS[x.key].unit}`}>
                        <MetalShield metal={x.metal} size={30} />
                        <dd className={`mt-1 max-w-full truncate font-black tabular-nums ${x.key === 'feats' ? 'text-[12px] leading-[21px]' : 'text-[15px] leading-[21px]'}`}>{x.key === 'feats' && x.value === 6 ? 'GM' : SIDE_VALUE[x.key](x.value)}</dd>
                        <dt className="text-[11px] text-text-muted">{PILLARS[x.key].label}</dt>
                        {/* Combat achievement tiers are steps with nothing between them: six of them, so many done. */}
                        <TierBar progress={x.key === 'feats' ? x.value / 6 : x.progress} metal={x.next ?? x.metal} height={4} className="mt-1 w-full" delay={80 * i} />
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </header>

            <div className="space-y-6 px-5 pb-6 pt-1">
              <section>
                <Heading aside={weekHours >= 0.05 ? <><b className={`font-semibold tabular-nums ${topsHours ? 'text-gold-light' : 'text-foreground'}`}>{weekHours.toFixed(1)} hours</b>{topsHours ? `, most ${among}` : ''}</> : null}>
                  {acts.length ? (week.over ? 'Last week' : 'This week') : `Nothing counted ${when}`}
                </Heading>
                {p.offHiscores && (
                  <p className="mb-2.5 text-sm text-text-muted">
                    No longer on the hiscores, so nothing new is counted. That happens after a ban by Jagex or a name change.
                  </p>
                )}
                {p.type === 'hardcore_worlds' && (
                  <p className="mb-2.5 text-sm text-text-muted">
                    On Hardcore Worlds now. Hours and kills there are on their own hiscores, so they are not counted here.
                  </p>
                )}
                {did.length > 0 && (
                  <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
                    {did.map(({ m, v }) => {
                      const top = best.has(m.key);
                      return (
                        <li key={m.key} className={`flex min-w-0 flex-col items-center rounded-xl border px-1.5 pb-2 pt-2.5 text-center ${top ? 'border-gold bg-[#33280f]' : 'border-card-border bg-[#21170f]'}`} title={top ? `${m.label}, the most ${among}` : m.label}>
                          <MetricIcon icon={m.icon} className="size-8" />
                          <b className={`mt-1 text-[17px] font-black leading-tight tabular-nums ${top ? 'text-gold-light' : ''}`}>{m.kind === 'boss' ? whole(v) : xpShort(v)}</b>
                          <span className="line-clamp-2 text-[12px] leading-tight text-text-muted">{m.kind === 'boss' ? m.label : `${m.label} XP`}</span>
                          {top && <span className="mt-1 rounded bg-gold px-1.5 text-[11px] font-bold leading-[17px] text-brown-dark">Best</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {acts.length > did.length && <p className="mt-2 text-[13px] text-text-muted">And {acts.length - did.length} more on their profile.</p>}
                {did.some((a) => best.has(a.m.key)) && <p className="mt-2 text-[13px] text-text-muted">Best is the most {among} {when}.</p>}
              </section>

              {against && rows.length > 0 && (
                <section>
                  <Heading aside={ahead === behind ? 'Dead even' : ahead > behind ? `You lead ${ahead} of ${rows.length}` : `They lead ${behind} of ${rows.length}`}>You against {p.rsn}</Heading>
                  <dl className="space-y-3">
                    {rows.map((r) => {
                      const share = (r.yours / (r.yours + r.theirs)) * 100;
                      const win = r.yours > r.theirs;
                      return (
                        <div key={r.label}>
                          <div className="flex items-baseline justify-between gap-3 text-[14px] tabular-nums">
                            <dd className={`w-24 ${win ? 'font-bold text-gold-light' : 'text-text-muted'}`}>{r.say(r.yours)}</dd>
                            <dt className="min-w-0 text-center text-[13px] text-text-muted">{r.label}</dt>
                            <dd className={`w-24 text-right ${r.theirs > r.yours ? 'font-bold text-[#ff9a5c]' : 'text-text-muted'}`}>{r.say(r.theirs)}</dd>
                          </div>
                          <div aria-hidden className="mt-1 flex h-2 gap-[3px]">
                            <span className="rounded-l-full" style={{ width: `${Math.max(2, Math.min(98, share))}%`, background: win ? 'var(--gold)' : 'var(--gold-dark)' }} />
                            <span className="flex-1 rounded-r-full" style={{ background: r.theirs > r.yours ? '#ff8a3d' : '#6b3d1e' }} />
                          </div>
                        </div>
                      );
                    })}
                  </dl>
                </section>
              )}
              {invite && hiscores && <NotOnAnvilPanel key={invite.seatId} member={invite} view={hiscores} mayInvite={mayInvite} />}
            </div>
          </div>

          {!(invite && hiscores) && (
            <footer className="flex shrink-0 gap-2.5 border-t border-card-border bg-[#1a130f] px-5 pb-[max(14px,env(safe-area-inset-bottom))] pt-3.5">
              <ClanLink href={`/members/${encodeURIComponent(p.rsn)}`} className="flex min-h-[46px] flex-1 items-center justify-center rounded-[9px] bg-gold font-bold text-brown-dark transition-colors hover:bg-gold-light">
                Open full profile
              </ClanLink>
              {against && (
                <ClanLink href={`/compare?a=${encodeURIComponent(against.rsn)}&b=${encodeURIComponent(p.rsn)}`} className="flex min-h-[46px] items-center justify-center rounded-[9px] border border-card-border px-4 font-semibold text-foreground transition-colors hover:border-gold/60 hover:text-gold-light">
                  Compare
                </ClanLink>
              )}
            </footer>
          )}
        </>
      )}
    </DialogFrame>
  );
}
