/**
 * Collection Log Luck's maths (peanubnutter, hub "collection-log-luck", BSD 2-Clause: notice in clogLuckItems.ts),
 * redone in TypeScript from the hub build (commit dff28573): for one collection log item, the share of players
 * who would have fewer of it by the same kill counts (luck) and the share who would have more (dryness), then the
 * "overall" luck the plugin prints under the item as a percentile ("44th") and the colour it prints it in.
 *
 * Kept to the plugin's numbers, quirks included: a drop source's kill count shown nowhere counts as 0, a drop
 * that "can't happen" (more drops than rolls) gives -1 and still prints (as the plugin does), and the per-source
 * settings (raid points, contribution, kills before a buff) change the chance or the rolls exactly where it does.
 *
 * Pure: a log view and the settings in, numbers out. Where the log view can't say (a kill count or a set item's
 * count this recording never showed), `clogLuck` gives null and nothing is drawn.
 */
import type { LogItemRow, RollRow } from './clogLuckItems';

/**
 * The most a kill count, an item's count or a count setting is taken to be: far past any real log, and what keeps a
 * forged recording (a kill count of a billion) from costing the viewer more than a moment.
 */
export const COUNT_CAP = 1_000_000;
export const capCount = (n: number) => Math.max(0, Math.min(COUNT_CAP, n));

// The drop table (118 KB) loads on demand: only once a collection log is on screen with the plugin on.
let SOURCES: Readonly<Record<string, string>> = {};
let ITEMS_BY_ID: ReadonlyMap<number, LogItemRow> = new Map();
let loading: Promise<void> | null = null;
let loaded = false;

/** Whether the drop table is in. */
export const clogLuckTableLoaded = () => loaded;

/** Loads the drop table (once); resolves when it is in. */
export function loadClogLuckTable(): Promise<void> {
  loading ??= import('./clogLuckItems').then((m) => {
    SOURCES = m.SOURCES;
    ITEMS_BY_ID = new Map(m.LOG_ITEMS.map((r) => [r[0], r]));
    loaded = true;
  });
  return loading;
}

// ---------------------------------------------------------------------------------------------------------------
// The plugin's settings that change the maths (CollectionLogLuckConfig), with its defaults.

export interface ClogLuckKnobs {
  avgPersonalCoxPoints: number;
  avgPersonalCoxCmPoints: number;
  avgPersonalTobPointFraction: number;
  avgPersonalTobHmPointFraction: number;
  entryToaUniqueChance: number;
  regularToaUniqueChance: number;
  expertToaUniqueChance: number;
  fracturedArchiveUniqueChance: number;
  avgNightmareTeamSize: number;
  avgNightmareContribution: number;
  avgNexContribution: number;
  avgHueycoatlContribution: number;
  avgRoyalTitansContribution: number;
  numRoyalTitansSacrificed: number;
  avgCallistoContribution: number;
  avgVenenatisContribution: number;
  avgVetionContribution: number;
  avgScurriusMvpRate: number;
  avgZalcanoContribution: number;
  avgZalcanoPoints: number;
  numInvalidBarrowsKc: number;
  barrowsBoltRacksEnabled: boolean;
  numFireCapesSacrificed: number;
  numInfernalCapesSacrificed: number;
  numDizanasQuiversSacrificed: number;
  numAraxxorDestroyed: number;
  numMaggotKingEggsTaken: number;
  skotizoKcPreBuff: number;
  kqKcPreDPickBuff: number;
  kbdKcPreDPickBuff: number;
  nightmareKcPreBuff: number;
  phosanisNightmareKcPreBuff: number;
  shellbaneGryphonKcPreBuff: number;
  shellbaneGryphonKcPreBuff2: number;
  sarachnisKcBeforePristineSpiderSilk: number;
  demonicBrutusKc: number;
  numCrystalWeaponSeedsPurchased: number;
}

/** Each knob: its config key, whether it is a Java int (else double; booleans aside), and its default. */
export const KNOBS: Readonly<Record<keyof ClogLuckKnobs, readonly [key: string, kind: 'int' | 'double' | 'bool', dflt: number | boolean]>> = {
  avgPersonalCoxPoints: ['avg_personal_cox_points', 'int', 30_000],
  avgPersonalCoxCmPoints: ['avg_personal_cox_cm_points', 'int', 45_000],
  avgPersonalTobPointFraction: ['avg_personal_tob_points', 'double', 0.25],
  avgPersonalTobHmPointFraction: ['avg_personal_tob_hm_points', 'double', 0.2],
  entryToaUniqueChance: ['entry_toa_unique_chance', 'double', 0.0076],
  regularToaUniqueChance: ['regular_toa_unique_chance', 'double', 0.0202],
  expertToaUniqueChance: ['expert_toa_unique_chance', 'double', 0.044],
  fracturedArchiveUniqueChance: ['fractured_archive_unique_chance', 'double', 0.0267],
  avgNightmareTeamSize: ['avg_nightmare_team_size', 'double', 5],
  avgNightmareContribution: ['avg_nightmare_contribution', 'double', 0.202],
  avgNexContribution: ['avg_nex_contribution', 'double', 0.204],
  avgHueycoatlContribution: ['avg_hueycoatl_contribution', 'double', 0.367],
  avgRoyalTitansContribution: ['avg_royal_titans_contribution', 'double', 0.5],
  numRoyalTitansSacrificed: ['num_royal_titans_sacrificed', 'int', 0],
  avgCallistoContribution: ['avg_callisto_contribution', 'double', 0.2],
  avgVenenatisContribution: ['avg_venenatis_contribution', 'double', 0.5],
  avgVetionContribution: ['avg_vetion_contribution', 'double', 0.5],
  avgScurriusMvpRate: ['avg_scurrius_mvp_rate', 'double', 1],
  avgZalcanoContribution: ['avg_zalcano_contribution', 'double', 0.25],
  avgZalcanoPoints: ['avg_zalcano_points', 'int', 300],
  numInvalidBarrowsKc: ['num_invalid_barrows_kc', 'int', 0],
  barrowsBoltRacksEnabled: ['barrows_bolt_racks_enabled', 'bool', false],
  numFireCapesSacrificed: ['num_fire_capes_sacrificed', 'int', 0],
  numInfernalCapesSacrificed: ['num_infernal_capes_sacrificed', 'int', 0],
  numDizanasQuiversSacrificed: ['num_dizanas_quivers_sacrificed', 'int', 0],
  numAraxxorDestroyed: ['num_araxxor_destroyed', 'int', 0],
  numMaggotKingEggsTaken: ['num_maggot_king_eggs_taken_key', 'int', 0],
  skotizoKcPreBuff: ['skotizo_kc_pre_buff', 'int', 0],
  kqKcPreDPickBuff: ['kq_kc_pre_d_pick_buff', 'int', 0],
  kbdKcPreDPickBuff: ['kbd_kc_pre_d_pick_buff', 'int', 0],
  nightmareKcPreBuff: ['nightmare_kc_pre_buff', 'int', 0],
  phosanisNightmareKcPreBuff: ['phosanis_nightmare_kc_pre_buff', 'int', 0],
  shellbaneGryphonKcPreBuff: ['shellbane_gryphon_kc_pre_buff', 'int', 0],
  shellbaneGryphonKcPreBuff2: ['shellbane_gryphon_kc_pre_buff2', 'int', 0],
  sarachnisKcBeforePristineSpiderSilk: ['sarachnis_kc_before_pristine_spider_silk', 'int', 0],
  demonicBrutusKc: ['demonic_brutus_kc', 'int', 0],
  numCrystalWeaponSeedsPurchased: ['num_crystal_weapon_seeds_purchased', 'int', 0],
};

