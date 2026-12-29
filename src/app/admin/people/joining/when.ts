/** "2h", "5d": how long, for a narrow column. `now` comes from the server, so both renders agree. */
export function ago(iso: string | null, now: number): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((now - t) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

/** "just now", "5 minutes ago", "yesterday", "12 days ago". */
export function agoWords(iso: string | number | null, now: number): string {
  const t = typeof iso === 'number' ? iso : iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return 'some time ago';
  const m = Math.floor((now - t) / 60_000);
  const n = (v: number, w: string) => `${v} ${w}${v === 1 ? '' : 's'} ago`;
  if (m < 2) return 'just now';
  if (m < 60) return n(m, 'minute');
  if (m < 1440) return n(Math.floor(m / 60), 'hour');
  const d = Math.floor(m / 1440);
  return d === 1 ? 'yesterday' : n(d, 'day');
}

/** "6 January", the same on the server and in the browser. */
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** "1 year 4 months", "3 months", "12 days". */
export function span(fromIso: string, toIso: string): string {
  const days = Math.max(0, Math.floor((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000));
  const p = (v: number, w: string) => `${v} ${w}${v === 1 ? '' : 's'}`;
  if (days < 31) return p(days, 'day');
  const months = Math.floor(days / 30.44);
  const y = Math.floor(months / 12);
  return [y ? p(y, 'year') : '', months % 12 ? p(months % 12, 'month') : ''].filter(Boolean).join(' ');
}
