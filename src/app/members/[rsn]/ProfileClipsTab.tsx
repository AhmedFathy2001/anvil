'use client';

import { useEffect, useRef, useState } from 'react';

import Input from '@/components/Input';
import Select from '@/components/Select';
import { ClipFigure } from '@/components/ClipCard';
import type { FeedClip } from '@/lib/clipFeed';
import { PROFILE_CLIP_FILTERS } from '@/lib/clipFeedRules';

const KIND_OPTIONS = [{ value: '', label: 'All clips' }, ...PROFILE_CLIP_FILTERS.map((f) => ({ value: f.value, label: f.label }))];

/**
 * The profile's Clips tab: fetched when it opens (/api/profile-clips), a page at a time, with a
 * search over the captions and a kind filter. Each card is a still; the video loads on a press.
 */
export default function ProfileClipsTab({ accountId, clanId }: { accountId: number; clanId?: number }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [kind, setKind] = useState('');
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
  }, [debounced, kind, accountId, clanId]);

  const filtered = debounced.length >= 2 || kind !== '';
  // Pins first (only on the plain list), then the rest newest first without repeating them.
  const pinIds = new Set(pinned.map((c) => c.id));
  const shownClips = filtered ? clips : [...pinned, ...clips.filter((c) => !pinIds.has(c.id))];
  return (
    <section>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="sm:flex-1">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clips (a boss, an item, a skill)" aria-label="Search clips" maxLength={60} />
        </div>
        <div className="sm:w-64">
          <Select value={kind} onChange={setKind} options={KIND_OPTIONS} ariaLabel="Kind of clip" />
        </div>
      </div>

      {shownClips.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shownClips.map((c, i) => {
            // The newest clip leads, twice the size, while the list is unfiltered.
            const lead = i === 0 && !filtered && shownClips.length >= 3;
            return (
              <div key={`${c.id}-${c.pinned ? 1 : 0}`} className={lead ? 'sm:col-span-2 lg:row-span-2' : ''}>
                <ClipFigure
                  clip={c}
                  look="profile"
                  featured={lead}
                  onPinChange={() => void load(null)}
                  onGone={(id) => {
                    setClips((cur) => cur.filter((x) => x.id !== id));
                    setPinned((cur) => cur.filter((x) => x.id !== id));
                  }}
                />
              </div>
            );
          })}
        </div>
      )}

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