/** The knobs from the plugin's stored settings (`get(key)`), its default for any not stored or unreadable. */
export function clogLuckKnobs(get: (key: string) => string | undefined): ClogLuckKnobs {
  const out = {} as Record<string, number | boolean>;
  for (const [name, [key, kind, d]] of Object.entries(KNOBS)) {
    const v = get(key);
    // Boolean.parseBoolean: only "true" (any case) is true.
    if (kind === 'bool') out[name] = v == null ? d : v.toLowerCase() === 'true';
    else {
      // ConfigManager reads an int with Integer.parseInt and a double with Double.parseDouble; else the default.
      const n = v == null || v.trim() === '' ? NaN : Number(v);
      // Counts (ints) kept to +-COUNT_CAP: the plugin rolls once per kill a setting adds (Demonic Brutus kills).
      out[name] = !Number.isFinite(n) || (kind === 'int' && !Number.isInteger(n)) ? d : kind === 'int' ? Math.max(-COUNT_CAP, Math.min(COUNT_CAP, n)) : n;
    }
  }
  return out as unknown as ClogLuckKnobs;
}

export const DEFAULT_KNOBS: ClogLuckKnobs = clogLuckKnobs(() => undefined);

// ---------------------------------------------------------------------------------------------------------------
// Distributions (the plugin's own, self-contained since v1.2.5).

const HALF_LOG_2_PI = 0.5 * Math.log(2.0 * Math.PI);
const STIRLING_ERROR = [
  0.0, 0.081061466795327258219670264, 0.041340695955409294093822081, 0.0276779256849983391487892927, 0.020790672103765093111522771,
  0.0166446911898211921631948653, 0.013876128823070747998745727, 0.0118967099458917700950557241, 0.010411265261972096497478567,
  0.0092554621827127329177286366, 0.008330563433362871256469318, 0.0075736754879518407949720242, 0.006942840107209529865664152,
  0.006408994188004207068439631, 0.005951370112758847735624416, 0.0055547335519628013710386899,
];
const S0 = 1.0 / 12.0;
const S1 = 1.0 / 360.0;
const S2 = 1.0 / 1260.0;
const S3 = 1.0 / 1680.0;
const S4 = 1.0 / 1188.0;
const CF_EPSILON = 1e-14;
const CF_TINY = 1e-300;
const CF_MAX_ITERATIONS = 100_000;

function stirlingError(n: number): number {
  if (n < STIRLING_ERROR.length) return STIRLING_ERROR[n];
  const invN = 1.0 / n;
  const invN2 = invN * invN;
  return invN * (S0 - invN2 * (S1 - invN2 * (S2 - invN2 * (S3 - invN2 * S4))));
}

function deviance(x: number, np: number): number {
  if (Math.abs(x - np) < 0.1 * (x + np)) {
    const v = (x - np) / (x + np);
    let s = (x - np) * v;
    let ej = 2.0 * x * v;
    const v2 = v * v;
    for (let j = 1; j < 1000; j++) {
      ej *= v2;
      const s1 = s + ej / (2 * j + 1);
      if (s1 === s) return s1;
      s = s1;
    }
    return s;
  }
  return x * Math.log(x / np) + np - x;
}

function logProbability(n: number, p: number, q: number, x: number, useLog1pForQ: boolean): number {
  if (x === 0) return n * (useLog1pForQ ? Math.log1p(-p) : Math.log(q));
  if (x === n) return n * (useLog1pForQ ? Math.log(p) : Math.log1p(-q));
  const lc = stirlingError(n) - stirlingError(x) - stirlingError(n - x) - deviance(x, n * p) - deviance(n - x, n * q);
  return lc + (0.5 * (Math.log(n) - Math.log(x) - Math.log(n - x)) - HALF_LOG_2_PI);
}

function betaContinuedFraction(z: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1.0;
  const qam = a - 1.0;
  let c = 1.0;
  let d = 1.0 - (qab * z) / qap;
  if (Math.abs(d) < CF_TINY) d = CF_TINY;
  d = 1.0 / d;
  let h = d;
  for (let m = 1; m <= CF_MAX_ITERATIONS; m++) {
    const m2 = 2.0 * m;
    let aa = (m * (b - m) * z) / ((qam + m2) * (a + m2));
    if (aa === 0.0) break;
    d = 1.0 + aa * d;
    if (Math.abs(d) < CF_TINY) d = CF_TINY;
    c = 1.0 + aa / c;
    if (Math.abs(c) < CF_TINY) c = CF_TINY;
    d = 1.0 / d;
    h *= d * c;
    aa = -((a + m) * (qab + m) * z) / ((a + m2) * (qap + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < CF_TINY) d = CF_TINY;
    c = 1.0 + aa / c;
    if (Math.abs(c) < CF_TINY) c = CF_TINY;
    d = 1.0 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1.0) <= CF_EPSILON) break;
  }
  return h;
}

