import crypto from 'crypto';
import { PATH_HEADERS } from '@/lib/requestHeaderProof';
import { log } from '@/lib/logger';

/**
 * The config a plugin was just sent, kept a few seconds for its /api/plugin/rules call.
 *
 * The plugin asks for its config and then its rules, and rules is built from that same config (it runs
 * the config route in-process, lib/pluginFacts/load). In a week of access logs (2026-11-29 to 12-06)
 * 714,520 of 714,579 rules calls came within 10 s after a config call from the same player (median
 * 0.3 s), so every rules call rebuilt a config that had just been built: half of all config builds.
 *
 * Only rules reads this. A direct config call always builds fresh and then stores what it sent, so a
 * player who changes something and refetches their config sees the change, and the rules call right
 * after it gets that same fresh build.
 *
 * The key is every request header but the ones that differ between two requests from the same plugin
 * and that config never reads (the path middleware stamps, per-request ids, If-None-Match). A header
 * that is not on that list but differs anyway only makes the lookup miss, and rules builds as before.
 * The site routes a plugin's requests to one process by its token (Caddy `lb_policy header
 * Authorization`), so both calls reach the same process.
 */
// Half the pairs are 0.3 s apart; short, so a change between the two calls has little room.
const MAX_AGE_MS = 5_000;
const MAX_ENTRIES = 5_000;

const IGNORED = new Set<string>([
  ...PATH_HEADERS,
  'if-none-match',
  'x-anvil-inm',
  // Bunny's own per-request headers, and its edge address (cf-connecting-ip on that path).
  'via',
  'cf-connecting-ip',
  'cf-ray',
  'cf-warp-tag-id',
  'cdn-loop',
  'x-request-id',
  'traceparent',
  'tracestate',
  'content-length',
  'connection',
  'accept-encoding',
]);

type Entry = { at: number; text: string };
const recent = new Map<string, Entry>();
let hits = 0;
let misses = 0;
let lastReport = Date.now();

function keyOf(request: Request): string {
  const parts: string[] = [];
  request.headers.forEach((value, name) => {
    if (!IGNORED.has(name) && !name.startsWith('cdn-')) parts.push(`${name}:${value}`);
  });
  parts.sort();
  return crypto.createHash('sha1').update(parts.join('\n')).digest('base64');
}

/** Called by the config route with the full 200 body it built for this request. */
export function rememberConfig(request: Request, text: string, now = Date.now()): void {
  const key = keyOf(request);
  recent.delete(key);
  recent.set(key, { at: now, text });
  // Oldest first (insertion order): drop what is past its age, then anything over the cap.
  for (const [k, e] of recent) {
    if (recent.size <= MAX_ENTRIES && now - e.at < MAX_AGE_MS) break;
    recent.delete(k);
  }
}

/** The body config sent this caller in the last few seconds, or null. For rules only. */
export function recentConfig(request: Request, now = Date.now()): string | null {
  const e = recent.get(keyOf(request));
  const fresh = e && now - e.at < MAX_AGE_MS ? e.text : null;
  if (fresh) hits++;
  else misses++;
  if (now - lastReport > 5 * 60_000) {
    log.info('plugin-config.recent', { hits, misses, entries: recent.size });
    hits = 0;
    misses = 0;
    lastReport = now;
  }
  return fresh;
}

/** Tests only. */
export function forgetRecentConfigs(): void {
  recent.clear();
}
