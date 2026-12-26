'use client';

import { useState } from 'react';
import type { SourceCounts } from '@/lib/hiscoresMembers';

// Where the clan's numbers come from, inside the week strip. Names not on Anvil are read from the
// official hiscores (lib/hiscoresMembers), which only ever says XP and kills.

export default function RosterSources({ counts }: { counts: SourceCounts }) {
  const [open, setOpen] = useState(false);
  const pct = (n: number) => (counts.total ? (n / counts.total) * 100 : 0);
  const say = (n: number, words: string) => (n > 0 ? `${n.toLocaleString('en-US')} ${words}` : null);
  const lines = [
    say(counts.anvil, 'on Anvil, where everything counts.'),
    say(counts.hiscores, 'known only from the hiscores, XP and kills only.'),
    say(counts.unranked, 'not ranked yet.'),
    say(counts.off, 'not read.'),
  ].filter(Boolean);
  return (
    <section>
      <h3 className="text-sm font-semibold">Where the numbers come from</h3>
      <div className="my-2 flex h-2.5 overflow-hidden rounded-[3px] bg-tile-border" aria-hidden>
        <span className="bg-gold" style={{ width: `${pct(counts.anvil)}%` }} />
        <span className="bg-[#7c6047]" style={{ width: `${pct(counts.hiscores)}%` }} />
      </div>
      <p className="text-sm text-text-muted">
        {lines.join(' ')}{' '}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="font-semibold text-gold-light hover:underline max-sm:block max-sm:min-h-11"
        >
          {open ? 'Hide how this works' : 'How this works'}
        </button>
      </p>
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
  ['Who sees them', 'Your clan sees all of it. If your clan is publicly listed, the Hall of Records also ranks them by XP gained, with their account type and clan. They get no page, search result or link preview until they join.'],
  ['Off switch', 'Your clan can turn this off in Admin under Integrations. Staff can leave a person out on request: their readings are dropped and they come off the Hall of Records.'],
  ['Leaving the clan', 'Once the roster read no longer lists them, the readings stop and are deleted after 30 days.'],
  ['Competitions', 'Their readings count in Skill and Boss of the Week while your clan allows it, marked as hiscores. Bingo tiles still need the plugin.'],
];