function regularizedBetaInteger(z: number, oneMinusZ: number, n: number, a: number, b: number, zIsSmallP: boolean): number {
  const logOneMinusZ = zIsSmallP ? Math.log1p(-z) : Math.log(oneMinusZ);
  const logFront = logProbability(n, z, oneMinusZ, a, zIsSmallP) + logOneMinusZ;
  const cf = betaContinuedFraction(z, a, b);
  const value = logFront < -700.0 ? Math.exp(logFront + Math.log(cf)) : Math.exp(logFront) * cf;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Thrown where the plugin's Java would throw (a probability out of [0, 1], a division by zero): it draws nothing then. */
class Incalculable extends Error {}

export class Binomial {
  constructor(readonly n: number, readonly p: number) {
    if (n < 0 || !(p >= 0 && p <= 1)) throw new Incalculable();
  }
  probability(x: number): number {
    const { n, p } = this;
    if (x < 0 || x > n) return 0;
    if (n === 0) return 1;
    if (p === 0) return x === 0 ? 1 : 0;
    if (p === 1) return x === n ? 1 : 0;
    return Math.exp(logProbability(n, p, 1.0 - p, x, true));
  }
  cumulativeProbability(x: number): number {
    const { n, p } = this;
    if (x < 0) return 0;
    if (x >= n) return 1;
    if (p === 0) return 1;
    if (p === 1) return 0;
    if (x === 0) return Math.exp(n * Math.log1p(-p));
    if (x === n - 1) return -Math.expm1(n * Math.log(p));
    const q = 1.0 - p;
    if (x + 2.0 > (n + 3.0) * p) return 1.0 - regularizedBetaInteger(p, q, n, x + 1, n - x, true);
    return regularizedBetaInteger(q, p, n, n - x, x + 1, false);
  }
}

// W. J. Cody (1969), rational Chebyshev approximations for erf / erfc.
const THRESH = 0.46875;
const A = [3.1611237438705656, 113.86415415105016, 377.485237685302021, 3209.37758913846947, 0.185777706184603153];
const B = [23.6012909523441209, 244.024637934444173, 1282.61652607737228, 2844.23683343917062];
const C = [0.564188496988670089, 8.88314979438837594, 66.1191906371416295, 298.635138197400131, 881.95222124176909, 1712.04761263407058, 2051.07837782607147, 1230.33935479799725, 2.15311535474403846e-8];
const D = [15.7449261107098347, 117.693950891312499, 537.181101862009858, 1621.38957456669019, 3290.79923573345963, 4362.61909014324716, 3439.36767414372164, 1230.33935480374942];
const P = [0.0163153871373020978, 0.305326634961232344, 0.360344899949804439, 0.125781726111229246, 0.0160837851487422766, 6.58749161529837803e-4];
const Q = [2.56852019228982242, 1.87295284992346047, 0.527905102951428412, 0.0605183413124413191, 0.00233520497626869185];
const INV_SQRT_PI = 0.56418958354775628695;

function erfSmall(x: number): number {
  const ysq = x * x;
  let xnum = A[4] * ysq;
  let xden = ysq;
  for (let i = 0; i < 3; i++) {
    xnum = (xnum + A[i]) * ysq;
    xden = (xden + B[i]) * ysq;
  }
  return (x * (xnum + A[3])) / (xden + B[3]);
}

function erfcLarge(y: number): number {
  let res: number;
  if (y <= 4.0) {
    let xnum = C[8] * y;
    let xden = y;
    for (let i = 0; i < 7; i++) {
      xnum = (xnum + C[i]) * y;
      xden = (xden + D[i]) * y;
    }
    res = (xnum + C[7]) / (xden + D[7]);
  } else if (y < 27.3) {
    const w = 1.0 / (y * y);
    let xnum = P[0];
    let xden = 1.0;
    for (let i = 0; i < 4; i++) {
      xnum = xnum * w + P[i + 1];
      xden = xden * w + Q[i];
    }
    xnum = xnum * w + P[5];
    xden = xden * w + Q[4];
    res = (INV_SQRT_PI - (w * xnum) / xden) / y;
  } else return 0;
  const ysq = Math.floor(y * 16.0) / 16.0;
  const del = (y - ysq) * (y + ysq);
  return Math.exp(-ysq * ysq) * Math.exp(-del) * res;
}

export class Normal {
  private readonly invSdSqrt2: number;
  private readonly pdfNorm: number;
  constructor(readonly mean: number, readonly sd: number) {
    if (Number.isNaN(mean) || !(sd > 0)) throw new Incalculable();
    this.invSdSqrt2 = 1.0 / (sd * Math.SQRT2);
    this.pdfNorm = 1.0 / (sd * Math.sqrt(2.0 * Math.PI));
  }
  density(x: number): number {
    const z = (x - this.mean) * (1.0 / this.sd);
    return this.pdfNorm * Math.exp(-0.5 * z * z);
  }
  cumulativeProbability(x: number): number {
    if (Number.isNaN(x)) return NaN;
    const dev = x - this.mean;
    if (Math.abs(dev) > 40.0 * this.sd) return dev < 0 ? 0 : 1;
    if (dev === 0) return 0.5;
    const z = dev * this.invSdSqrt2;
    if (Math.abs(z) <= THRESH) return 0.5 + 0.5 * erfSmall(z);
    const e = erfcLarge(Math.abs(z));
    return z < 0 ? 0.5 * e : 1.0 - 0.5 * e;
  }
}
const STANDARD = new Normal(0, 1);

function checkProbabilities(ps: readonly number[]): void {
  for (const p of ps) if (!(p >= 0 && p <= 1)) throw new Incalculable();
}

/** Exact Poisson binomial (the plugin works it in 34-digit decimals; doubles agree far past the percent it prints). */
export function poissonBinomialCdf(ps: readonly number[], x: number): number {
  checkProbabilities(ps);
  if (x < 0) return 0;
  if (x > ps.length) return 1;
  if (!ps.length) return 1;
  // BigDecimal divides by 1 - p: a probability of 1 throws there.
  if (ps.some((p) => p === 1)) throw new Incalculable();
  const w = ps.map((p) => p / (1 - p));
  let z = 1;
  for (const v of w) z = z / (1 + v);
  const len = ps.length;
  const pmf = new Array<number>(len + 1).fill(1);
  pmf[len] = z;
  const maxReq = Math.min(x, len);
  for (let i = 1; i <= maxReq; i++) {
    let s = 0;
    const m = len - i;
    const k = i - 1;
    for (let j = 0; j <= m; j++) {
      s += pmf[j] * w[k + j];
      pmf[j] = s;
    }
    pmf[m] = pmf[m] * z;
  }
  pmf.reverse();
  let cdf = 0;
  for (let i = 0; i <= x; i++) cdf += pmf[i];
  return cdf;
}

/** Rolls as [chance, how many]: one source's rolls share a chance. */
export type RollGroup = readonly [p: number, count: number];

/**
 * Volkova's refined normal approximation of the Poisson binomial. It needs only sums over the rolls, so it takes them
 * grouped by chance (never one array entry a roll: a kill count can be large).
 */
export function poissonBinomialRefinedCdf(groups: readonly RollGroup[], x: number): number {
  checkProbabilities(groups.map(([p]) => p));
  const total = groups.reduce((t, [, c]) => t + c, 0);
  if (x < 0) return 0;
  if (x > total) return 1;
  let mean = 0;
  let v = 0;
  let sk = 0;
  for (const [p, c] of groups) {
    mean += c * p;
    v += c * (p * (1 - p));
    sk += c * (p * (1 - p) * (1 - 2 * p));
  }
  const sd = Math.sqrt(v);
  const skew = Math.pow(sd, -3) * sk;
  const t = (x + 0.5 - mean) / sd;
  const g = STANDARD.cumulativeProbability(t) + (skew * (1 - t * t) * STANDARD.density(t)) / 6.0;
  return Math.max(0, Math.min(1, g));
}

function binomialCoefficient(n: number, k: number): number {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/** Irwin-Hall CDF: exact up to 11 terms, then normal. */
export function uniformSumCdf(n: number, x: number): number {
  if (x < 0) return 0;
  if (x >= n) return 1;
  if (n <= 11) {
    let sum = 0;
    for (let k = 0; k <= Math.trunc(x); k++) sum += (k % 2 === 0 ? 1 : -1) * binomialCoefficient(n, k) * Math.pow(x - k, n);
    let f = 1;
    for (let i = 2; i <= n; i++) f *= i;
    return sum / f;
  }
  return new Normal(n / 2.0, Math.sqrt(n / 12.0)).cumulativeProbability(x);
}

function binomialDiscreteUniformSumCdf(numTrials: number, p: number, min: number, max: number, numReceived: number): number {
  checkProbabilities([p]);
  if (max === min || max === 0) throw new Incalculable();
  if (numReceived < 0) return 0;
  if (numReceived === 0 && numTrials === 0) return 1;
  const dist = new Binomial(numTrials, p);
  let cum = 0;
  let maxS = numTrials;
  if (min > 0) maxS = Math.floor(numReceived / min);
  const minS = Math.ceil(numReceived / max);
  cum += dist.cumulativeProbability(minS - 1);
  for (let s = minS; s <= maxS; s++) {
    if (cum >= 0.99999999999999) return 1;
    if (s === 0) {
      cum += dist.probability(0);
      continue;
    }
    const frac = (numReceived - min * s + 1) / ((max - min) * s + 1);
    cum += dist.probability(s) * uniformSumCdf(s, frac * s);
  }
  return cum;
}

function binomialUniformSumNormalCdf(numTrials: number, p: number, min: number, max: number, x: number): number {
  checkProbabilities([p]);
  const mean = (numTrials * p * (min + max)) / 2.0;
  const sd = Math.sqrt((1.0 / 12) * numTrials * p * ((4.0 - 3 * p) * min * min + (4.0 - 6 * p) * min * max + (4.0 - 3 * p) * max * max));
  if (x < 0) return 0;
  if (x >= numTrials * max) return 1;
  const cc = numTrials * p > 5 && numTrials * (1 - p) > 5 ? (0.5 * (min + max)) / 2.0 : 0;
  return new Normal(mean, sd).cumulativeProbability(x + cc);
}

// ---------------------------------------------------------------------------------------------------------------
// The log as the calculation reads it.

/** What the recording showed of the player's log: a kill count by its name, an item's count by id; undefined unknown. */
export interface ClogView {
  kc(name: string): number | undefined;
  qty(itemId: number): number | undefined;
}

class Unknown extends Error {}

/** Sources the game's log never shows: the plugin reads them as 0 always. */
const NEVER_SHOWN: ReadonlySet<string> = new Set(['DEMONIC_BRUTUS_KILLS']);

function kcOf(log: ClogView, source: string): number {
  const name = SOURCES[source];
  const v = log.kc(name);
  if (v !== undefined) return v;
  if (NEVER_SHOWN.has(source)) return 0;
  throw new Unknown();
}
function qtyOf(log: ClogView, id: number): number {
  const v = log.qty(id);
  if (v === undefined) throw new Unknown();
  return v;
}

const clampI = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clampC = (f: number) => Math.max(0, Math.min(1, f));

// ---------------------------------------------------------------------------------------------------------------
// The drops (luck/drop/*): the same class tree, so each override lands where the plugin's does.

abstract class Drop {
  constructor(readonly rolls: readonly RollRow[], readonly opts: readonly string[]) {}
  incalculable(k: ClogLuckKnobs): boolean {
    return this.opts.includes('barrows_bolt_racks_enabled') && !k.barrowsBoltRacksEnabled;
  }
  abstract luck(id: number, log: ClogView, k: ClogLuckKnobs): number;
  abstract dryness(id: number, log: ClogView, k: ClogLuckKnobs): number;

  protected numTrials(log: ClogView, k: ClogLuckKnobs): number {
    let n = 0;
    const has = (o: string) => this.opts.includes(o);
    for (const [src, , per] of this.rolls) {
      let kc = kcOf(log, src);
      if (src === 'BARROWS_CHESTS_OPENED' && has('num_invalid_barrows_kc')) kc -= Math.max(0, Math.min(kc, k.numInvalidBarrowsKc));
      if (src === 'ARAXXOR_KILLS' && has('Nid')) kc += Math.max(0, Math.min(kc, k.numAraxxorDestroyed));
      if (src === 'ARAXXOR_KILLS' && has('num_araxxor_destroyed')) kc -= Math.max(0, Math.min(kc, k.numAraxxorDestroyed));
      if (src === 'MAGGOT_KING_KILLS' && has('num_maggot_king_eggs_taken_key')) kc -= Math.max(0, Math.min(kc, k.numMaggotKingEggsTaken));
      if (src === 'ROYAL_TITAN_KILLS' && has('Bran')) kc += Math.max(0, Math.min(kc, k.numRoyalTitansSacrificed));
      if (src === 'ROYAL_TITAN_KILLS' && has('num_royal_titans_sacrificed')) kc -= Math.max(0, Math.min(kc, k.numRoyalTitansSacrificed));
      if (src === 'SOL_HEREDIT_KILLS' && has('num_dizanas_quivers_sacrificed')) kc += Math.max(0, Math.min(kc, k.numDizanasQuiversSacrificed));
      if (src === 'SARACHNIS_KILLS' && has('sarachnis_kc_before_pristine_spider_silk')) kc -= Math.max(0, Math.min(kc, k.sarachnisKcBeforePristineSpiderSilk));
      n += kc * per;
    }
    return Math.round(n);
  }

  protected numSuccesses(id: number, log: ClogView, k: ClogLuckKnobs): number {
    let s = qtyOf(log, id);
    if (this.opts.includes('num_crystal_weapon_seeds_purchased')) s -= Math.max(0, Math.min(s, k.numCrystalWeaponSeedsPurchased));
    return s;
  }

  protected maxEquivalentSuccesses(id: number, log: ClogView, k: ClogLuckKnobs): number {
    return this.numSuccesses(id, log, k);
  }

  protected dropChance(roll: RollRow, _log: ClogView, k: ClogLuckKnobs): number {
    const [src, chance] = roll;
    const has = (o: string) => this.opts.includes(o);
    let c = chance;
    if (src === 'CHAMBERS_OF_XERIC_COMPLETIONS' && has('avg_personal_cox_points')) c *= coxChance(k.avgPersonalCoxPoints);
    else if (src === 'CHAMBERS_OF_XERIC_CM_COMPLETIONS' && has('avg_personal_cox_cm_points')) c *= coxChance(k.avgPersonalCoxCmPoints);
    else if (src === 'THEATRE_OF_BLOOD_COMPLETIONS' && has('avg_personal_tob_points')) c *= clampC(k.avgPersonalTobPointFraction);
    else if (src === 'THEATRE_OF_BLOOD_HARD_COMPLETIONS' && has('avg_personal_tob_hm_points')) c *= clampC(k.avgPersonalTobHmPointFraction);
    else if (src === 'TOMBS_OF_AMASCUT_ENTRY_COMPLETIONS' && has('entry_toa_unique_chance')) c *= toaChance(k.entryToaUniqueChance);
    else if (src === 'TOMBS_OF_AMASCUT_COMPLETIONS' && has('regular_toa_unique_chance')) c *= toaChance(k.regularToaUniqueChance);
    else if (src === 'TOMBS_OF_AMASCUT_EXPERT_COMPLETIONS' && has('expert_toa_unique_chance')) c *= toaChance(k.expertToaUniqueChance);
    else if (src === 'FRACTURED_ARCHIVE_COMPLETIONS' && has('fractured_archive_unique_chance')) c *= clampC(k.fracturedArchiveUniqueChance);
    else if (src === 'TOMBS_OF_AMASCUT_ENTRY_COMPLETIONS' && has("Tumeken's guardian")) return toaPetChance(k.entryToaUniqueChance);
    else if (src === 'TOMBS_OF_AMASCUT_COMPLETIONS' && has("Tumeken's guardian")) return toaPetChance(k.regularToaUniqueChance);
    else if (src === 'TOMBS_OF_AMASCUT_EXPERT_COMPLETIONS' && has("Tumeken's guardian")) return toaPetChance(k.expertToaUniqueChance);
    else if (src === 'NIGHTMARE_KILLS' && has('avg_nightmare_team_size') && has('avg_nightmare_contribution')) c *= nightmareShare(k.avgNightmareTeamSize, k.avgNightmareContribution);
    else if (src === 'NIGHTMARE_KILLS' && has('Jar of dreams')) c *= 1 + (1.0 / clampI(k.avgNightmareTeamSize, 1, 5)) * 0.05;
    else if (src === 'NIGHTMARE_KILLS' && has('Little nightmare')) c *= 1.0 / clampI(k.avgNightmareTeamSize, 1, 5);
    else if (src === 'NEX_KILLS' && has('avg_nex_contribution')) c *= clampC(k.avgNexContribution);
    else if (src === 'HUEYCOATL_KILLS' && has('avg_hueycoatl_contribution')) c *= clampC(k.avgHueycoatlContribution);
    else if (src === 'ROYAL_TITAN_KILLS' && has('avg_royal_titans_contribution')) c *= clampC(k.avgRoyalTitansContribution);
    else if (src === 'ZALCANO_KILLS' && has('avg_zalcano_contribution')) c *= clampC(k.avgZalcanoContribution);
    else if (src === 'ZALCANO_KILLS' && has('avg_zalcano_points')) c *= 1 + Math.max(0, Math.min(1, (k.avgZalcanoPoints - 150.0) / (1000 - 150)));
    else if (src === 'CALLISTO_KILLS' && has('avg_callisto_contribution')) c *= clampC(k.avgCallistoContribution);
    else if (src === 'VENENATIS_KILLS' && has('avg_venenatis_contribution')) c *= clampC(k.avgVenenatisContribution);
    else if (src === 'VETION_KILLS' && has('avg_vetion_contribution')) c *= clampC(k.avgVetionContribution);
    else if (src === 'SCURRIUS_KILLS' && has('avg_scurrius_mvp_rate')) c *= clampC(k.avgScurriusMvpRate);
    return c;
  }
}

const coxChance = (points: number) => Math.min(570_000, points) / 867_600.0;
const toaChance = (u: number) => Math.max(0, Math.min(0.55, u));
function toaPetChance(raw: number): number {
  const x = Math.max(0, Math.min(0.55, raw));
  return 9.266e-2 * x * x + 2.539e-2 * x + 1.269e-4;
}
function nightmareShare(partySize: number, contribution: number): number {
  return (1 + Math.max(0, Math.min(75, partySize - 5)) / 100.0) * Math.max(0, Math.min(1, contribution));
}

class BinomialDrop extends Drop {
  luck(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const s = this.numSuccesses(id, log, k);
    if (s <= 0) return 0;
    const n = this.numTrials(log, k);
    if (s > n) return -1;
    return new Binomial(n, this.dropChance(this.rolls[0], log, k)).cumulativeProbability(s - 1);
  }
  dryness(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const s = this.numSuccesses(id, log, k);
    const n = this.numTrials(log, k);
    if (n <= 0) return 0;
    if (s > n) return -1;
    const dist = new Binomial(n, this.dropChance(this.rolls[0], log, k));
    return 1 - dist.cumulativeProbability(this.maxEquivalentSuccesses(id, log, k));
  }
}

class FiniteBinomialDrop extends BinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly max: number) {
    super(rolls, opts);
  }
  dryness(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const d = super.dryness(id, log, k);
    if (d <= 0) return d;
    return this.numSuccesses(id, log, k) >= this.max ? 0 : d;
  }
}

