// Your studio's bulk edit (components/watch/StudioContent): which actions, on which items, and the shape
// of what comes back. Pure: lib/studioBulk runs each item through the same checks as its own route.

export const BULK_MAX = 50;

export const BULK_KINDS = ['clip', 'recording'] as const;
export type BulkKind = (typeof BULK_KINDS)[number];

/** Who may watch, for a recording (its own route: PATCH /api/replays/sessions/:id/visibility). A clan needs a clan pick, so it stays on the recording's own page. */
export const BULK_VISIBILITIES = ['private', 'public', 'link'] as const;
export type BulkVisibility = (typeof BULK_VISIBILITIES)[number];

export type BulkAction = { type: 'hide' } | { type: 'show' } | { type: 'delete' } | { type: 'visibility'; visibility: BulkVisibility };
export interface BulkItem {
  kind: BulkKind;
  id: number;
}

/** What happened to one item: done, skipped (not theirs, not there, or the action doesn't apply to it), or failed (try again). */
export type BulkResult = 'done' | 'skipped' | 'failed';
export interface BulkOutcome extends BulkItem {
  result: BulkResult;
}

export type BulkRead = { ok: true; action: BulkAction; items: BulkItem[] } | { ok: false; error: string };

/** The request body, checked: a known action, at most BULK_MAX distinct items of known kinds with whole-number ids. */
export function readBulk(body: unknown): BulkRead {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Pick what to do.' };
  const b = body as { action?: unknown; visibility?: unknown; items?: unknown };
  let action: BulkAction;
  if (b.action === 'hide' || b.action === 'show' || b.action === 'delete') action = { type: b.action };
  else if (b.action === 'visibility' && (BULK_VISIBILITIES as readonly unknown[]).includes(b.visibility)) action = { type: 'visibility', visibility: b.visibility as BulkVisibility };
  else return { ok: false, error: 'Pick what to do.' };
  if (!Array.isArray(b.items) || b.items.length === 0) return { ok: false, error: 'Pick something first.' };
  if (b.items.length > BULK_MAX) return { ok: false, error: `Pick ${BULK_MAX} or fewer at a time.` };
  const seen = new Set<string>();
  const items: BulkItem[] = [];
  for (const raw of b.items) {
    const it = raw as { kind?: unknown; id?: unknown } | null;
    if (!it || !(BULK_KINDS as readonly unknown[]).includes(it.kind) || typeof it.id !== 'number' || !Number.isInteger(it.id) || it.id <= 0 || it.id > 2_147_483_647) {
      return { ok: false, error: 'Something picked isn’t valid.' };
    }
    const k = `${it.kind}:${it.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    items.push({ kind: it.kind as BulkKind, id: it.id });
  }
  return { ok: true, action, items };
}

/** "3 done, 1 skipped" for the line under the bar; nothing done and nothing skipped reads as a failure. */
export function bulkSummary(out: readonly { result: BulkResult }[]): string {
  const n = (r: BulkResult) => out.filter((o) => o.result === r).length;
  const parts = [n('done') && `${n('done')} done`, n('skipped') && `${n('skipped')} skipped`, n('failed') && `${n('failed')} didn’t work, try again`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Nothing changed.';
}

/** Your content's tabs: which kinds of rows each shows. */
export const STUDIO_TABS = [
  { id: 'all', label: 'All' },
  { id: 'streams', label: 'Streams' },
  { id: 'recordings', label: 'Recordings' },
  { id: 'clips', label: 'Clips' },
  { id: 'clipped', label: 'Clipped by you' },
] as const;
export type StudioTab = (typeof STUDIO_TABS)[number]['id'];
export const readStudioTab = (v: unknown): StudioTab => STUDIO_TABS.find((t) => t.id === v)?.id ?? 'all';

/** Case-blind "does this row match the search box" over its words. Empty search matches all. */
export function matchesSearch(q: string, ...words: (string | null | undefined)[]): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return words.some((w) => (w ?? '').toLowerCase().includes(needle));
}
