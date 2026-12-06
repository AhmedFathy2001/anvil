import { cache } from 'react';
import { scopedCache } from '@/lib/requestScope';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { and, eq, ne, or } from 'drizzle-orm';
import { db } from '@/db';
import { clans, retiredClanSlugs } from '@/db/schema';
import { apexDomain, normalizeHost, slugFromHost } from '@/lib/apexHost';
import { clanBasePath, type AddressKind } from '@/lib/clanScopedPaths';
import { provenClan } from '@/lib/requestHeaderProof';
import { runningPlanTrial } from '@/lib/planTrials';
import { effectiveMemberCap, effectivePlanId } from '@/lib/planTrialRules';

// Which clan is this request for?
//
// Resolved from the Host header — but the header is never TRUSTED, only ever used as a lookup key
// against a closed set. That distinction is the whole security argument, and it is worth spelling out
// because lib/request-origin refuses to read Host at all, for good reasons:
//
//   Host-header injection / open redirect happen when a header VALUE flows into a URL the server
//   builds or a decision it makes. Here an attacker-supplied Host either matches a row in `clans` or
//   it does not. If it matches, the attacker named a real clan and got that clan's public site — no
//   more than typing the address. If it does not, resolution returns null and the caller 404s. There
//   is no fallback, no "first clan", no wildcard. And every absolute URL is built from the RESOLVED
//   ROW's stored host, never from the header, so the original property still holds.
//
// The apex host has no clan. It serves the directory, global player profiles and /staff, so a null
// resolution is a legitimate state there, not an error.
//
// Runs as a server-side helper rather than in middleware because middleware is edge and cannot reach
// the database. React's `cache` makes it once-per-request, so the dozens of call sites that need the
// clan share one query.

export interface ClanContext {
  id: number;
  slug: string;
  name: string;
  inGameName: string | null;
  status: string;
  /** Hidden by Anvil's staff, over the clan's own choices (clans.platform_hidden). */
  platformHidden: boolean;
  /**
   * The plan IN FORCE: what the clan pays for, or its running Anvil trial's tier when that is higher
   * (lib/planTrials). Every capability and limit check reads this. `paidPlan` is `clans.plan` itself,
   * for the pages that say what is being paid for.
   */
  plan: string;
  paidPlan: string;
  /** The member cap in force (the trial tier's while one runs). */
  memberCap: number | null;
  customDomain: string | null;
  /** The clan's own image, or null for the generated crest (components/ClanCrest). */
  logoUrl: string | null;
  /** Its picked colour, #rrggbb (lib/artPalette); null/absent = Anvil gold. */
  accentColor?: string | null;
  /** 'public' | 'members' — whether somebody with no seat here may read the clan. See lib/clanVisibility. */
  visibility: string;
  /** 'approval' | 'open' | 'closed' — how it admits somebody it does not already have. */
  guestPolicy: string;
  /** 'clan' | 'creator' — a creator space has no in-game clan behind it. See lib/creatorSpaces. */
  kind: string;
  /** A clan's "Streaming" switch (lib/creatorSpaces streamsEvents). Always false on a creator space's row. */
  streaming: boolean;
  /** The clan's canonical host, for building absolute URLs. Custom domain wins when set. */
  host: string;
}

// The host predicates live in `lib/apexHost` — pure, so `lib/seo` can build canonical URLs without
// dragging `@/db` in behind them. Re-exported here because this is where every caller looks for
// them, and a module boundary is not worth 88 import edits.
export {
  apexDomain,
  apexHosts,
  isApexHost,
  normalizeHost,
  slugFromHost,
  sessionCookieDomain,
  originForHost,
} from '@/lib/apexHost';

/** One place that turns a clans row into the context, so the two lookups cannot drift. */
async function toContext(row: typeof clans.$inferSelect): Promise<ClanContext> {
  const kind = row.kind ?? 'clan';
  // Anvil's own plan trial is laid over the stored plan here, at read time, and nowhere written.
  const trial = await runningPlanTrial(row.id);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    inGameName: row.inGameName,
    logoUrl: row.logoUrl ?? null,
    accentColor: row.accentColor ?? null,
    status: row.status,
    platformHidden: row.platformHidden === true,
    plan: effectivePlanId(kind, row.plan, trial),
    paidPlan: row.plan,
    memberCap: effectiveMemberCap(kind, row.plan, row.memberCap, trial),
    customDomain: row.customDomain,
    visibility: row.visibility,
    guestPolicy: row.guestPolicy,
    kind,
    streaming: row.streaming === true,
    // A creator space has no subdomain: `<slug>.<apex>` is a CLAN's legacy address (clans and spaces
    // may share a slug), so a space without its own domain lives on the apex at /s/<slug>.
    host: row.customDomain || (row.kind === 'creator' ? apexDomain() : `${row.slug}.${apexDomain()}`),
  };
}

