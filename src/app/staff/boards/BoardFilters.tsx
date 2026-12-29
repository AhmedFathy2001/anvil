'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import Input from '@/components/Input';
import Select from '@/components/Select';
import { BOARD_STATUSES, BOARD_STATUS_LABEL, type BoardStatus } from '@/lib/staffBoardsRules';

/** Search for /staff/boards, with clan and status on the clan boards tab, kept in the URL so a filtered view is a link. */
export default function BoardFilters({ clans, counts }: { clans?: { id: number; name: string }[]; counts?: Record<BoardStatus, number> }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const first = useRef(true);

  const go = (next: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const k of ['tab', 'q', 'clan', 'status']) {
      const v = k in next ? next[k] : params.get(k);
      if (v) p.set(k, v);
    }
    const qs = p.toString();
    router.replace(`${path}${qs ? `?${qs}` : ''}`, { scroll: false });
  };

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => go({ q: q.trim() }), 350);
    return () => clearTimeout(t);
    // Only the typed text drives this; `go` reads the latest params itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const all = counts ? BOARD_STATUSES.reduce((s, k) => s + counts[k], 0) : 0;
  const comps = params.get('tab') === 'competitions';
  const what = comps ? 'Search a competition, clan, skill or boss' : clans ? 'Search a board or clan' : 'Search a character or board';
  const filtered = !!(params.get('q') || params.get('clan') || params.get('status'));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={what} className="min-w-[14rem] flex-1" aria-label={what} />
      {clans && <Select
        value={params.get('clan') ?? ''}
        onChange={(v) => go({ clan: v })}
        options={[{ value: '', label: 'Every clan' }, ...clans.map((c) => ({ value: String(c.id), label: c.name }))]}
        ariaLabel="Clan"
        searchable
        className="w-56"
      />}
      {counts && <Select
        value={params.get('status') ?? ''}
        onChange={(v) => go({ status: v })}
        options={[
          { value: '', label: `Any status (${all})` },
          ...BOARD_STATUSES.filter((s) => !comps || s !== 'draft').map((s) => ({ value: s, label: `${BOARD_STATUS_LABEL[s]} (${counts[s]})` })),
        ]}
        ariaLabel="Status"
        className="w-48"
      />}
      {filtered && (
        <button
          type="button"
          onClick={() => {
            setQ('');
            go({ q: '', clan: '', status: '' });
          }}
          className="min-h-10 px-2 text-sm text-text-muted hover:text-gold"
        >
          Clear
        </button>
      )}
    </div>
  );
}
