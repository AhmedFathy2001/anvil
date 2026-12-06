// What a clan is entitled to. CLANS ONLY: creator spaces have their own catalogue (lib/creatorCatalog).
//
// FREEMIUM CHANGES WHAT A PLAN IS. Under the hosted-container model a plan decided whether a clan
// EXISTED: no payment, no container, no site. Here every clan exists from the moment it is created,
// on `free`, and a paid tier raises limits. So this file answers "how much may this clan do", never
// "may this clan be here at all" — that is `clans.status`, and only abuse or a refund touches it.
//
// The stored value IS the customer-facing name. The control plane kept internal ids
// (starter/standard/pro) separate from the brand (Bronze/Silver/Gold) so provisioning code would not
// churn when marketing changed; there is no provisioning code left to protect, and two vocabularies
// for one concept is a translation layer that only ever produces bugs.

import { tierHasProduct, tierHasYearlyProduct, urlEnvFor, usd, withRef, type BillingInterval, type CheckoutMode } from './billingInterval.ts';

/** A day count from an env var: a whole number of days, 0 for unset or anything that is not one. */
export function trialDaysFrom(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The length of GUMROAD's own free trial on the clan and creator plan products, for DISPLAY only
 * ("30-day free trial, then $6.99 a month" on the "Start free trial" button). 0, the default, means
 * Gumroad's trial is off: nothing on the site offers or mentions one, and there is one "Subscribe"
 * button. Whatever this says, the webhook only ever believes a trial Gumroad itself reports
 * (lib/clanSale). Anvil's own trials are a different thing: lib/planTrials, lib/ownerTrials.
 */
export const TRIAL_DAYS = trialDaysFrom(process.env.GUMROAD_TRIAL_DAYS);

/**
 * EARLY-BIRD PRICING: one line shown beside prices everywhere (components/EarlyBirdBadge), so people
 * who are deciding know these are the launch prices. ONE config, here:
 *   EARLY_BIRD_PRICING=off      hides it everywhere.
 *   EARLY_BIRD_HEADING / EARLY_BIRD_LINE   reword it.
 *   EARLY_BIRD_PRICE_LOCK=true  adds the price-lock promise. OFF by default: it is a promise the
 *                               owner has to keep, so it is only said once they have decided to.
 *   EARLY_BIRD_LATER_MULTIPLIER the price after early access, as a multiple of today's (default 2: the
 *                               owner has decided prices double). Shown beside every paid tier price
 *                               (components/LaterPrice) as "$5.98/mo after early access". It is the
 *                               FUTURE price, never a former one: never call it "was", "regular" or a
 *                               saving. 1 or less (or not a number) shows no later price at all.
 * It never names a date, a countdown or a number of places left: none of those would be true.
 */
export interface EarlyBird {
  heading: string;
  line: string;
  /** The price-lock sentence, or null when that promise is not being made. */
  lock: string | null;
}
export const EARLY_BIRD_LOCK_LINE = 'Subscribe now and keep this price for as long as your membership stays active.';
/** The words after a later price: "$5.98/mo after early access". Never "was" or "regular". */
export const LATER_PRICE_LABEL = 'after early access';
type Env = Record<string, string | undefined>;
const earlyBirdOff = (env: Env) => (env.EARLY_BIRD_PRICING ?? '').trim().toLowerCase() === 'off';

/** How many times today's price it costs after early access, or null when no later price is shown. */
export function earlyBirdLaterMultiplier(env: Env = process.env): number | null {
  if (earlyBirdOff(env)) return null;
  const raw = env.EARLY_BIRD_LATER_MULTIPLIER?.trim();
  const n = raw ? Number(raw) : 2;
  return Number.isFinite(n) && n > 1 ? n : null;
}

/** The default line: says prices go up (or double) when early access ends, when a later price is shown. */
export function earlyBirdDefaultLine(multiplier: number | null): string {
  const base = 'Launch prices for early clans and supporters.';
  if (multiplier == null) return base;
  return `${base} Prices ${multiplier === 2 ? 'double' : 'go up'} when early access ends.`;
}

export function earlyBird(env: Env = process.env): EarlyBird | null {
  if (earlyBirdOff(env)) return null;
  return {
    heading: env.EARLY_BIRD_HEADING?.trim() || 'Early-bird pricing',
    line: env.EARLY_BIRD_LINE?.trim() || earlyBirdDefaultLine(earlyBirdLaterMultiplier(env)),
    lock: env.EARLY_BIRD_PRICE_LOCK === 'true' ? EARLY_BIRD_LOCK_LINE : null,
  };
}

/**
 * The price after early access for a price shown today (monthly, yearly or per-month-billed-yearly:
 * the same multiple of each, so yearly stays ten months of monthly). To the cent. Null when early-bird
 * is off, no later price is set, or the price is free or negotiated.
 */
export function laterPrice(amount: number | null | undefined, env: Env = process.env): number | null {
  const m = earlyBirdLaterMultiplier(env);
  if (m == null || amount == null || !(amount > 0)) return null;
  return Math.round(amount * m * 100) / 100;
}

/**
 * The later price as the site writes that kind of price: "$5.98" for clan and creator tiers (always
 * cents), "$2" for Supporter's whole-dollar prices (`whole`, cents only if it is not a whole number).
 */
export function laterPriceText(amount: number | null | undefined, opts: { whole?: boolean; env?: Env } = {}): string | null {
  const later = laterPrice(amount, opts.env);
  if (later == null) return null;
  return opts.whole && Number.isInteger(later) ? `$${later}` : usd(later);
}

export const PLAN_IDS = ['free', 'bronze', 'silver', 'gold', 'custom'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  /** Monthly "pay from" floor in USD. Null = negotiated, or free. Gumroad holds the real charge. */
  priceUsd: number | null;
  priceSuggested?: number;
  /** Max active roster members. Null = no cap. */
  memberCap: number | null;
  capLabel: string;
  blurb: string;
  features: string[];
  popular?: boolean;
  /** Env holding this tier's Gumroad product id, matched against the webhook's `product_id`. */
  gumroadProductEnv?: string;
  /** Env holding this tier's hosted checkout URL. */
  gumroadUrlEnv?: string;
  /** Env holding the YEARLY product id, when yearly is its own Gumroad product (lib/billingInterval). */
  gumroadProductYearlyEnv?: string;
  /** Env holding the yearly checkout URL. Unset = no yearly button for this tier. */
  gumroadUrlYearlyEnv?: string;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    priceUsd: 0,
    memberCap: 50,
    capLabel: 'Up to 50 members',
    blurb: 'Everything you need to run your first bingo.',
    features: [
      'Bingo events and boards',
      'Weekly SOTW / BOTW',
      'RuneLite auto drop-tracking',
      'Discord login',
    ],
  },
  bronze: {
    id: 'bronze',
    name: 'Bronze',
    priceUsd: 2.99,
    priceSuggested: 4.99,
    memberCap: 150,
    capLabel: 'Up to 150 members',
    blurb: 'For smaller clans getting their first bingo off the ground.',
    features: [
      'Everything in Free',
      'Discord notifications',
      'More media storage',
      'Community support',
    ],
    gumroadProductEnv: 'GUMROAD_PRODUCT_BRONZE',
    gumroadUrlEnv: 'GUMROAD_URL_BRONZE',
    gumroadProductYearlyEnv: 'GUMROAD_PRODUCT_BRONZE_YEARLY',
    gumroadUrlYearlyEnv: 'GUMROAD_URL_BRONZE_YEARLY',
  },
  silver: {
    id: 'silver',
    name: 'Silver',
    priceUsd: 6.99,
    priceSuggested: 9.99,
    memberCap: 300,
    capLabel: 'Up to 300 members',
    blurb: 'For active clans running regular events with bigger rosters.',
    features: [
      'Everything in Bronze',
      'Run multiple events at once',
      'Priority updates',
      'More media storage',
    ],
    popular: true,
    gumroadProductEnv: 'GUMROAD_PRODUCT_SILVER',
    gumroadUrlEnv: 'GUMROAD_URL_SILVER',
    gumroadProductYearlyEnv: 'GUMROAD_PRODUCT_SILVER_YEARLY',
    gumroadUrlYearlyEnv: 'GUMROAD_URL_SILVER_YEARLY',
  },
  gold: {
    id: 'gold',
    name: 'Gold',
    priceUsd: 14.99,
    priceSuggested: 19.99,
    memberCap: 600,
    capLabel: 'Up to 600 members',
    blurb: 'For large clans running everything at once.',
    features: [
      'Everything in Silver',
      'Largest rosters',
      'Priority support',
      'Custom domain',
    ],
    gumroadProductEnv: 'GUMROAD_PRODUCT_GOLD',
    gumroadUrlEnv: 'GUMROAD_URL_GOLD',
    gumroadProductYearlyEnv: 'GUMROAD_PRODUCT_GOLD_YEARLY',
    gumroadUrlYearlyEnv: 'GUMROAD_URL_GOLD_YEARLY',
  },
  custom: {
    id: 'custom',
    name: 'Custom',
    priceUsd: null,
    memberCap: null,
    capLabel: 'No cap',
    blurb: 'Negotiated. Set by an operator, never bought.',
    features: [],
  },
};

