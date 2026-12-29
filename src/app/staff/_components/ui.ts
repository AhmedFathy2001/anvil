// The controls the clan and person staff pages share, so their buttons are one size and one look.

export const BTN = 'inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg border border-card-border px-3 text-sm text-gray-200 transition-colors hover:border-gold/50 hover:text-gold disabled:opacity-40 disabled:hover:border-card-border disabled:hover:text-gray-200';
export const BTN_GOLD = 'inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg bg-gold px-3 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-40';
export const BTN_RED = 'inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg border border-red-500/50 px-3 text-sm text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-40';
export const CARD = 'min-w-0 rounded-xl border border-card-border bg-card-bg p-4 sm:p-5';

/** Send JSON to a staff route; the answer's own words when it says no. */
export async function send(url: string, method: string, body?: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return res.ok ? { ok: true, data } : { ok: false, error: typeof data.error === 'string' ? data.error : `That did not work (${res.status}).` };
  } catch {
    return { ok: false, error: 'Could not reach the server.' };
  }
}
