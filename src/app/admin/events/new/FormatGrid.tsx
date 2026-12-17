'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink, { useClanPrefixValue } from '@/components/ClanLink';
import Input from '@/components/Input';
import ItemSlot from '@/components/ItemSlot';
import { FORMAT_GROUP_BLURB, formatMatches, type FormatCard } from '@/lib/formatCatalog';

type Group = FormatCard['group'] | 'Custom events';
type Card = Pick<FormatCard, 'key' | 'name' | 'how' | 'goodFor' | 'tag'> & { group: Group; href: string; sprite: FormatCard['sprite'] | 'teleport' };

const GROUPS: FormatCard['group'][] = ['Team bingo', 'Game modes', 'Surprise tasks', 'Solo & ongoing'];
const BLURB: Record<Group, string> = { ...FORMAT_GROUP_BLURB, 'Custom events': 'Nothing to track: a time, a place and who’s going.' };

/**
 * "What are you running?" — the format cards, with a search and a filter by group above them. The
 * list grew past what reads at a glance, so a name, or a word like "raid" or "weekly", narrows it.
 */
export default function FormatGrid({ cards, gapQuery, clanEventHref }: { cards: FormatCard[]; gapQuery: string; clanEventHref: string | null }) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<Group | null>(null);
  const router = useRouter();
  const prefix = useClanPrefixValue();
  const inputRef = useRef<HTMLInputElement>(null);

  const all: Card[] = [
    ...cards.map((c) => ({ ...c, href: `/admin/events/new?format=${c.key}${gapQuery}` })),
    ...(clanEventHref
      ? [{
          key: 'clan-event' as FormatCard['key'],
          group: 'Custom events' as const,
          name: 'Clan event',
          how: 'A boss mass, a hangout or a drop party, once or every week. Posted to Discord and reminded before it starts, with optional sign-ups, entry fee, payouts and a survey.',
          goodFor: 'weekly masses and get-togethers',
          sprite: 'teleport' as const,
          href: clanEventHref,
        }]
      : []),
  ];
  const groups: Group[] = [...GROUPS, ...(clanEventHref ? (['Custom events'] as const) : [])].filter((g) => all.some((c) => c.group === g));
  const shown = all.filter((c) => (!group || c.group === group) && formatMatches(c, q));
  const searching = q.trim() !== '' || group !== null;

  return (
    <div>
      <div className="mb-7 flex flex-col gap-3">
        <Input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQ('');
            if (e.key === 'Enter' && shown[0]) router.push(`${prefix}${shown[0].href}`);
          }}
          placeholder="Find a format, like raid, race or weekly…"
          aria-label="Find a format"
          className="h-10 max-w-md bg-[#18130f] max-lg:h-11"
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show only">
          {[null, ...groups].map((g) => {
            const on = group === g;
            return (
              <button
                key={g ?? 'all'}
                type="button"
                aria-pressed={on}
                onClick={() => setGroup(g)}
                className={`rounded-full border px-3 py-1 text-[13px] transition-colors max-lg:py-2 ${
                  on ? 'border-gold/60 bg-gold/15 text-gold-light' : 'border-[#2e251d] text-text-muted hover:border-gold/35 hover:text-foreground'
                }`}
              >
                {g ?? 'All'}
                <span className="ml-1.5 tabular-nums text-text-dim">{all.filter((c) => (!g || c.group === g) && formatMatches(c, q)).length}</span>
              </button>
            );
          })}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="text-text-muted">
          No format matches that.{' '}
          <button type="button" className="text-gold hover:underline" onClick={() => { setQ(''); setGroup(null); inputRef.current?.focus(); }}>
            Show them all
          </button>
        </p>
      ) : (
        <div className="space-y-9">
          {groups.map((g) => {
            const inGroup = shown.filter((c) => c.group === g);
            if (inGroup.length === 0) return null;
            return (
              <section key={g}>
                <h2 className="display text-2xl font-semibold">{g}</h2>
                {!searching && <p className="text-text-muted mt-1">{BLURB[g]}</p>}
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {inGroup.map((c) => (
                    <ClanLink
                      key={c.key}
                      href={c.href}
                      className={`relative overflow-hidden flex gap-4 items-start p-[18px] rounded-xl border transition-colors ${
                        c.tag
                          ? 'border-gold/45 bg-[radial-gradient(70%_90%_at_15%_20%,rgba(224,170,30,.14),transparent_70%)] bg-[#1a1411]'
                          : 'border-[#2e251d] bg-[#18130f] hover:border-gold/35'
                      }`}
                    >
                      {c.tag && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] molten" />}
                      <ItemSlot name={c.sprite} size={60} />
                      <span className="min-w-0 flex flex-col gap-1.5">
                        <span className="flex items-center gap-2">
                          <span className="display text-xl font-semibold text-foreground">{c.name}</span>
                          {c.tag && <span className="text-[11px] font-semibold text-brown-dark bg-gold rounded-full px-2 py-px">{c.tag}</span>}
                        </span>
                        <span className="text-[#d8cdb8] leading-snug">{c.how}</span>
                        <span className="text-sm text-[#8f8270]">Good for {c.goodFor}</span>
                      </span>
                    </ClanLink>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
