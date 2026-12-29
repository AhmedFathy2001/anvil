/* eslint-disable @next/next/no-img-element */
import type { ReactNode } from 'react';

import ClanLink from '@/components/ClanLink';
import type { PlayerCard } from '@/lib/playerCardShape';
import { bossIconForStatKey, skillIconUrl } from '@/lib/tileIcons';

const n = (v: number) => v.toLocaleString('en-US');

/** A player who isn't on Anvil, off the public hiscores: levels, kills and clues, and a way into their year. */
export default function OutsideProfile({ card, season }: { card: PlayerCard; season: string | null }) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="rounded-xl border border-card-border bg-card-bg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="display break-words text-3xl font-semibold text-gold-light">{card.rsn}</h1>
            <p className="mt-1 text-sm text-text-muted">Not on Anvil yet. These numbers are from the {card.statsFrom ? `${card.statsFrom.label} hiscores` : 'OSRS hiscores'}.</p>
          </div>
          {season && (
            <ClanLink href={`/p/${encodeURIComponent(card.rsn)}/wrapped/${season}`} className="rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
              See their {season} Wrapped
            </ClanLink>
          )}
        </div>
        <div className="mt-5 empty:hidden">
          <HiscoresTotals card={card} />
        </div>
      </div>

      <HiscoresLists card={card} />

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-card-border bg-card-bg px-5 py-4">
        <div className="min-w-0 flex-1 basis-64">
          <p className="font-semibold">Is this you?</p>
          <p className="mt-0.5 text-sm text-text-muted">Sign in and play with the Anvil plugin to add your drops, collection log, personal bests and events.</p>
        </div>
        <ClanLink href="/welcome" className="rounded-lg border border-gold/60 px-4 py-2.5 text-sm font-semibold text-gold hover:bg-gold/10">
          Get started free
        </ClanLink>
      </div>
    </div>
  );
}

/** The headline numbers off the hiscores. */
export function HiscoresTotals({ card }: { card: PlayerCard }) {
  const stats = [
    { label: 'Total level', value: card.totalLevel > 0 ? n(card.totalLevel) : null },
    { label: 'Combat', value: card.combatLevel ? String(card.combatLevel) : null },
    { label: 'Total XP', value: card.overallXp ? n(card.overallXp) : null },
    { label: 'Hours played', value: card.ehp ? n(Math.round(card.ehp)) : null },
    { label: 'Hours bossed', value: card.ehb ? n(Math.round(card.ehb)) : null },
  ].filter((s) => s.value);
  if (stats.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
      {stats.map((s) => (
        <div key={s.label} className="min-w-0">
          <dt className="text-xs text-text-muted">{s.label}</dt>
          <dd className="truncate text-lg font-semibold tabular-nums">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Every skill, boss and clue the hiscores list for them. */
export function HiscoresLists({ card }: { card: PlayerCard }) {
  return (
    <>
      {card.skills.length > 0 && (
        <Section title="Skills">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {card.skills.map((s) => (
              <Row key={s.key} icon={skillIconUrl(s.key)} label={s.key[0].toUpperCase() + s.key.slice(1)} sub={`${n(s.xp)} XP`} value={String(s.level)} />
            ))}
          </ul>
        </Section>
      )}
      {card.bosses.length > 0 && (
        <Section title="Bosses">
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {card.bosses.map((b) => (
              <Row key={b.key} icon={bossIconForStatKey(b.key)} label={b.label} value={n(b.kc)} />
            ))}
          </ul>
        </Section>
      )}
      {card.activities.length > 0 && (
        <Section title="Clues and minigames">
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {card.activities.map((a) => (
              <Row key={a.key} label={a.label} value={n(a.score)} />
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** The hiscores didn't answer: say so, rather than call a real player "not found". */
export function OutsideBusy({ rsn }: { rsn: string }) {
  return (
    <div className="mx-auto max-w-3xl rounded-xl border border-dashed border-card-border p-8 text-center">
      <h1 className="text-lg font-semibold">The hiscores aren’t answering right now</h1>
      <p className="mt-1 text-sm text-text-muted">{rsn} isn’t on Anvil, so we need the hiscores to show them. Load this page again in a moment.</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <span className="h-5 w-1 bg-gold" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ icon, label, sub, value }: { icon?: string | null; label: string; sub?: string; value: string }) {
  return (
    <li className="flex min-w-0 items-center gap-3 rounded-lg border border-card-border bg-card-bg px-3 py-2">
      {icon && <img src={icon} alt="" className="h-6 w-6 shrink-0 object-contain" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{label}</span>
        {sub && <span className="block truncate text-[11px] tabular-nums text-text-muted">{sub}</span>}
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{value}</span>
    </li>
  );
}
