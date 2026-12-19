'use client';

import { useState } from 'react';
import { sourceSummary, type MemberSource, type SourceCounts } from '@/lib/hiscoresMembers';

// The head of the members list: the whole clan, and how much of it we can count. Names not on Anvil
// are read from the official hiscores (lib/hiscoresMembers), which only ever says XP and kills.

/** One colour per source, shared by the bar, the legend and each row's marker. */
export const SOURCE_SWATCH: Record<MemberSource, string> = {
  anvil: 'bg-gold',
  hiscores: 'bg-[#5a4a3a]',
  unranked: 'bg-[#2a221c] border border-[#5a4a3a]',
  off: 'bg-transparent border border-[#5a4a3a]',
};

export function SourceDot({ source }: { source: MemberSource }) {
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-[2px] ${SOURCE_SWATCH[source]}`} />;
}

export default function RosterSources({ counts, readsOn }: { counts: SourceCounts; readsOn: boolean }) {
  const [open, setOpen] = useState(false);
  const pct = (n: number) => (counts.total ? (n / counts.total) * 100 : 0);
  const legend: { source: MemberSource; label: string; show: boolean }[] = [
    { source: 'anvil', label: 'On Anvil: everything counts', show: true },
    { source: 'hiscores', label: 'Hiscores: XP and kills only', show: counts.hiscores > 0 || readsOn },
    { source: 'unranked', label: 'Not ranked yet', show: counts.unranked > 0 },
    { source: 'off', label: 'Not read', show: counts.off > 0 },
  ];
  return (
    <section className="mb-4 rounded-xl border border-card-border bg-card-bg p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="display text-xl font-bold">{counts.total.toLocaleString('en-US')} in the clan</span>
        <span className="text-[13px] text-text-muted">{sourceSummary(counts)}</span>
      </div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-[#2a221c]" aria-hidden>
        <span className="bg-gold" style={{ width: `${pct(counts.anvil)}%` }} />
        <span className="bg-[#5a4a3a]" style={{ width: `${pct(counts.hiscores)}%` }} />
        <span className="bg-[#2a221c]" style={{ width: `${pct(counts.unranked)}%` }} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-text-muted">
        {legend
          .filter((l) => l.show)
          .map((l) => (
            <span key={l.source} className="inline-flex items-center gap-1.5">
              <span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-[2px] ${SOURCE_SWATCH[l.source]}`} />
              {l.label}
            </span>
          ))}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="ml-auto text-[12.5px] text-text-muted underline decoration-card-border underline-offset-4 hover:text-foreground"
        >
          {open ? 'Hide how this works' : 'How this works'}
        </button>
      </div>
      {open && (
        <dl className="mt-3 grid gap-x-6 gap-y-2.5 border-t border-card-border pt-3 text-[13px] sm:grid-cols-2">
          {RULES.map(([k, t]) => (
            <div key={k}>
              <dt className="font-semibold">{k}</dt>
              <dd className="leading-relaxed text-text-muted">{t}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** The rules we keep (lib/hiscoresMembers), as the clan reads them. */
const RULES: [string, string][] = [
  ['Where it comes from', 'Only the official Jagex hiscores. No other tracker’s data.'],
  ['Who', 'Only names Anvil already knows: your roster from the plugin’s roster read, event entrants and names people looked up. Nobody is crawled.'],
  ['How often', 'Active names and busier clans first. A quiet name is read once a week at most.'],
  ['What we keep', 'The latest reading plus one point a week, so their history starts on the first reading.'],
  ['Not public', 'Only your clan sees them. No page, search result or link preview until they join.'],
  ['Off switch', 'Your clan can turn this off in Admin under Integrations. Staff can leave a person out on request, and their readings are dropped.'],
  ['Leaving the clan', 'Once the roster read no longer lists them, the readings stop and are deleted after 30 days.'],
  ['Competitions', 'Their readings count in Skill and Boss of the Week while your clan allows it, marked as hiscores. Bingo tiles still need the plugin.'],
];
