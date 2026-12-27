'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import ClanCrest from '@/components/ClanCrest';
import HiscoresResult from '@/components/HiscoresResult';
import Input from '@/components/Input';
import { sameTypedName, useHiscoresLookup } from '@/components/useHiscoresLookup';

interface PlayerHit {
  rsn: string;
  overallXp: number | null;
  clanName: string | null;
}
interface ClanHit {
  slug: string;
  name: string;
  logoUrl: string | null;
}

/**
 * The landing's one box: a player or a clan, by name.
 *
 * Two lookups that already exist and are already public, asked at once: /api/players/search (the
 * leaderboard's PlayerSearch, same rules: no banned owners, no erased stand-ins) and /api/clans/lookup
 * (the plugin's Lookup tab: listed clans only). Results come back grouped, players first.
 *
 * A name nobody on Anvil has is asked of the hiscores next (useHiscoresLookup), and opens a page of its
 * own (components/character/OutsideProfile). Only a name on neither gets "no result".
 */
export default function LandingSearch() {
  const [q, setQ] = useState('');
  // The answer, with the term it answers: a stale answer (or none) reads as "still looking".
  const [found, setFound] = useState<{ term: string; players: PlayerHit[]; clans: ClanHit[] } | null>(null);
  const seq = useRef(0);
  const router = useRouter();
  const term = q.trim();
  const asking = term.length >= 2;

  useEffect(() => {
    if (!asking) return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      const enc = encodeURIComponent(term);
      const read = async <T,>(res: Promise<Response>, key: string): Promise<T[]> => {
        try {
          const data = await (await res).json().catch(() => ({}));
          return (data?.[key] as T[] | undefined) ?? [];
        } catch {
          return [];
        }
      };
      const [players, clans] = await Promise.all([
        read<PlayerHit>(fetch(`/api/players/search?q=${enc}`), 'results'),
        read<ClanHit>(fetch(`/api/clans/lookup?q=${enc}`), 'clans'),
      ]);
      // A slower earlier request must not overwrite a newer answer.
      if (mine === seq.current) setFound({ term, players: players.slice(0, 5), clans: clans.slice(0, 4) });
    }, 220);
    return () => clearTimeout(timer);
  }, [asking, term]);

  const answer = asking && found?.term === term ? found : null;
  const players = answer?.players ?? null;
  const clans = answer?.clans ?? null;
  const open = players !== null && clans !== null;
  const none = open && players.length === 0 && clans.length === 0;
  const loading = asking && !open;
  const onAnvil = open && (players.some((p) => sameTypedName(p.rsn, term)) || clans.some((c) => sameTypedName(c.name, term)));
  const outside = useHiscoresLookup(open && !onAnvil && term.length <= 12 ? term : null);
  const first = players?.[0] ? `/p/${encodeURIComponent(players[0].rsn)}` : clans?.[0] ? `/c/${clans[0].slug}` : null;
  const enter = outside.hit ? `/p/${encodeURIComponent(outside.hit.rsn)}` : outside.looking ? null : first;

  return (
    <div className="relative max-w-[470px]">
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // eslint-disable-next-line clan-scope/clan-prefix -- apex pages
          if (e.key === 'Enter' && enter) router.push(enter);
        }}
        placeholder="Search a player or clan"
        aria-label="Search players and clans"
        className="bg-card-bg px-3.5 py-2.5 text-[15px] rounded-lg"
      />
      {(open || loading) && (
        <div className="absolute z-20 mt-1.5 w-full overflow-hidden rounded-xl border border-card-border bg-card-bg shadow-lg">
          {!open ? (
            <p className="px-3.5 py-2.5 text-[12.5px] text-text-muted">Looking…</p>
          ) : (
            <>
              {players!.length > 0 && <Group label="Players" />}
              {players!.map((h) => (
                <ClanLink
                  key={`p:${h.rsn}`}
                  href={`/p/${encodeURIComponent(h.rsn)}`}
                  className="flex items-center gap-3 px-3.5 py-2 transition-colors hover:bg-brown-light/40"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px]">{h.rsn}</span>
                    {h.clanName && <span className="block truncate text-[11px] text-text-muted">{h.clanName}</span>}
                  </span>
                </ClanLink>
              ))}
              {clans!.length > 0 && <Group label="Clans" border={players!.length > 0} />}
              {clans!.map((c) => (
                <ClanLink
                  key={`c:${c.slug}`}
                  href={`/c/${c.slug}`}
                  className="flex items-center gap-3 px-3.5 py-2 transition-colors hover:bg-brown-light/40"
                >
                  <ClanCrest slug={c.slug} name={c.name} logoUrl={c.logoUrl ?? null} size={22} rounded="rounded-md" />
                  <span className="min-w-0 flex-1 truncate text-[13.5px]">{c.name}</span>
                </ClanLink>
              ))}
              {!none && (outside.hit || outside.looking) && <Group label="Hiscores" border />}
              <HiscoresResult {...outside} none={none ? 'No player or clan by that name on Anvil or the hiscores.' : null} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Group({ label, border = false }: { label: string; border?: boolean }) {
  return (
    <p
      className={`m-0 px-3.5 pb-1 pt-2.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted ${
        border ? 'border-t border-card-border-soft' : ''
      }`}
    >
      {label}
    </p>
  );
}
