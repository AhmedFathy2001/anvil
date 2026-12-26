import type { ReactNode } from 'react';
import ClanLink from '@/components/ClanLink';
import SupporterName from '@/components/SupporterName';
import { compactXp } from '@/lib/apexHomeSignals';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { leftWords, ordinal, timeLeft, type HomeHero as Hero } from '@/lib/homeHero';
import { scoredOfEntered } from '@/lib/weeklyCountWords';
import LocalTime from '@/components/LocalTime';
import type { OwnFlair } from '@/components/home/ApexSignals';

export interface Lane {
  position: number;
  rsn: string;
  gained: number;
  you: boolean;
}

/** People in order, with bars against the leader, so the gap is seen rather than worked out. */
export function Lanes({ lanes, leader, unranked = false, flair, slim = false }: { lanes: readonly Lane[]; leader: number; unranked?: boolean; flair?: OwnFlair | null; slim?: boolean }) {
  return (
    <ol className="grid gap-1">
      {lanes.map((l) => (
        <li
          key={`${l.position}-${l.rsn}`}
          className={`grid items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm ${slim ? 'grid-cols-[1.6rem_minmax(0,1fr)_3rem_3.4rem]' : 'grid-cols-[1.6rem_minmax(0,7rem)_minmax(0,1fr)_3.4rem] sm:grid-cols-[1.8rem_minmax(0,10rem)_minmax(0,1fr)_4rem]'} ${l.you ? 'bg-gold/[0.11]' : ''}`}
        >
          <b className={`display text-right font-semibold tabular-nums ${l.you ? 'text-gold-light' : 'text-text-muted'}`}>{l.you && unranked ? '–' : l.position}</b>
          <span className={`truncate ${l.you ? 'font-semibold text-foreground' : 'text-text-muted'}`}>
            {l.you ? <SupporterName name={l.rsn} tier={flair?.tier} style={flair?.style} plain className="max-w-full" /> : l.rsn}
          </span>
          <span className={`overflow-hidden rounded-full bg-black/40 ${slim ? 'h-1.5' : 'h-3'}`}>
            {l.gained > 0 && (
              <span
                className="block h-full rounded-full"
                style={{ width: `${Math.max(3, Math.min(100, Math.round((l.gained / Math.max(1, leader)) * 100)))}%`, background: l.you ? 'linear-gradient(90deg, #d2683c, var(--gold))' : '#9a7a34' }}
              />
            )}
          </span>
          <span className={`text-right tabular-nums ${l.you ? 'text-gold-light' : 'text-text-muted'}`}>{compactXp(l.gained)}</span>
        </li>
      ))}
    </ol>
  );
}

const Place = ({ n }: { n: number }) => (
  <>
    {n.toLocaleString('en')}
    <sup className="ml-0.5 align-super text-[0.3em] text-gold">{ordinal(n).replace(/^\d+/, '')}</sup>
  </>
);

/**
 * The forge: the one block that glows, so there is always a first thing to look at. Its button is the page's
 * gold one, except while an open guide above has its own.
 */
