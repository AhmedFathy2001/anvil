// Views of watch pages: the rules (lib/contentViews keeps them). No database, no `@/` imports, so tests
// read it bare.
//
// WHAT COUNTS. One view per viewer per item per UTC day. A signed-in viewer is their user id; anyone else
// is a hash of their network (the /24 of an IPv4 address, the /64 of an IPv6 one) under a salt derived
// fresh for each day from a server secret, so no address is stored and Tuesday's hash can't be matched to
// Monday's. The browser name is left out on purpose: it is the caller's to change, so keying on it would let
// one machine count again and again by rotating it. One network is one anonymous view per item per day;
// people signed in behind the same network each count, by user id. The owner opening
// their own item never counts, nor a crawler, nor a page left open for less than VIEW_MIN_WATCH_MS.
//
// WHO MAY COUNT. A watch page that has already decided this viewer may watch the item hands its browser a
// short-lived signed ticket (signViewToken) naming the item and its owner. The browser posts it back after
// a few seconds of the page being watched (components/ViewCounter); the route checks the signature and
// the rules here, so it never re-asks who may see what, and nobody can count a view of an item they
// were never shown.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';

import { VIEW_MIN_WATCH_MS } from './contentViewLabels.ts';

export { VIEW_MIN_WATCH_MS, compactCount, viewsLabel, watchingShort } from './contentViewLabels.ts';

export const VIEW_KINDS = ['clip', 'recording', 'live'] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];
export const isViewKind = (v: unknown): v is ViewKind => typeof v === 'string' && (VIEW_KINDS as readonly string[]).includes(v);

/** A ticket works this long after the page was drawn (a long replay left open still counts once). */
export const VIEW_TOKEN_TTL_MS = 12 * 60 * 60_000;
/** View posts a minute per address: a page sends one, a busy household a few. */
export const VIEW_POSTS_PER_MIN = 30;

/** The UTC day of `ms`, 'YYYY-MM-DD'. */
export function viewDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The UTC day `days` before the day of `ms`. */
export function dayBefore(ms: number, days: number): string {
  return viewDay(ms - days * 86_400_000);
}

export interface ViewTicket {
  kind: ViewKind;
  id: number;
  /** The item's owner (users.id): their own views are not counted. Null when it has none to name. */
  owner: number | null;
  /** Good until (epoch ms). */
  exp: number;
}

const b64url = (s: string) => Buffer.from(s).toString('base64url');
const mac = (secret: string, body: string) => createHmac('sha256', `${secret}:content-views`).update(body).digest('base64url');

/** A ticket for one item, signed with the server's secret. */
export function signViewToken(secret: string, t: ViewTicket): string {
  const body = b64url(JSON.stringify([t.kind, t.id, t.owner, t.exp]));
  return `${body}.${mac(secret, body)}`;
}

/** The ticket, when the signature holds and it hasn't run out; null for anything else. */
export function readViewToken(secret: string, token: unknown, now: number): ViewTicket | null {
  if (typeof token !== 'string' || token.length > 300) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [kind, id, owner, exp] = raw as unknown[];
  if (!isViewKind(kind) || !Number.isInteger(id) || (id as number) <= 0) return null;
  if (owner !== null && !Number.isInteger(owner)) return null;
  if (typeof exp !== 'number' || exp < now) return null;
  return { kind, id: id as number, owner: owner as number | null, exp };
}

/**
 * The network an address belongs to, for counting: the /24 of IPv4 (IPv4-mapped IPv6 included), the /64 of
 * IPv6. Anything unreadable is one shared bucket, so a junk header can't mint fresh viewers.
 */
export function ipBucket(ip: string): string {
  const raw = (ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(raw);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  if (isIPv6(raw)) {
    const [head, tail = ''] = raw.split('::');
    const left = head ? head.split(':') : [];
    const right = raw.includes('::') && tail ? tail.split(':') : [];
    const groups = raw.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
    return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
  }
  return 'unknown';
}

/**
 * Who this viewer is for today's count: 'u<id>' signed in; otherwise 'a' + a hash of their network
 * (ipBucket) under today's salt (derived from the secret and the day, never stored). Not the browser name.
 */
export function viewerKey(v: { userId: number | null; ip: string; day: string; secret: string }): string {
  if (v.userId != null) return `u${v.userId}`;
  const salt = createHmac('sha256', `${v.secret}:view-salt`).update(v.day).digest();
  return `a${createHash('sha256').update(salt).update(ipBucket(v.ip)).digest('base64url').slice(0, 32)}`;
}

/** Crawlers, link unfurlers, scripts and headless browsers: not viewers. No browser name at all is one too. */
export function isBotAgent(ua: string | null | undefined): boolean {
  if (!ua || ua.length < 20) return true;
  return /bot|crawl|spider|slurp|preview|unfurl|embed|facebookexternalhit|headless|lighthouse|python|curl|wget|httpclient|java\/|go-http|node-fetch|axios|okhttp|phantom|puppeteer|playwright|selenium/i.test(
    ua,
  );
}

/** Whether this view is one to count: not the owner's own, not a bot, the page watched long enough. */
export function viewCounts(v: { ticket: ViewTicket; userId: number | null; ua: string | null; watchedMs: number }): boolean {
  if (v.ticket.owner != null && v.userId === v.ticket.owner) return false;
  if (isBotAgent(v.ua)) return false;
  return Number.isFinite(v.watchedMs) && v.watchedMs >= VIEW_MIN_WATCH_MS;
}