/**
 * Look a host up in the clan table. Null when nothing matches — callers 404 rather than guessing.
 *
 * Matches a full custom domain OR a subdomain label, in one query, so a clan is reachable both ways
 * without the caller needing to know which it is.
 */
export const resolveClanByHost = scopedCache('resolveClanByHost', async (rawHost: string | null | undefined): Promise<ClanContext | null> => {
  const host = normalizeHost(rawHost);
  if (!host) return null;
  const slug = slugFromHost(host);

  const row = await db.query.clans.findFirst({
    // The subdomain form only ever named a clan — spaces were born path-addressed, and a space may
    // share its slug with a clan, which is the one the subdomain has always meant.
    where: slug
      ? or(eq(clans.customDomain, host), and(eq(clans.slug, slug), eq(clans.kind, 'clan')))
      : eq(clans.customDomain, host),
  });
  if (row) return toContext(row);
  return slug ? resolveRetiredSlug(slug, 'clan') : null;
});

/**
 * An address the clan has moved away from still reaches it — plugins and old Discord posts carry it
 * for years. A deleted clan's address reaches nothing (and is never reissued; retiredClanSlugs).
 */
async function resolveRetiredSlug(slug: string, kind: AddressKind): Promise<ClanContext | null> {
  const retired = await db.query.retiredClanSlugs.findFirst({
    where: and(eq(retiredClanSlugs.slug, slug), eq(retiredClanSlugs.kind, kind)),
  });
  return retired?.clanId != null ? resolveClanById(retired.clanId) : null;
}

/**
 * Look a clan up by id — the answer to "which clan is this row in?".
 *
 * The third way of asking, for callers that resolved a clan through the data rather than through
 * the address: a plugin request on the apex names no clan, so it finds one via the person's seats
 * and arrives here holding an id.
 */
export const resolveClanById = scopedCache('resolveClanById', async (id: number | null | undefined): Promise<ClanContext | null> => {
  if (id == null) return null;
  const row = await db.query.clans.findFirst({ where: eq(clans.id, id) });
  return row ? toContext(row) : null;
});

/** The row holding a slug in one namespace — clans and creator spaces each have their own. */
async function exactBySlug(slug: string, kind: AddressKind): Promise<ClanContext | null> {
  const row = await db.query.clans.findFirst({
    // 'friends' hosts are addressed as clans (/c/), so "not a creator space" rather than "= clan".
    where: and(eq(clans.slug, slug), kind === 'creator' ? eq(clans.kind, 'creator') : ne(clans.kind, 'creator')),
  });
  return row ? toContext(row) : resolveRetiredSlug(slug, kind);
}

/**
 * Look a clan up by slug — the path-addressed half of the same question.
 *
 * `kind` is the namespace the address named: `/c/<slug>` a clan, `/s/<slug>` a creator space
 * (lib/clanScopedPaths). A slug is unique per kind, so the two can be different tenants.
 *
 * `/c/<slug>` FALLS BACK to a space when no clan holds the slug. Spaces lived under /c/ until they got
 * their own prefix, and those links are in Discord posts, OBS sources and every released plugin
 * (which builds `"/c/" + slug` itself). The root layout redirects such a page to /s/; an API call is
 * simply answered. The fallback only ever fills a gap — a clan that holds the slug always wins it.
 */
export const resolveClanBySlug = scopedCache('resolveClanBySlug',
  async (slug: string | null | undefined, kind: AddressKind = 'clan'): Promise<ClanContext | null> => {
    const s = slug?.trim().toLowerCase();
    if (!s) return null;
    const exact = await exactBySlug(s, kind);
    if (exact || kind === 'creator') return exact;
    return exactBySlug(s, 'creator');
  },
);

/**
 * Both tenants a slug names, when it names two.
 *
 * Only for a caller that can tell them apart better than the address can — the plugin, whose
 * released builds address a space as `/c/<slug>` and whose token says which of the two the person
 * belongs to (lib/auth resolvePluginClan).
 */
export async function resolveBothBySlug(
  slug: string | null | undefined,
): Promise<{ clan: ClanContext; space: ClanContext } | null> {
  const s = slug?.trim().toLowerCase();
  if (!s) return null;
  const [clan, space] = await Promise.all([exactBySlug(s, 'clan'), exactBySlug(s, 'creator')]);
  return clan && space ? { clan, space } : null;
}

