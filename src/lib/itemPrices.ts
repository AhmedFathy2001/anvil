// Grand Exchange prices, for saying what a collection log is worth.
//
// Rarity answers "how unlikely was that"; value answers "what is it". They rank very differently —
// a 1-in-13,107 mutagen and a twisted bow are not close in either direction — and a clan argues
// about both, so the profile offers both.
//
// From the wiki's own price API, the same family as the item mapping we already read. Cached for
// hours because the numbers barely move on the scale a profile cares about, and NEVER fatal: a
// price fetch that fails simply means the value view has nothing to show, while everything else on
// the page carries on.

const LATEST_URL = 'https://prices.runescape.wiki/api/v1/osrs/latest';
const DAY_URL = 'https://prices.runescape.wiki/api/v1/osrs/24h';
const USER_AGENT = 'anvil-clan-site (collection log value)';

/** Prices move slowly next to how often a profile is opened; an hour of staleness is invisible. */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** The day's averages judge a live price, so they are kept fresher than the prices themselves. */
const DAY_TTL_MS = 60 * 60 * 1000;

/** Don't retry a failing API on every page render — a clan site shouldn't hammer the wiki. */
const FAILURE_BACKOFF_MS = 10 * 60 * 1000;

let cache: Map<number, number> | null = null;
let cachedAt = 0;
let failedAt = 0;
let inFlight: Promise<Map<number, number>> | null = null;

interface DayEntry {
  avgHighPrice?: number | null;
  highPriceVolume?: number | null;
  avgLowPrice?: number | null;
  lowPriceVolume?: number | null;
}

/** Fewer trades than this in a day say nothing about what an item is worth: its price is left alone. */
const DAY_MIN_TRADES = 50;
/** A price this many times the day's average is one odd trade, not the going price. */
const ODD_PRICE_TIMES = 3;

/** What an item changed hands for over the day, every trade counted; null when too few did. */
export function dayAverage(e: DayEntry): number | null {
  const hv = e.avgHighPrice ? (e.highPriceVolume ?? 0) : 0;
  const lv = e.avgLowPrice ? (e.lowPriceVolume ?? 0) : 0;
  if (hv + lv < DAY_MIN_TRADES) return null;
  return Math.max(1, Math.round(((e.avgHighPrice ?? 0) * hv + (e.avgLowPrice ?? 0) * lv) / (hv + lv)));
}

/**
 * A price for one item with an odd trade taken out. One player paying 980,000 for a burnt bone (382 gp)
 * moves the latest price, and the game client's with it, to 490,191 each: a pile of seven then posts as a
 * 3.4m drop. Only ever lowers a price, and only for an item traded often enough to know better.
 */
export function steadyPrice(unit: number, day: number | null | undefined): number {
  return day != null && unit > day * ODD_PRICE_TIMES ? day : unit;
}

/** The same for a stack's total, as the plugin sends it. */
export function steadyValue(value: number, qty: number, day: number | null | undefined): number {
  const unit = value / Math.max(1, qty);
  const steady = steadyPrice(unit, day);
  return steady === unit ? value : Math.round(steady * Math.max(1, qty));
}

let dayCache: Map<number, number> = new Map();
let dayAt = 0;
let dayFailedAt = 0;
let dayInFlight: Promise<Map<number, number>> | null = null;

/** Item id to the day's average, for items traded enough. Never fatal: no answer means no price is changed. */
export async function getDayAverages(): Promise<Map<number, number>> {
  const now = Date.now();
  if (now - dayAt < DAY_TTL_MS || now - dayFailedAt < FAILURE_BACKOFF_MS) return dayCache;
  dayInFlight ??= (async () => {
    try {
      const res = await fetch(DAY_URL, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { data?: Record<string, DayEntry> };
      const next = new Map<number, number>();
      for (const [id, entry] of Object.entries(body.data ?? {})) {
        const avg = dayAverage(entry);
        if (avg != null) next.set(Number(id), avg);
      }
      dayCache = next;
      dayAt = Date.now();
    } catch {
      dayFailedAt = Date.now();
    } finally {
      dayInFlight = null;
    }
    return dayCache;
  })();
  return dayInFlight;
}

interface LatestEntry {
  high?: number | null;
  low?: number | null;
}

/**
 * Item id → gp, as a mid of the latest buy and sell.
 *
 * The mid rather than either side: an instant-buy price flatters a log and an instant-sell one
 * undersells it, and the number people quote to each other sits between them. Untradeable items —
 * pets, most raid uniques' cosmetics, quest rewards — never appear in the feed and so have no value
 * here, which is the honest answer rather than a zero.
 */
export async function getItemPrices(): Promise<Map<number, number>> {
  const now = Date.now();
  if (cache && now - cachedAt < CACHE_TTL_MS) return cache;
  if (now - failedAt < FAILURE_BACKOFF_MS) return cache ?? new Map();
  // Several profile renders at once should make one request, not one each.
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const [res, days] = await Promise.all([fetch(LATEST_URL, { headers: { 'User-Agent': USER_AGENT } }), getDayAverages()]);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { data?: Record<string, LatestEntry> };
      const prices = new Map<number, number>();
      for (const [idStr, entry] of Object.entries(body.data ?? {})) {
        const id = parseInt(idStr, 10);
        if (!Number.isInteger(id)) continue;
        const high = typeof entry.high === 'number' ? entry.high : null;
        const low = typeof entry.low === 'number' ? entry.low : null;
        const mid = high != null && low != null ? Math.round((high + low) / 2) : (high ?? low);
        if (mid != null && mid > 0) prices.set(id, steadyPrice(mid, days.get(id)));
      }
      cache = prices;
      cachedAt = Date.now();
      failedAt = 0;
      return prices;
    } catch {
      // Keep whatever we had; a profile with slightly stale prices beats one that fails to render.
      failedAt = Date.now();
      return cache ?? new Map<number, number>();
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

/** "1.4b" / "23.5m" / "812k" — the way a price is said out loud, not 1,412,983,004. */
export function formatGp(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(value >= 10_000_000_000 ? 0 : 1)}b`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}m`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(Math.round(value));
}
