'use client';

import { useEffect, useRef, useState } from 'react';
import AccountTypePicker from '@/components/AccountTypePicker';
import HiscoresResult from '@/components/HiscoresResult';
import Input from '@/components/Input';
import PlayerHitRow, { type PlayerHit } from '@/components/PlayerHitRow';
import { sameTypedName, useHiscoresLookup } from '@/components/useHiscoresLookup';
import { noPlayerLine, type SearchType } from '@/lib/searchTypes';

/**
 * Find a character by name.
 *
 * The one primitive a profile page needs and could not be reached by: before this you got to /p/ by
 * placing in a top-25 table or by already knowing the URL. The same rule the page itself enforces:
 * a platform-banned owner's characters are left out.
 *
 * Debounced rather than searched per keystroke, and it asks for nothing under two characters: the
 * answer to "a" is most of the platform, which is not an answer.
 */
export default function PlayerSearch({ placeholder = 'Look up a character…' }: { placeholder?: string }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlayerHit[] | null>(null);
  const [type, setType] = useState<SearchType | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const term = q.trim();
  // Anvil first, then the hiscores for a name nobody here has.
  const missing = hits !== null && !loading && term.length <= 12 && !hits.some((h) => sameTypedName(h.rsn, term));
  const outside = useHiscoresLookup(missing ? term : null, type);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits(null);
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/players/search?q=${encodeURIComponent(term)}${type ? `&type=${type}` : ''}`);
        const data = await res.json().catch(() => ({ results: [] }));
        // A slower earlier request must not overwrite a newer answer.
        if (mine === seq.current) setHits(data.results ?? []);
      } catch {
        if (mine === seq.current) setHits([]);
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [q, type]);

  return (
    <div className="relative flex flex-col gap-2 sm:flex-row">
      <AccountTypePicker value={type} onChange={setType} className="sm:w-[190px]" />
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        aria-label="Look up a character by name"
        className="sm:w-72"
      />

      {hits !== null && (
        <div className="absolute right-0 top-full z-20 mt-1.5 w-full overflow-hidden rounded-xl border border-card-border bg-card-bg shadow-lg sm:w-72">
          {hits.length === 0 && loading && <p className="px-3.5 py-2.5 text-[12.5px] text-text-muted">Looking…</p>}
          {hits.map((h) => (
            <PlayerHitRow key={h.rsn} hit={h} xp />
          ))}
          {!loading && <HiscoresResult {...outside} none={hits.length === 0 ? noPlayerLine(type) : null} />}
        </div>
      )}
    </div>
  );
}