export function Forge({ kicker, title, meta, big, bigNote, children, cta, more }: { kicker: string; title: ReactNode; meta?: string; big?: ReactNode; bigNote?: string; children?: ReactNode; cta: { href: string; label: string }; more?: ReactNode }) {
  return (
    <section
      aria-label={kicker}
      className="relative overflow-hidden rounded-2xl border border-[#4a3420] p-5 sm:p-8"
      style={{
        background:
          'radial-gradient(110% 120% at 6% 0%, rgba(210,104,60,0.22), transparent 58%),' +
          'radial-gradient(80% 100% at 100% 100%, rgba(224,170,30,0.12), transparent 62%),' +
          'linear-gradient(170deg, var(--card-bg-hover), var(--card-bg))',
      }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5" style={{ background: 'linear-gradient(90deg, transparent, #d2683c, var(--gold), transparent)' }} />
      <div className="flex items-start justify-between gap-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#ec8a5c]">{kicker}</p>
          <h2 className="display mt-1.5 break-words text-[clamp(1.7rem,4.4vw,3rem)] font-semibold leading-[1.06]">{title}</h2>
          {meta && <p className="mt-1.5 text-[15px] text-text-muted">{meta}</p>}
        </div>
        {big != null && (
          <div className="shrink-0 text-right">
            <p className="display text-[clamp(3rem,8vw,5.5rem)] font-bold leading-[0.85] tabular-nums text-gold-light">{big}</p>
            {bigNote && <p className="mt-2 text-sm text-text-muted">{bigNote}</p>}
          </div>
        )}
      </div>
      {children && <div className="mt-5">{children}</div>}
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <ClanLink
          href={cta.href}
          className="inline-flex min-h-[52px] items-center justify-center rounded-xl border border-gold bg-gold px-7 text-[17px] font-semibold text-brown-dark transition-colors hover:bg-gold-light group-has-[[data-guide-open]]/home:border-gold-dark group-has-[[data-guide-open]]/home:bg-transparent group-has-[[data-guide-open]]/home:text-gold group-has-[[data-guide-open]]/home:hover:bg-gold/10 max-sm:w-full"
        >
          {cta.label}
        </ClanLink>
        {more && <div className="text-[15px] text-text-muted">{more}</div>}
      </div>
    </section>
  );
}

const Strong = ({ children }: { children: ReactNode }) => <b className="font-semibold text-gold-light">{children}</b>;

export default function HomeHero({ hero, flair }: { hero: Hero; flair?: OwnFlair | null }) {
  if (hero.kind === 'arena') {
    const a = hero.arena;
    const unranked = a.gained <= 0;
    const left = timeLeft(a.endDate);
    const ahead = a.lanes.filter((l) => l.position < a.position).pop();
    const behind = a.lanes.find((l) => !l.you && l.position > a.position);
    return (
      <Forge
        kicker={`On now, ${a.clanName}`}
        title={a.title}
        meta={[unranked ? '' : leftWords(a.endDate) || 'Ending now', a.scoring === 0 ? `${a.fieldSize} entered` : scoredOfEntered(a.scoring, a.fieldSize)].filter(Boolean).join(', ')}
        big={unranked ? left?.n : <Place n={a.position} />}
        bigNote={unranked ? (left ? `${left.unit} left to play` : undefined) : `of ${a.fieldSize} entered`}
        cta={{ href: clanPathOf({ slug: a.clanSlug, kind: a.clanKind }, `/weekly/${a.competitionId}`), label: unranked ? 'Get on the board' : 'See the race' }}
        more={
          unranked ? (
            a.scoring === 0 ? (
              <>Nobody has scored yet. <Strong>Score first and you lead.</Strong></>
            ) : (
              <>Your first score puts you <Strong>{ordinal(a.scoring + 1)} or better.</Strong></>
            )
          ) : (
            <>
              {a.gapAhead != null && ahead ? <><Strong>{compactXp(a.gapAhead)}</Strong> behind {ahead.rsn} in {ordinal(ahead.position)}.</> : a.position === 1 ? <Strong>You lead.</Strong> : null}
              {a.gapBehind != null && behind && <> {behind.rsn} is {compactXp(a.gapBehind)} behind you.</>}
            </>
          )
        }
      >
        {a.lanes.some((l) => l.gained > 0) && <Lanes lanes={a.lanes} leader={Math.max(a.leaderGained, a.gained)} unranked={unranked} flair={flair} />}
      </Forge>
    );
  }
  if (hero.kind === 'event') {
    const { clan, live } = hero;
    const left = timeLeft(live.endDate);
    return (
      <Forge
        kicker={`On now, ${clan.name}`}
        title={live.name}
        meta={live.playing ? 'You are playing in this one' : 'Running now'}
        big={left?.n}
        bigNote={left ? `${left.unit} left` : undefined}
        cta={{ href: clanPathOf({ slug: clan.slug, kind: clan.clanKind }, `/events/${live.id}`), label: 'Open the event' }}
      />
    );
  }
  if (hero.kind === 'signup') {
    const s = hero.signup;
    const left = timeLeft(s.deadline ?? s.startDate);
    return (
      <Forge
        kicker={`Taking entries, ${s.clanName}`}
        title={s.name}
        meta="You have not signed up yet"
        big={left?.n}
        bigNote={left ? `${left.unit} until ${s.deadline ? 'sign-ups close' : 'it starts'}` : undefined}
        cta={{ href: clanPathOf({ slug: s.clanSlug, kind: s.clanKind }, `/events/${s.eventId}`), label: 'Sign up' }}
      />
    );
  }
  const plan = hero.kind === 'plan' ? hero.clan : hero.plan;
  const planCta = plan && {
    href: clanPathOf({ slug: plan.slug, kind: plan.clanKind }, plan.next?.href ?? '/admin/events/new'),
    label: !plan.next ? `Plan an event for ${plan.name}` : plan.next.startDate ? `Open ${plan.next.name}` : `Finish ${plan.next.name}`,
  };
  const planNote = plan && (!plan.next ? `Nothing is on in ${plan.name}, and you run it.` : plan.next.startDate ? <>Starts <LocalTime date={plan.next.startDate} format="date" /> in {plan.name}.</> : `A draft in ${plan.name}, with no start date yet.`);
  if (hero.kind === 'plan') {
    return <Forge kicker={hero.clan.name} title={hero.clan.next ? hero.clan.next.name : 'Nothing is on yet'} meta="You run this one" cta={planCta!} more={planNote} />;
  }
  const s = hero.standing;
  return (
    <Forge
      kicker="This week on Anvil"
      title={s.rank === 1 ? 'Nobody gained more than you' : `You are ${compactXp(s.gapAhead ?? 0)} off ${ordinal(s.rank - 1)}`}
      meta={`${compactXp(s.xpGained)} XP this week. What you play counts here even with nothing on.`}
      big={<Place n={s.rank} />}
      bigNote={`of ${s.field.toLocaleString('en')} players`}
      cta={planCta ?? { href: '/leaderboard', label: 'See the Hall of Records' }}
      more={planNote}
    >
      <Lanes lanes={s.near} leader={Math.max(...s.near.map((l) => l.gained))} flair={flair} />
    </Forge>
  );
}
