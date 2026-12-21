'use client';

import { useEffect, useRef, useState } from 'react';

import Input from '@/components/Input';
import Select from '@/components/Select';
import { ClipFigure } from '@/components/ClipCard';
import type { FeedClip } from '@/lib/clipFeed';
import { PROFILE_CLIP_FILTERS } from '@/lib/clipFeedRules';

const KIND_CHIPS = [{ value: '', label: 'All' }, ...PROFILE_CLIP_FILTERS.map((f) => ({ value: f.value, label: f.label }))];
const SORT_OPTIONS = [
  { value: 'latest', label: 'Latest' },
  { value: 'popular', label: 'Most viewed' },
];

/**
 * The profile's Clips tab, a channel page: pinned clips on top, then every clip in a grid with a
 * Latest or Most viewed sort, a search over the captions and a kind filter. Fetched when it opens
 * (/api/profile-clips), a page at a time. Each card is a still; the clip opens on a press.
 */
export default function ProfileClipsTab({ accountId, clanId }: { accountId: number; clanId?: number }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState('latest');
  const [clips, setClips] = useState<FeedClip[]>([]);
  const [pinned, setPinned] = useState<FeedClip[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // Answers that arrive after a newer search started are dropped.
  const asked = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = async (before: string | null) => {
    const id = ++asked.current;
    setLoading(true);
    setFailed(false);
    const params = new URLSearchParams({ account: String(accountId) });
    if (clanId != null) params.set('clan', String(clanId));
    if (debounced.length >= 2) params.set('q', debounced);
    if (kind) params.set('kind', kind);
    if (sort === 'popular') params.set('sort', 'popular');
    if (before) params.set('before', before);
    try {
      const res = await fetch(`/api/profile-clips?${params}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { clips: FeedClip[]; next: string | null; pinned?: FeedClip[] };
      if (id !== asked.current) return;
      setClips((cur) => (before ? [...cur, ...body.clips] : body.clips));
      if (!before) setPinned(body.pinned ?? []);
      setNext(body.next);
    } catch {
      if (id === asked.current) setFailed(true);
    } finally {
      if (id === asked.current) setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a fresh first page whenever the search or filter changes
    void load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load reads these same values
  }, [debounced, kind, sort, accountId, clanId]);

  const filtered = debounced.length >= 2 || kind !== '';
  // Pins ride on top (only on the plain list); the grid below doesn't repeat them.
  const pinIds = new Set(pinned.map((c) => c.id));
  const top = filtered ? [] : pinned;
  const rest = filtered ? clips : clips.filter((c) => !pinIds.has(c.id));
  const shownClips = [...top, ...rest];
  const onGone = (id: number) => {
    setClips((cur) => cur.filter((x) => x.id !== id));
    setPinned((cur) => cur.filter((x) => x.id !== id));
  };
  const card = (c: FeedClip) => <ClipFigure key={`${c.id}-${c.pinned ? 1 : 0}`} clip={c} look="profile" onPinChange={() => void load(null)} onGone={onGone} />;
  return (
    <section>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <div className="sm:flex-1">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clips (a boss, an item, a skill)" aria-label="Search clips" maxLength={60} />
        </div>
      </div>
      <div role="group" aria-label="Kind of clip" className="-mx-1 mb-5 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
        {KIND_CHIPS.map((k) => (
          <button
            key={k.value}
            type="button"
            aria-pressed={kind === k.value}
            onClick={() => setKind(k.value)}
            className={`h-8 shrink-0 rounded-full border px-3 text-[13px] font-semibold transition-colors ${
              kind === k.value ? 'border-gold bg-gold/15 text-gold-light' : 'border-card-border bg-card-bg text-text-muted hover:border-gold/40 hover:text-foreground'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      {top.length > 0 && (
        <div aria-label="Pinned" className="mb-8">
          <h3 className="mb-3 flex items-center gap-2 text-[15px] font-bold text-foreground">
            <span className="h-[18px] w-1 rounded-sm bg-gold" aria-hidden />
            Pinned
          </h3>
          <div className={`grid items-start gap-4 ${top.length > 1 ? 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : 'sm:max-w-xl'}`}>
            {card(top[0])}
            {top.length > 1 && <div className="grid min-w-0 content-start gap-4 sm:grid-cols-2 lg:grid-cols-1">{top.slice(1).map(card)}</div>}
          </div>
        </div>
      )}

      {(rest.length > 0 || top.length > 0) && (
        <div className="mb-3 flex items-center gap-2">
          <span className="h-[18px] w-1 rounded-sm bg-gold" aria-hidden />
          <h3 className="text-[15px] font-bold text-foreground">{filtered ? 'Results' : 'All clips'}</h3>
          <div className="ml-auto w-40">
            <Select value={sort} onChange={setSort} options={SORT_OPTIONS} ariaLabel="Sort clips" />
          </div>
        </div>
      )}
      {rest.length > 0 && <div className="grid grid-cols-1 gap-4 min-[560px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{rest.map(card)}</div>}

      {!loading && !failed && shownClips.length === 0 && (
        <div className="rounded-xl border border-dashed border-card-border p-8 text-center text-sm text-text-muted">
          {filtered ? 'No clips match that.' : 'No clips to show.'}
        </div>
      )}
      {failed && (
        <div className="rounded-xl border border-dashed border-card-border p-8 text-center text-sm text-text-muted">
          Couldn&rsquo;t load clips.{' '}
          <button type="button" className="text-gold hover:text-gold-light" onClick={() => void load(null)}>
            Try again
          </button>
        </div>
      )}
      {loading && <p className="mt-4 text-center text-sm text-text-muted">Loading clips…</p>}
      {!loading && next && (
        <div className="mt-5 text-center">
          <button
            type="button"
            onClick={() => void load(next)}
            className="rounded-lg border border-card-border px-4 py-2 text-sm text-text-muted hover:border-gold/50 hover:text-foreground"
          >
            Load more
          </button>
        </div>
      )}
    </section>
  );
}
