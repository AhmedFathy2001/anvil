/**
 * Interfaces a streamer keeps from viewers (stripped on the server before a live batch is kept) or a
 * viewer chooses not to see (left out when the interface is drawn). Private messages never reach a
 * replay at all (the recorder drops them), nor does a world number while World Hider is on.
 */

/** The interface groups each choice covers. */
export const HIDE_CHOICES = {
  chat: { label: 'Chat box', groups: [162] },
  social: { label: 'Friends and clan lists', groups: [7, 429, 432, 701, 702, 707] },
  bank: { label: 'Bank', groups: [12, 15, 192] },
  trade: { label: 'Trades and the Grand Exchange', groups: [334, 335, 336, 465, 467] },
} as const;

export type HideChoice = keyof typeof HIDE_CHOICES;
export const HIDE_KEYS = Object.keys(HIDE_CHOICES) as HideChoice[];

/** Only known choices, each once. */
export function normalizeHide(v: unknown): HideChoice[] {
  if (!Array.isArray(v)) return [];
  return HIDE_KEYS.filter((k) => v.includes(k));
}

/** The groups a set of choices covers. */
export function hiddenGroups(choices: readonly HideChoice[]): Set<number> {
  const out = new Set<number>();
  for (const c of choices) for (const g of HIDE_CHOICES[c].groups) out.add(g);
  return out;
}

/** A HUD state without the hidden interfaces: gone from the groups drawn and from the drawing order. */
export function withoutGroups<S extends { side: ReadonlyMap<number, unknown>; ui: { order: readonly number[] } | null; chat?: readonly unknown[] }>(state: S, hide: ReadonlySet<number>): S {
  if (!hide.size) return state;
  const side = new Map([...state.side].filter(([g]) => !hide.has(g)));
  const out = { ...state, side, ui: state.ui ? { ...state.ui, order: state.ui.order.filter((g) => !hide.has(g)) } : null };
  // The chat box hidden: the chat lines drawn without a recorded chat box go too.
  if (hide.has(162) && state.chat) out.chat = [];
  return out;
}

/**
 * Strips hidden interfaces from a replay's frames in place (a live batch on the server): each `w<group>`
 * becomes an empty list (the recorder's "closed", so a viewer's interface drops what it showed), and
 * the per-frame interface changes (`wf`) lose theirs. Returns whether anything changed.
 */
export function stripGroups(frames: unknown[], hide: ReadonlySet<number>): boolean {
  if (!hide.size) return false;
  let changed = false;
  const strip = (u: Record<string, unknown>, close: boolean) => {
    for (const k of Object.keys(u)) {
      const m = /^w(\d+)$/.exec(k);
      if (!m || !hide.has(Number(m[1]))) continue;
      if (close) {
        if (Array.isArray(u[k]) && !(u[k] as unknown[]).length) continue;
        u[k] = [];
      } else delete u[k];
      changed = true;
    }
  };
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const u = f[5];
    if (!u || typeof u !== 'object' || Array.isArray(u)) continue;
    const d = u as Record<string, unknown>;
    strip(d, true);
    if (Array.isArray(d.wf))
      for (const e of d.wf as unknown[]) {
        const c = Array.isArray(e) ? e[1] : null;
        if (c && typeof c === 'object' && !Array.isArray(c)) strip(c as Record<string, unknown>, false);
      }
  }
  return changed;
}