// ── Capabilities — the "premium features" half of the blend ────────────────────────────────────────
//
// The freemium lever is seats (memberCap, above) PLUS a small set of named capabilities. Free gets the
// whole core product (bingo, weekly, drop tracking, Discord login, and JOINING a co-hosted event) — a
// capability here is a genuine premium power, not table stakes. Co-hosting is "free to join, paid to
// host": `host-multi-clan` is the gate on being the HOST of a co-hosted event; a co-host joins for free.
//
// CLANS ONLY. A creator space has its own catalogue, tiers and capabilities (lib/creatorCatalog) and
// never reads these; lib/billingCatalog picks the catalogue by `clans.kind`.
export const CAPABILITIES = [
  'discord-notifications',
  'concurrent-events',
  'host-multi-clan',
  'custom-domain',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** The lowest tier that unlocks each capability. Free unlocks none of these (it has the core product). */
export const CAPABILITY_MIN_PLAN: Record<Capability, PlanId> = {
  'discord-notifications': 'bronze',
  'concurrent-events': 'silver',
  'host-multi-clan': 'silver',
  'custom-domain': 'gold',
};

const PLAN_RANK: Record<PlanId, number> = { free: 0, bronze: 1, silver: 2, gold: 3, custom: 4 };

/** Does this plan's tier reach the one a capability needs? (Custom sits above Gold and has everything.) */
export function planHasCapability(plan: Plan, capability: Capability): boolean {
  return PLAN_RANK[plan.id] >= PLAN_RANK[CAPABILITY_MIN_PLAN[capability]];
}

/**
 * A plan's feature list as the admin Plan page can say it truthfully. `features` is the marketing
 * list; two of its lines name capabilities nothing in the app gates (Discord posts work on Free, and
 * any clan can run several events), so the admin page drops them rather than present a free thing as
 * paid. Co-hosting events with other clans IS gated (host-multi-clan, Silver) once FREEMIUM_ENFORCED.
 */
const NOT_GATED_FEATURES = ['Discord notifications'];
const FEATURE_REWRITES: Record<string, string> = { 'Run multiple events at once': 'Host events together with other clans' };
export function truthfulFeatures(plan: Plan): string[] {
  return plan.features.filter((f) => !NOT_GATED_FEATURES.includes(f)).map((f) => FEATURE_REWRITES[f] ?? f);
}

/** The ladder's order, Free first — for "the next tier up". */
export function planRank(plan: Plan): number {
  return PLAN_RANK[plan.id];
}

export function isPlanId(v: string | null | undefined): v is PlanId {
  return v != null && (PLAN_IDS as readonly string[]).includes(v);
}

export function planOf(clanPlan: string | null | undefined): Plan {
  return isPlanId(clanPlan) ? PLANS[clanPlan] : PLANS.free;
}

/**
 * The tier Gumroad says was bought, by membership tier NAME ("Silver").
 *
 * One product with several tiers is how the storefront is set up, so this is the primary signal and
 * the product id is the fallback.
 */
export function planForGumroadTier(tier: string | null | undefined): Plan | null {
  if (!tier) return null;
  // Gumroad sends the tier's display name, which on the live products is "Anvil Silver".
  const want = tier.trim().toLowerCase().replace(/^anvil\s+/, '');
  return Object.values(PLANS).find((p) => p.name.toLowerCase() === want) ?? null;
}

/** The tier matching a Gumroad product id (original or pay-now, monthly or yearly), for the per-tier-product setup. */
export function planForGumroadProduct(productId: string | null | undefined): Plan | null {
  if (!productId) return null;
  return Object.values(PLANS).find((p) => tierHasProduct(p, productId)) ?? null;
}

/** Is this the id of a clan tier's yearly-only Gumroad product? */
export function isYearlyClanProduct(productId: string | null | undefined): boolean {
  if (!productId) return false;
  return Object.values(PLANS).some((p) => tierHasYearlyProduct(p, productId));
}

/** Hosted checkout URL for a tier at an interval, if one is configured: the original product, or its pay-now copy. */
export function checkoutUrl(plan: Plan, interval: BillingInterval = 'monthly', mode: CheckoutMode = 'trial'): string | null {
  const env = urlEnvFor(plan, interval, mode);
  return env ? (process.env[env] || null) : null;
}

/**
 * Checkout URL carrying the clan's `ref` token — the strong correlation the webhook keys on. Gumroad
 * forwards a product URL's params to the ping as `url_params`, so this is how a payment finds its clan
 * even when the buyer pays with a different email than the clan's contact.
 */
export function checkoutUrlWithRef(plan: Plan, ref: string | null | undefined, interval: BillingInterval = 'monthly', mode: CheckoutMode = 'trial'): string | null {
  return withRef(checkoutUrl(plan, interval, mode), ref);
}

/**
 * Is this clan over what its plan allows?
 *
 * Returned rather than enforced here on purpose: what to DO about an over-cap clan is a product
 * decision (warn, block new joins, ignore) and it differs per surface. Deleting members to fit a
 * downgrade is never the answer.
 */
export function overMemberCap(plan: Plan, activeMembers: number): boolean {
  return plan.memberCap != null && activeMembers > plan.memberCap;
}
