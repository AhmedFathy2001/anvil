/* eslint-disable @next/next/no-img-element -- small game icons and boss renders through our own proxy */
'use client';

import { useState } from 'react';
import ClanLink from '@/components/ClanLink';
import { wikiImageUrl } from '@/lib/assetUrls';
import type { RosterPlayer, Viewer } from '@/lib/memberRoster';
import { amount, easiestClimb, guestLine, placeLine, placeOf, raceLine, recordLine, shortAmount, titlesHeld, type MemberWeek, type Title } from '@/lib/memberWeek';
import AccountBadge from './AccountBadge';

/** Titles shown before "All 22 titles": three rows of five. */
const FIRST_TITLES = 15;

const linkish = 'inline-flex min-h-11 items-center text-left font-semibold text-gold-light hover:underline sm:min-h-8';

/** This week's titles: pick one and see who holds it, how close it is and what the next place takes. */
export default function WeekRace({
  titles,
  week,
  players,
  viewer,
  partial,
  mine,
  picked,
  onPick,
  onSee,
  onRecords,
  onOpen,
  hallHref,
  ask,
}: {
  titles: Title[];
  week: MemberWeek;
  players: Map<number, RosterPlayer>;
  viewer: Viewer;
  /** Some players are kept from this viewer, so the best shown may not be the clan's best. */
  partial: boolean;
  /** The viewer's own seats. */
  mine: ReadonlySet<number>;
  /** The metric on show. */
  picked: string | null;
  onPick: (metric: string) => void;
  /** "See all 21": the list, cut to who did it. */
  onSee: (metric: string) => void;
  onRecords: () => void;
  onOpen: (p: RosterPlayer) => void;
  hallHref: string;
  /** Where somebody outside asks to join, when the clan takes members. */
  ask: { clanName: string; href: string } | null;
}) {
  const [all, setAll] = useState(false);
  const names = new Map([...players].map(([id, p]) => [id, p.rsn]));
  const t = titles.find((x) => x.metric.key === picked) ?? titles[0];
  const hall = (
    <ClanLink href={hallHref} className={`${linkish} px-4`}>
      All of Anvil: Hall of Records
    </ClanLink>
  );
  if (!t) {
    return (
      <section aria-label="This week’s titles" className="self-start rounded-[14px] border border-card-border bg-card-bg p-6">
        <h2 className="display text-2xl font-semibold">Every title is open</h2>
        <p className="mt-1.5 max-w-prose text-text-muted">Nobody has gained hours this week or last. The first session puts a name here, for hours and for each boss and skill they touch.</p>
        <div className="-ml-4 mt-2">{hall}</div>
      </section>
    );
  }
  const m = t.metric;
  const place = placeOf(t, mine);
  const lanes = t.rows.slice(0, place > 4 ? 4 : 5).map((r, i) => ({ ...r, i }));
  if (place > 4) lanes.push({ ...t.rows[place], i: place });
  const top = players.get(t.rows[0].id)!;
  // Hours have no picture of their own: what the leader spent them on stands in.
  const did = week.acts[top.id]?.find(([k]) => week.metrics[k]?.art);
  const art = m.art ?? (did ? week.metrics[did[0]].art : null);
  const record = recordLine(t, week.records[m.key], week);
  const climb = viewer === 'member' && !week.over ? easiestClimb(titles, mine) : null;
  const guestValue = viewer === 'guest' ? Math.max(0, ...[...mine].map((id) => (m.kind === 'hours' ? (week.hours[id] ?? 0) : (week.acts[id]?.find(([k]) => k === m.key)?.[1] ?? 0)))) : 0;
  const say =
    viewer === 'outsider'
      ? ask && { lead: 'Think you can beat that?', rest: `${ask.clanName} is open to new members.` }
      : viewer === 'guest' && place === -1
        ? guestLine(t, guestValue, week.over)
        : mine.size > 0
          ? placeLine(t, mine, names, week.over)
          : null;
  const when = week.over ? 'last week' : 'this week';
  const shown = all ? titles : titles.slice(0, FIRST_TITLES);
  const holds = titlesHeld(titles);

  return (
    <section aria-label="This week’s titles" className="min-w-0 self-start overflow-hidden rounded-[14px] border border-card-border bg-card-bg text-[15px]">
      <div className="relative isolate bg-[#17120f] bg-cover bg-[50%_40%] px-4 pb-5 pt-[18px] sm:min-h-[396px] sm:px-6 sm:pt-[22px]" style={{ backgroundImage: `url("${wikiImageUrl('Mount_Karuulm.png')}")` }}>
        <span aria-hidden className="absolute inset-0 -z-20 bg-[linear-gradient(90deg,#141010f5_0%,#141010d9_52%,#14101055_100%)]" />
        {art &&
          (art.kind === 'figure' ? (
            <img
              key={art.url}
              src={art.url}
              alt=""
              className="absolute right-1.5 top-3 -z-10 h-[150px] max-w-[36%] object-contain object-right opacity-75 drop-shadow-[0_12px_8px_#000a] sm:bottom-4 sm:right-[18px] sm:top-auto sm:h-[310px] sm:max-w-[31%] sm:object-right-bottom sm:opacity-100"
            />
          ) : (
            <img
              key={art.url}
              src={art.url}
              alt=""
              className="absolute right-5 top-6 -z-10 h-[76px] object-contain opacity-75 drop-shadow-[0_12px_8px_#000a] [image-rendering:pixelated] sm:bottom-24 sm:right-[52px] sm:top-auto sm:h-[150px] sm:opacity-100"
            />
          ))}
        <p>
          {m.kind === 'hours' ? `Most hours ${when}` : `Top of ${m.label} ${when}`}
          {partial && ', of those on Anvil'}{' '}
          <span className="text-text-muted">{week.over ? 'A new week has started' : 'Resets Monday'}</span>
        </p>
        <button type="button" onClick={() => onOpen(top)} className="display block max-w-[66%] text-left text-[32px] font-semibold leading-[1.05] text-gold-light [overflow-wrap:anywhere] hover:underline sm:text-[46px]">
          {top.rsn}
        </button>
        <p className="mt-1.5 max-w-[66%] text-[15px] max-sm:min-h-[66px] sm:max-w-[500px] sm:text-base">{raceLine(t, names, week.over)}</p>
        {record && (
          <p className="mt-0.5 text-sm sm:max-w-[min(560px,68%)]">
            <button type="button" onClick={onRecords} className={linkish}>
              {record.lead}
            </button>{' '}
            <span className="text-text-muted">{record.rest}</span>
          </p>
        )}
        <ol className="mt-3 grid gap-[5px] sm:max-w-[min(520px,66%)]">
          {lanes.map((r) => {
            const p = players.get(r.id)!;
            const me = mine.has(r.id);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onOpen(p)}
                  className={`grid min-h-11 w-full grid-cols-[24px_104px_minmax(0,1fr)_54px] items-center gap-2 rounded-[7px] px-1 text-left sm:min-h-8 sm:grid-cols-[30px_142px_minmax(0,1fr)_62px] sm:gap-2.5 sm:px-1.5 ${me ? 'bg-[#4a390fcc]' : 'hover:bg-white/5'}`}
                >
                  <span className="tabular-nums text-text-muted">{r.i + 1}</span>
                  <span className="flex min-w-0 items-center gap-[7px]">
                    <AccountBadge type={p.type} />
                    <span className="truncate font-semibold">{me && p.altOf == null ? 'You' : p.rsn}</span>
                  </span>
                  <span aria-hidden className={`block h-3.5 min-w-[3px] rounded-[3px] ${me ? 'bg-[#f3dfae]' : r.i === 0 ? 'bg-gold' : 'bg-[#6f5a2a]'}`} style={{ width: `${(r.value / t.rows[0].value) * 100}%` }} />
                  <span className="whitespace-nowrap text-right font-semibold tabular-nums">{shortAmount(m, r.value)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {(say || (m.kind !== 'hours' && t.rows.length > 5) || (climb && climb !== t)) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-card-border bg-[#33280f] px-4 py-3 sm:px-6">
          {say && (
            <p className="min-w-0">
              <b className="font-semibold">{say.lead}</b> {say.rest}
            </p>
          )}
          <span className="flex flex-wrap gap-x-5">
            {m.kind !== 'hours' && t.rows.length > 5 && (
              <button type="button" onClick={() => onSee(m.key)} className={linkish}>
                See all {t.rows.length.toLocaleString('en-US')}
              </button>
            )}
            {climb && climb !== t && (
              <button type="button" onClick={() => onPick(climb.metric.key)} className={linkish}>
                Your easiest climb: {climb.metric.label}
              </button>
            )}
            {viewer === 'outsider' && ask && (
              <ClanLink href={ask.href} className={linkish}>
                Ask to join
              </ClanLink>
            )}
          </span>
        </div>
      )}

      <div className="overflow-hidden border-t border-card-border">
        <ul className="-mb-px flex overflow-x-auto [scrollbar-width:none] sm:grid sm:grid-cols-3 lg:grid-cols-5">
          {shown.map((x) => {
            const holder = players.get(x.rows[0].id)!;
            const me = mine.has(holder.id);
            return (
              <li key={x.metric.key} className="flex min-w-0 max-sm:w-[156px] max-sm:shrink-0">
                <button
                  type="button"
                  aria-pressed={x === t}
                  onClick={() => onPick(x.metric.key)}
                  title={`${x.metric.label}: ${holder.rsn}, ${amount(x.metric, x.rows[0].value)}`}
                  className={`flex min-h-[58px] w-full min-w-0 items-center gap-2 border-b border-r border-card-border-soft px-2.5 py-2 text-left ${x === t ? 'bg-[#33280f]' : 'hover:bg-card-bg-hover'}`}
                >
                  <MetricIcon icon={x.metric.icon} className="size-[26px]" />
                  <span className="min-w-0">
                    <b className={`block truncate text-sm font-semibold ${me ? 'text-gold-light' : ''}`}>{me ? 'You' : holder.rsn}</b>
                    <small className="flex gap-1 text-[13px] text-text-muted">
                      <span className="truncate">{x.metric.label}</span>
                      <span className="shrink-0 tabular-nums">{shortAmount(x.metric, x.rows[0].value)}</span>
                    </small>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="flex flex-wrap items-center justify-between border-t border-card-border">
        {titles.length > FIRST_TITLES ? (
          <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className={`${linkish} min-h-11 px-4`}>
            {all ? 'Show fewer' : `All ${titles.length} titles`}
          </button>
        ) : (
          <span className="px-4 text-sm text-text-muted">
            {holds.size === 1 ? 'One player holds them all.' : `${holds.size} players hold ${titles.length} titles.`}
          </span>
        )}
        {hall}
      </div>
    </section>
  );
}

/** A boss or skill's icon; a clock face for hours, which the game has no icon for. */
export function MetricIcon({ icon, className, alt = '' }: { icon: string | null; className: string; alt?: string }) {
  if (icon) return <img src={icon} alt={alt} className={`${className} shrink-0 object-contain`} />;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden className={`${className} shrink-0 text-gold-light`}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.2 2" />
    </svg>
  );
}