/** The namespace a request's prefix named (middleware sets it beside the slug, under one proof). */
export function addressKindOf(raw: string | null | undefined): AddressKind {
  return raw === 'creator' ? 'creator' : 'clan';
}

/**
 * The clan for the CURRENT request. Null on the apex, or on a host and path that name none.
 *
 * THE PATH WINS. `/c/<slug>/…` is the canonical address; middleware rewrites it back onto the route
 * that already exists and leaves the slug in a header. The Host is the fallback, still answering for
 * the per-clan subdomains that plugins have stored in them.
 *
 * Order matters and is not arbitrary: if a request carries both — a clan-prefixed path on a clan's
 * own subdomain — the path is the one the person typed.
 */
export const currentClan = cache(async (): Promise<ClanContext | null> => {
  const h = await headers();
  // Only a slug middleware signed (lib/requestHeaderProof): on a path its matcher skips, the header
  // is whatever the caller wrote. The kind is under the same proof.
  const proven = await provenClan(h);
  const fromPath = proven ? await resolveClanBySlug(proven.slug, proven.kind) : null;
  if (fromPath) return fromPath;
  return resolveClanByHost(h.get('host'));
});

/**
 * The `/c/<slug>` this request is under, or '' when it isn't.
 *
 * Everything building a link inside a clan needs this, and it must come from the request rather than
 * be recomputed from the clan — a request on the old subdomain has a clan but no prefix, and
 * prefixing its links would send people somewhere they aren't.
 */
export const clanPrefix = cache(async (): Promise<string> => {
  // Derived from the proven slug and kind, never read from the prefix header: only those are signed.
  const proven = await provenClan(await headers());
  return proven ? clanBasePath(proven) : '';
});

/**
 * The clan for the current request, or a 404.
 *
 * For everything that cannot meaningfully proceed without one — which is most of the app. Callers
 * that legitimately work clanless (the directory, /staff) use `currentClan` and handle the null.
 *
 * notFound() rather than a thrown Error: a clan page requested on the apex is not a server fault,
 * it is a page that does not exist there. Throwing produced "Something went wrong" with a digest,
 * which is both alarming and wrong — the apex has no /profile because profiles belong to clans.
 */
export async function requireClan(): Promise<ClanContext> {
  const clan = await currentClan();
  if (!clan) notFound();
  return clan;
}

/**
 * The clan for a request you already hold, without going through next/headers.
 *
 * For helpers handed a Request — the plugin auth resolvers, notably. Reading the header off the
 * object in hand is clearer than reaching for ambient request state, and it works in contexts where
 * the async-local store isn't available.
 */
export async function resolveClanFromRequest(request: Request): Promise<ClanContext | null> {
  // Same order as currentClan: the prefixed path is the canonical address, the Host is the
  // fallback that keeps every installed plugin working. A route handler reached at
  // `/c/<slug>/api/...` sees the slug here because middleware put it on the request.
  const proven = await provenClan(request.headers);
  const fromPath = proven ? await resolveClanBySlug(proven.slug, proven.kind) : null;
  if (fromPath) return fromPath;
  return resolveClanByHost(request.headers.get('host'));
}

/** As above, but throws when the host names no clan. */
export async function requireClanFromRequest(request: Request): Promise<ClanContext> {
  const clan = await resolveClanFromRequest(request);
  if (!clan) throw new Error('No clan for this host');
  return clan;
}

// ── Apex-hosted login ────────────────────────────────────────────────────────────────────────
//
// One deployment means ONE Discord app with ONE registered redirect URI, so the OAuth round trip
// cannot happen on a clan's own host — Discord rejects every callback that is not the single
// allowlisted one. Login therefore runs on the apex and hands back to the clan afterwards.
//
// That works only because clans are CHILDREN of the apex: a session cookie scoped to the apex domain
// is readable by every clan beneath it, and by nothing else. If clans sat on sibling hosts, the
// nearest shared parent would be the whole registrable domain, and a preview login would set a
// cookie the live clans could read.

/**
 * Validate a "send me back here after login" host.
 *
 * Returns the clan's CANONICAL host from its row rather than the string passed in, so what ends up
 * in a redirect is a value the database produced. An unknown host returns null and the caller falls
 * back to the apex. Without this the flow would be an open redirect, since the host arrives as a
 * query parameter.
 */
export async function resolveReturnHost(rawHost: string | null | undefined): Promise<string | null> {
  const clan = await resolveClanByHost(rawHost);
  return clan?.host ?? null;
}