class FixedStackDrop extends BinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly stack: number) {
    super(rolls, opts);
  }
  protected numSuccesses(id: number, log: ClogView): number {
    return Math.ceil(qtyOf(log, id) / this.stack);
  }
}

class GuaranteedOnceDrop extends BinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly onKc: number) {
    super(rolls, opts);
  }
  protected numSuccesses(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const kc = super.numTrials(log, k);
    return kc < this.onKc ? qtyOf(log, id) : qtyOf(log, id) - 1;
  }
  protected numTrials(log: ClogView, k: ClogLuckKnobs): number {
    const kc = super.numTrials(log, k);
    return kc < this.onKc ? kc : kc - 1;
  }
}

class HiddenShardDrop extends BinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly shards: number) {
    super(rolls, opts);
  }
  protected numSuccesses(id: number, log: ClogView): number {
    return qtyOf(log, id) * this.shards;
  }
  protected maxEquivalentSuccesses(id: number, log: ClogView): number {
    return (qtyOf(log, id) + 1) * this.shards - 1;
  }
}

class UniformSumDrop extends BinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly min: number, readonly max: number) {
    super(rolls, opts);
  }
  private cdf(received: number, p: number, n: number): number {
    return n * p > 100 ? binomialUniformSumNormalCdf(n, p, this.min, this.max, received) : binomialDiscreteUniformSumCdf(n, p, this.min, this.max, received);
  }
  luck(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const got = qtyOf(log, id);
    if (got <= 0) return 0;
    const n = this.numTrials(log, k);
    if (got > n * this.max || got === 2147483647) return -1;
    return this.cdf(got - 1, this.dropChance(this.rolls[0], log, k), n);
  }
  dryness(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const got = qtyOf(log, id);
    const n = this.numTrials(log, k);
    if (n <= 0) return 0;
    if (got > n * this.max || got === 2147483647) return -1;
    return 1 - this.cdf(got, this.dropChance(this.rolls[0], log, k), n);
  }
}

