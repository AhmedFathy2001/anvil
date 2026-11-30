'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import Input from '@/components/Input';
import Select from '@/components/Select';

/**
 * A search box (and optionally one Select) whose values live in the URL, for server-rendered staff
 * pages: the page re-renders from the query, so the filtered view is a link an operator can keep.
 * Typing is debounced; changing either control resets `page`.
 */
export default function UrlFilterBar({
  qParam = 'q',
  placeholder,
  select,
  keep = [],
}: {
  qParam?: string;
  placeholder: string;
  select?: { param: string; options: { value: string; label: string }[]; label: string };
  /** Other query keys to carry over (e.g. the tab a section lives on). */
  keep?: string[];
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get(qParam) ?? '');
  const first = useRef(true);

  const go = (next: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const k of [...keep, qParam, ...(select ? [select.param] : [])]) {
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
    const t = setTimeout(() => go({ [qParam]: q.trim() }), 350);
    return () => clearTimeout(t);
    // Only the typed text drives this; `go` reads the latest params itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="min-w-[14rem] flex-1" aria-label={placeholder} />
      {select && (
        <Select
          value={params.get(select.param) ?? select.options[0]?.value ?? ''}
          onChange={(v) => go({ [select.param]: v })}
          options={select.options}
          ariaLabel={select.label}
          className="w-56"
        />
      )}
    </div>
  );
}
