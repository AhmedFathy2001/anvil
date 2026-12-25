/* eslint-disable @next/next/no-img-element -- boss renders through our own proxy */
'use client';

import ClanLink from '@/components/ClanLink';
import DialogFrame from '@/components/DialogFrame';
import { rosterTypeLabel } from '@/lib/accountType';
import type { HiscoresRosterView } from '@/lib/hiscoresMembers';
import { statOf, type RosterPlayer, type RosterStats } from '@/lib/memberRoster';
import { shortAmount, xpShort, type MemberWeek, type WeekMetric } from '@/lib/memberWeek';
import AccountBadge from './AccountBadge';
import NotOnAnvilPanel from './NotOnAnvilPanel';
import { Face } from './RankBadge';
import { MetricIcon } from './WeekRace';

const hours = (h: number) => (h >= 100 ? Math.round(h).toLocaleString('en-US') : h.toFixed(1));
const whole = (n: number) => Math.round(n).toLocaleString('en-US');

/** One player beside the list: their week, and how the viewer compares. */
export default function PlayerSheet({
  player: p,
  me,
  rankTitle,
  week,
  stats,
  held,
  among,
  hiscores,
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
  onClose: () => void;
}) {
  const acts = (week.acts[p.id] ?? []).flatMap(([k, v]) => (week.metrics[k] ? [{ m: week.metrics[k], v }] : []));
  const art = acts.find((a) => a.m.art?.kind === 'figure')?.m.art;
  const when = week.over ? 'last week' : 'this week';
  const type = p.type && p.type !== 'normal' ? rosterTypeLabel(p.type) : null;
  const facts = [type, p.altWords ?? null, p.isGuest ? 'Guest' : (rankTitle ?? 'No clan rank yet')].filter(Boolean).map((f, i) => (i && f!.startsWith('No ') ? f!.toLowerCase() : f)).join(', ');
  const src = hiscores?.bySeat[p.id];
  const invite = src && src.source !== 'anvil' && !p.mine ? { seatId: p.id, accountId: p.accountId, rsn: p.rsn, source: src.source } : null;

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
        pair('Streak, weeks', 'streak', whole),
        pair('Hours played', 'ehp', hours),
        pair('Hours bossed', 'ehb', hours),
        pair('Total XP', 'xp', xpShort),
        ...acts.filter((a) => mineDid.has(a.m.key)).slice(0, 5).map((a) => ({ label: `${a.m.label} ${when}`, theirs: a.v, yours: mineDid.get(a.m.key)!, needsBoth: true, say: (n: number) => shortAmount(a.m, n) })),
      ].filter((r) => (r.needsBoth ? r.theirs > 0 && r.yours > 0 : r.theirs > 0 || r.yours > 0));

  return (
    <DialogFrame
      dirty={false}
      onClose={onClose}
      ariaLabel={p.rsn}
      overlayClassName="fixed inset-0 z-50 flex items-end justify-end bg-black/60 sm:items-stretch"
      panelClassName="flex w-full flex-col overflow-y-auto border-card-border bg-card-bg max-sm:max-h-[88dvh] max-sm:rounded-t-2xl max-sm:border-t sm:max-w-[420px] sm:border-l"
    >
      {(close) => (
        <>
          <header className="relative isolate shrink-0 overflow-hidden bg-[#2b2110] p-[22px]">
            {art && <img src={art.url} alt="" className="absolute -bottom-8 -right-5 -z-10 h-[210px] max-w-[60%] object-contain opacity-55" />}
            <button type="button" aria-label="Close" onClick={close} className="absolute right-3 top-3 grid size-11 place-items-center rounded-lg text-text-muted hover:text-foreground">
              <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden className="size-3.5">
                <path d="m2 2 8 8M10 2l-8 8" />
              </svg>
            </button>
            <Face name={p.rsn} src={p.face} icon={acts[0]?.m.icon} online={p.online} size="lg" />
            <h2 className="display mt-3 text-[30px] font-semibold leading-tight [overflow-wrap:anywhere]">{p.rsn}</h2>
            <p className="flex items-baseline gap-1.5 text-text-muted">
              <AccountBadge type={p.type} />
              <span className="min-w-0">
                {facts}
                {p.online && <span className="text-accent-green-light">, in game now</span>}
              </span>
            </p>
          </header>
          <div className="px-[22px] pb-[max(22px,env(safe-area-inset-bottom))] pt-[18px]">
            {held.length > 0 && (
              <section className="mb-[18px]">
                <h3 className="display mb-2 text-[17px] font-semibold">Best {among} {when}</h3>
                <p className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-sm">
                  {held.map((m) => (
                    <span key={m.key} className="inline-flex items-center gap-1.5 font-semibold text-gold-light">
                      <MetricIcon icon={m.icon} className="size-5" />
                      {m.kind === 'hours' ? 'Hours played' : m.label}
                    </span>
                  ))}
                </p>
              </section>
            )}
            <h3 className="display mb-2 text-[17px] font-semibold">{acts.length ? `What they did ${when}` : `Nothing counted ${when}`}</h3>
            {p.type === 'hardcore_worlds' && (
              <p className="mb-2 text-sm text-text-muted">
                On Hardcore Worlds now. Hours and kills there are on their own hiscores, so they are not counted here.
              </p>
            )}
            {acts.length > 0 && (
              <p className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-sm">
                {acts.slice(0, 12).map(({ m, v }) => (
                  <span key={m.key} className="inline-flex items-center gap-1.5">
                    <MetricIcon icon={m.icon} className="size-5" />
                    {m.kind === 'boss' ? `${whole(v)} ${m.label}` : `${xpShort(v)} ${m.label} XP`}
                  </span>
                ))}
              </p>
            )}
            {against && rows.length > 0 && (
              <section className="mt-[18px]">
                <h3 className="display mb-2 text-[17px] font-semibold">{p.rsn} against you</h3>
                <dl>
                  {rows.map((r) => (
                    <div key={r.label} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-t border-card-border-soft py-2">
                      <dd className={`tabular-nums ${r.theirs > r.yours ? 'font-semibold text-gold-light' : ''}`}>{r.say(r.theirs)}</dd>
                      <dt className="text-text-muted">{r.label}</dt>
                      <dd className={`text-right tabular-nums ${r.yours > r.theirs ? 'font-semibold text-gold-light' : ''}`}>{r.say(r.yours)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            {invite && hiscores ? (
              <NotOnAnvilPanel key={invite.seatId} member={invite} view={hiscores} />
            ) : (
              <ClanLink
                href={`/members/${encodeURIComponent(p.rsn)}`}
                className="mt-5 flex min-h-[46px] w-full items-center justify-center rounded-[9px] bg-gold font-bold text-brown-dark transition-colors hover:bg-gold-light"
              >
                Open full profile
              </ClanLink>
            )}
          </div>
        </>
      )}
    </DialogFrame>
  );
}