/** Sums its set's counts: what the dupe-protected and interchangeable sets share. */
class SetDrop extends BinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly set: readonly number[]) {
    super(rolls, opts);
  }
  /** The set's summed counts, each through the base count (so a purchase setting applies per piece, as the plugin's). */
  protected setSuccesses(log: ClogView, k: ClogLuckKnobs): number {
    let s = 0;
    for (const piece of this.set) s += super.numSuccesses(piece, log, k);
    return s;
  }
}

class DupeProtectedSetDrop extends SetDrop {
  protected numSuccesses(_id: number, log: ClogView, k: ClogLuckKnobs): number {
    return this.setSuccesses(log, k);
  }
  protected dropChance(roll: RollRow, log: ClogView, k: ClogLuckKnobs): number {
    return super.dropChance(roll, log, k) * this.set.length;
  }
}

class DupeProtectedFirstSetDrop extends SetDrop {
  private pastFirstSet(log: ClogView): boolean {
    return this.set.some((piece) => qtyOf(log, piece) > 1);
  }
  protected numSuccesses(id: number, log: ClogView, k: ClogLuckKnobs): number {
    return this.pastFirstSet(log) ? super.numSuccesses(id, log, k) : this.setSuccesses(log, k);
  }
  protected dropChance(roll: RollRow, log: ClogView, k: ClogLuckKnobs): number {
    return this.pastFirstSet(log) ? super.dropChance(roll, log, k) : super.dropChance(roll, log, k) * this.set.length;
  }
}

class InterchangeableSetDrop extends SetDrop {
  protected numSuccesses(_id: number, log: ClogView, k: ClogLuckKnobs): number {
    return this.setSuccesses(log, k);
  }
}

class InterchangeableSetFiniteDrop extends InterchangeableSetDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], set: readonly number[], readonly max: number) {
    super(rolls, opts, set);
  }
  dryness(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const d = super.dryness(id, log, k);
    if (d <= 0) return d;
    return this.numSuccesses(id, log, k) >= this.max ? 0 : d;
  }
}

class SinglePityDrop extends FiniteBinomialDrop {
  constructor(rolls: readonly RollRow[], opts: readonly string[], readonly onKc: number) {
    super(rolls, opts, 1);
  }
  luck(id: number, log: ClogView, k: ClogLuckKnobs): number {
    return this.numTrials(log, k) >= this.onKc ? 0 : super.luck(id, log, k);
  }
  dryness(id: number, log: ClogView, k: ClogLuckKnobs): number {
    return this.numTrials(log, k) >= this.onKc ? 0 : super.dryness(id, log, k);
  }
}

class PoissonBinomialDrop extends Drop {
  /** Each roll row's chance and how many rolls it stands for. */
  private groups(log: ClogView, k: ClogLuckKnobs): RollGroup[] {
    return this.rolls.map((roll, i): RollGroup => {
      const [src, , per] = roll;
      const n = this.customRolls(src, i, Math.round(kcOf(log, src) * per), k);
      return [this.dropChance(roll, log, k), Math.max(0, n)];
    });
  }
  /** The plugin's choice: the exact distribution up to 100 successes and 500 trials, else the refined normal. */
  private cdf(successes: number, trials: number, log: ClogView, k: ClogLuckKnobs): number {
    const groups = this.groups(log, k);
    if (successes > 100 || trials > 500) return poissonBinomialRefinedCdf(groups, successes);
    // Few trials: one entry a roll, as the exact sum wants (only a count setting can make many, kept to COUNT_CAP).
    const ps: number[] = [];
    for (const [p, c] of groups) for (let j = 0; j < c; j++) ps.push(p);
    return poissonBinomialCdf(ps, successes);
  }
  luck(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const s = this.numSuccesses(id, log, k);
    if (s <= 0) return 0;
    const n = this.numTrials(log, k);
    if (s > n) return -1;
    return this.cdf(s - 1, n, log, k);
  }
  dryness(id: number, log: ClogView, k: ClogLuckKnobs): number {
    const s = this.numSuccesses(id, log, k);
    const n = this.numTrials(log, k);
    if (n <= 0) return 0;
    if (s > n) return -1;
    return 1 - this.cdf(this.maxEquivalentSuccesses(id, log, k), n, log, k);
  }
  /** getNumRollsForCustomDrops: which share of a source's rolls each roll row stands for. */
  private customRolls(src: string, i: number, n: number, k: ClogLuckKnobs): number {
    const has = (o: string) => this.opts.includes(o);
    const pre = (v: number) => Math.max(0, Math.min(n, v));
    if (src === 'TZTOK_JAD_KILLS' && has('num_fire_capes_sacrificed')) {
      if (i === 0) return Math.min(1, n);
      if (i === 1) return n - Math.min(1, n);
      if (i === 2) return pre(k.numFireCapesSacrificed);
    } else if (src === 'TZKAL_ZUK_KILLS' && has('num_infernal_capes_sacrificed')) {
      if (i === 0) return Math.min(1, n);
      if (i === 1) return n - Math.min(1, n);
      if (i === 2) return pre(k.numInfernalCapesSacrificed);
    } else if (src === 'SKOTIZO_KILLS' && has('skotizo_kc_pre_buff')) {
      if (i === 0) return pre(k.skotizoKcPreBuff);
      if (i === 1) return n - pre(k.skotizoKcPreBuff);
    } else if (src === 'KALPHITE_QUEEN_KILLS' && has('kq_kc_pre_d_pick_buff')) {
      return n - pre(k.kqKcPreDPickBuff);
    } else if (src === 'KING_BLACK_DRAGON_KILLS' && has('kbd_kc_pre_d_pick_buff')) {
      if (i === 0) return pre(k.kbdKcPreDPickBuff);
      if (i === 1) return n - pre(k.kbdKcPreDPickBuff);
    } else if (src === 'NIGHTMARE_KILLS' && has('nightmare_kc_pre_buff')) {
      if (i === 0) return pre(k.nightmareKcPreBuff);
      if (i === 1) return n - pre(k.nightmareKcPreBuff);
    } else if (src === 'PHOSANIS_NIGHTMARE_KILLS' && has('phosanis_nightmare_kc_pre_buff')) {
      if (i === 2) return pre(k.phosanisNightmareKcPreBuff);
      if (i === 3) return n - pre(k.phosanisNightmareKcPreBuff);
    } else if (src === 'SHELLBANE_GRYPHON_KILLS' && has('shellbane_gryphon_kc_pre_buff') && has('shellbane_gryphon_kc_pre_buff2')) {
      if (i === 0) return pre(k.shellbaneGryphonKcPreBuff);
      if (i === 1) return pre(k.shellbaneGryphonKcPreBuff2);
      if (i === 2) return Math.max(0, n - pre(k.shellbaneGryphonKcPreBuff) - pre(k.shellbaneGryphonKcPreBuff2));
    } else if (src === 'DEMONIC_BRUTUS_KILLS' && has('demonic_brutus_kc')) {
      return n > 0 ? n : Math.max(0, k.demonicBrutusKc);
    } else if (src === 'MAGGOT_KING_KILLS' && has('Maggot marquess')) {
      if (i === 0) return n - pre(k.numMaggotKingEggsTaken);
      if (i === 1) return pre(k.numMaggotKingEggsTaken);
    }
    return n;
  }
}

function makeDrop(row: LogItemRow): Drop {
  const [, , kind, rolls, extra, opts] = row;
  switch (kind) {
    case 'bin': return new BinomialDrop(rolls, opts);
    case 'finite': return new FiniteBinomialDrop(rolls, opts, extra as number);
    case 'stack': return new FixedStackDrop(rolls, opts, extra as number);
    case 'once': return new GuaranteedOnceDrop(rolls, opts, extra as number);
    case 'shard': return new HiddenShardDrop(rolls, opts, extra as number);
    case 'usum': return new UniformSumDrop(rolls, opts, (extra as number[])[0], (extra as number[])[1]);
    case 'dupe': return new DupeProtectedSetDrop(rolls, opts, extra as number[]);
    case 'dupeFirst': return new DupeProtectedFirstSetDrop(rolls, opts, extra as number[]);
    case 'inter': return new InterchangeableSetDrop(rolls, opts, extra as number[]);
    case 'interFinite': return new InterchangeableSetFiniteDrop(rolls, opts, (extra as [number[], number])[0], (extra as [number[], number])[1]);
    case 'pity': return new SinglePityDrop(rolls, opts, extra as number);
    case 'pb': return new PoissonBinomialDrop(rolls, opts);
  }
}

const drops = new Map<number, Drop>();

/** Whether the plugin works out luck for this item at all (a supported drop with every setting it needs); false until the table is in. */
export function clogLuckSupported(id: number, k: ClogLuckKnobs): boolean {
  const row = ITEMS_BY_ID.get(id);
  if (!row) return false;
  let d = drops.get(id);
  if (!d) drops.set(id, (d = makeDrop(row)));
  return !d.incalculable(k);
}

/** The set pieces a row reads (its own count besides). */
function setOf(row: LogItemRow): readonly number[] {
  const [, , kind, , extra] = row;
  if (kind === 'interFinite') return (extra as [number[], number])[0];
  return kind === 'dupe' || kind === 'dupeFirst' || kind === 'inter' ? (extra as number[]) : [];
}

/** Results by settings, then by everything a result reads (as the plugin keys its own cache: item, count, kill counts). */
const results = new WeakMap<ClogLuckKnobs, Map<string, { luck: number; dryness: number } | null>>();
const RESULTS_KEPT = 4096;

/** The item's luck and dryness as the plugin works them out, or null when it doesn't (unsupported) or the log can't say. */
export function clogLuck(id: number, log: ClogView, k: ClogLuckKnobs): { luck: number; dryness: number } | null {
  if (!clogLuckSupported(id, k)) return null;
  const row = ITEMS_BY_ID.get(id)!;
  const key = [id, log.qty(id), ...row[3].map(([src]) => log.kc(SOURCES[src])), ...setOf(row).map((p) => log.qty(p))].join('|');
  let cache = results.get(k);
  if (!cache) results.set(k, (cache = new Map()));
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const d = drops.get(id)!;
  let r: { luck: number; dryness: number } | null;
  try {
    r = { luck: d.luck(id, log, k), dryness: d.dryness(id, log, k) };
  } catch (e) {
    if (!(e instanceof Unknown || e instanceof Incalculable)) throw e;
    r = null;
  }
  if (cache.size >= RESULTS_KEPT) cache.clear();
  cache.set(key, r);
  return r;
}

/** The drop sources an item's luck reads (their log names). */
export function clogLuckSources(id: number): string[] {
  const row = ITEMS_BY_ID.get(id);
  return row ? [...new Set(row[3].map(([s]) => SOURCES[s]))] : [];
}

// ---------------------------------------------------------------------------------------------------------------
// What the overlay prints (LuckUtils, LuckCalculationResult, CollectionLogWidgetItemOverlay).

export function overallLuck(luck: number, dryness: number): number {
  return Math.max(0, Math.min(1, (luck - dryness + 1) / 2.0));
}

/** Java's (int) cast of a double: NaN to 0, truncated, kept to an int. */
const jint = (x: number) => (Number.isNaN(x) ? 0 : Math.trunc(Math.max(-2147483648, Math.min(2147483647, x))));

/** java.awt.Color.HSBtoRGB, as an RGB int. */
export function hsbToRgb(hue: number, saturation: number, brightness: number): number {
  // Java works in floats here.
  const f = Math.fround;
  let r = 0, g = 0, b = 0;
  if (saturation === 0) {
    r = g = b = jint(f(f(brightness * 255.0) + 0.5));
  } else {
    const h = f(f(hue - f(Math.floor(hue))) * 6.0);
    const fr = f(h - f(Math.floor(h)));
    const p = f(brightness * f(1.0 - saturation));
    const q = f(brightness * f(1.0 - f(saturation * fr)));
    const t = f(brightness * f(1.0 - f(saturation * f(1.0 - fr))));
    const c = (v: number) => jint(f(f(v * 255.0) + 0.5));
    switch (jint(h)) {
      case 0: r = c(brightness); g = c(t); b = c(p); break;
      case 1: r = c(q); g = c(brightness); b = c(p); break;
      case 2: r = c(p); g = c(brightness); b = c(t); break;
      case 3: r = c(p); g = c(q); b = c(brightness); break;
      case 4: r = c(t); g = c(p); b = c(brightness); break;
      case 5: r = c(brightness); g = c(p); b = c(q); break;
    }
  }
  return (r << 16) | (g << 8) | b;
}

const FACTOR = 0.7;
const split = (rgb: number) => [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
const join = ([r, g, b]: number[]) => (r << 16) | (g << 8) | b;
/** java.awt.Color.darker(). */
export const darker = (rgb: number) => join(split(rgb).map((v) => Math.max(Math.trunc(v * FACTOR), 0)));
/** java.awt.Color.brighter(). */
export function brighter(rgb: number): number {
  let [r, g, b] = split(rgb);
  const i = Math.trunc(1.0 / (1.0 - FACTOR));
  if (r === 0 && g === 0 && b === 0) return join([i, i, i]);
  if (r > 0 && r < i) r = i;
  if (g > 0 && g < i) g = i;
  if (b > 0 && b < i) b = i;
  return join([Math.min(Math.trunc(r / FACTOR), 255), Math.min(Math.trunc(g / FACTOR), 255), Math.min(Math.trunc(b / FACTOR), 255)]);
}

/** The luck colour: green at 1, red at 0, through yellow in HSB, then darker twice. */
export const luckColour = (overall: number) => darker(darker(hsbToRgb(Math.fround(overall / 3.0), 1, 1)));

/** "st", "nd", "rd" or "th" as the plugin picks it (getOrdinalSuffix). */
export function ordinalSuffix(n: number): string {
  const tens = n % 10;
  const pct = n % 100;
  if (tens === 1 && pct !== 11) return 'st';
  if (tens === 2 && pct !== 12) return 'nd';
  if (tens === 3 && pct !== 13) return 'rd';
  return 'th';
}

/** Java's Math.round(double) (half up), as an int. */
const javaRound = (x: number) => (Number.isNaN(x) ? 0 : Math.floor(x + 0.5));

/**
 * The label under the item and its colours: the text ("44th", or "56%" with the dry-calc number), the text colour
 * (brighter twice, at alpha 200) and the slot's background colour (alpha 40, when that's on).
 */
export function clogLuckLabel(r: { luck: number; dryness: number }, drycalc: boolean): { text: string; rgb: number; alpha: number; background: number } {
  const overall = overallLuck(r.luck, r.dryness);
  const colour = luckColour(overall);
  const shown = drycalc ? 1 - r.dryness : overall;
  const rounded = jint(javaRound(100 * shown));
  return { text: `${javaRound(100 * shown)}${drycalc ? '%' : ordinalSuffix(rounded)}`, rgb: brighter(brighter(colour)), alpha: 200, background: colour };
}
