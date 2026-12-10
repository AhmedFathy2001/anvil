/**
 * Game builds of the split OSRS cache, side by side. Jagex updates the game weekly (and hotfixes
 * between), and a replay drawn with another week's models, maps or animations can go wrong, so the
 * cache is kept as versions: one folder per OpenRS2 cache id, unchanged files shared with the build
 * before (hard links), listed in `<OSRS_CACHE_DIR>/versions.json` once complete (scripts/osrs-cache/update.ts).
 *
 *   versions.json   { v: 1, latest: 2796, versions: [{ id, revision, timestamp, readyAt, ... }] }
 *
 * A recording says which build it was made on: the plugin puts client.getRevision() in the HUD's
 * `cv` (6th element). The revision alone is not enough (one revision spans several weekly caches), so
 * a recording is matched on its revision AND its time (`pickCacheChain`). What it draws with is a
 * chain: the picked build first, then every newer one, so a group missing from the picked build
 * (a recording made just before the update reached the archive) is looked for in the next.
 *
 * Also here: which new archive caches to fetch (`newBuilds`), which kept builds recordings still need
 * and which may go (`buildsToPrune`). Pure: no fs, no fetch.
 */

export interface CacheVersion {
  /** OpenRS2 cache id: the folder name and the URL segment. */
  id: number;
  /** The game build (client revision) it is. */
  revision: number;
  /** When the archive captured it (ISO): about when it went live. */
  timestamp: string;
  /** When this box had it complete and listed it (ISO). */
  readyAt?: string;
  files?: number;
  bytes?: number;
  /** Groups fetched for it (the rest shared with the build before). */
  changed?: number;
  /** Bytes it added on disk (fetched groups only). */
  addedBytes?: number;
  /** The build its unchanged files are shared with. */
  base?: number | null;
}

export interface CacheVersions {
  v: 1;
  latest: number;
  /** Oldest first. */
  versions: CacheVersion[];
}

/** What a recording says about the build it was made on. */
export interface ReplayStamp {
  /** client.getRevision(), when the recording carries it. */
  revision: number | null;
  /** When it was recorded (epoch ms), when known. */
  atMs: number | null;
}

/** The builds to read a recording with: the first is its own, the rest newer ones to fall back on. */
export interface CacheChain {
  ids: number[];
  revision: number;
}

const ms = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** versions.json as read from disk or the network, checked; null when it doesn't hold up. */
export function parseVersions(raw: unknown): CacheVersions | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { v?: unknown; latest?: unknown; versions?: unknown };
  if (o.v !== 1 || !Array.isArray(o.versions)) return null;
  const versions: CacheVersion[] = [];
  for (const e of o.versions) {
    if (!e || typeof e !== 'object') continue;
    const x = e as Record<string, unknown>;
    if (!posInt(x.id) || !posInt(x.revision) || typeof x.timestamp !== 'string' || !ms(x.timestamp)) continue;
    versions.push({ ...(x as unknown as CacheVersion) });
  }
  if (!versions.length) return null;
  versions.sort((a, b) => ms(a.timestamp) - ms(b.timestamp) || a.id - b.id);
  const latest = posInt(o.latest) && versions.some((v) => v.id === o.latest) ? o.latest : versions[versions.length - 1].id;
  return { v: 1, latest, versions };
}

/** One build only: what a box that has only the pinned cache serves. */
export function singleVersion(id: number, revision: number, timestamp: string): CacheVersions {
  return { v: 1, latest: id, versions: [{ id, revision, timestamp }] };
}

/** Epoch ms that are plausibly a wall-clock time (a replay's tick times are; test fixtures may not be). */
const EPOCH_MIN = Date.UTC(2020, 0, 1);

/**
 * The stamp a replay's frames carry: the revision from the first HUD `cv` that has a 6th element,
 * the time from the first frame. Frames as the plugin sends them ([ms, plane, actors, hits, shots, hud?]).
 */
export function replayStamp(frames: readonly (readonly unknown[])[] | null | undefined): ReplayStamp {
  let revision: number | null = null;
  let atMs: number | null = null;
  const first = frames?.[0]?.[0];
  if (typeof first === 'number' && Number.isFinite(first) && first >= EPOCH_MIN) atMs = first;
  for (const f of frames ?? []) {
    const hud = f?.[5] as { cv?: unknown } | null | undefined;
    const cv = hud && typeof hud === 'object' ? hud.cv : undefined;
    if (Array.isArray(cv) && cv.length > 5) {
      const r = cv[5];
      if (posInt(r) && r > 0 && r < 100_000) revision = r;
      break;
    }
  }
  return { revision, atMs };
}

/** How many builds newer than the picked one a chain may fall back on (each costs a request per missing group). */
export const CHAIN_MAX = 4;

/**
 * The builds to draw a recording with. Its own build is:
 *   - stamped with a revision we hold: the last build of that revision captured at or before its
 *     time (the earliest of that revision when it predates them all, or has no time);
 *   - a revision newer than any we hold (we haven't fetched it yet): the latest;
 *   - otherwise, with a time: the last build captured at or before it (the oldest when it predates
 *     them all); with neither: the latest.
 * Then up to CHAIN_MAX newer builds, oldest first, ending with the latest, for groups its own build lacks.
 */
export function pickCacheChain(set: CacheVersions, stamp: ReplayStamp): CacheChain {
  const all = set.versions;
  const latestAt = Math.max(0, all.findIndex((v) => v.id === set.latest));
  const atOrBefore = (list: CacheVersion[], t: number): CacheVersion | undefined => {
    let best: CacheVersion | undefined;
    for (const v of list) if (ms(v.timestamp) <= t) best = v;
    return best;
  };
  let own: CacheVersion | undefined;
  const { revision, atMs } = stamp;
  if (revision != null) {
    const same = all.filter((v) => v.revision === revision);
    if (same.length) own = (atMs != null ? atOrBefore(same, atMs) : undefined) ?? same[0];
    else if (all.every((v) => v.revision < revision)) own = all[latestAt];
  }
  if (!own && atMs != null) own = atOrBefore(all, atMs) ?? all[0];
  own ??= all[latestAt];
  const at = all.indexOf(own);
  const newer = all.slice(at + 1, latestAt + 1);
  // The nearest newer ones, and always the latest last.
  const tail = newer.length > CHAIN_MAX ? [...newer.slice(0, CHAIN_MAX - 1), newer[newer.length - 1]] : newer;
  return { ids: [own.id, ...tail.map((v) => v.id)], revision: own.revision };
}

/** One entry of OpenRS2's caches.json (the fields used). */
export interface ArchiveCache {
  id: number;
  game: string;
  environment: string;
  builds?: { major: number; minor: number | null }[];
  timestamp: string | null;
  valid_indexes?: number;
  indexes?: number;
  valid_groups?: number;
  groups?: number;
  valid_keys?: number;
  keys?: number;
  hidden?: boolean;
}

/** Most new builds one run fetches (a box that was off for weeks catches up over a few runs). */
export const NEW_BUILDS_PER_RUN = 3;

/**
 * Archive caches to fetch: live oldschool caches captured after our latest build, complete in the
 * archive (every index and group valid), oldest first, at most NEW_BUILDS_PER_RUN. With nothing held
 * yet, only the newest.
 */
export function newBuilds(caches: readonly ArchiveCache[], have: CacheVersions | null): ArchiveCache[] {
  const held = new Set(have?.versions.map((v) => v.id) ?? []);
  const newest = have ? Math.max(...have.versions.map((v) => ms(v.timestamp))) : -Infinity;
  const ok = caches
    .filter(
      (c) =>
        c.game === 'oldschool' &&
        c.environment === 'live' &&
        !c.hidden &&
        c.timestamp != null &&
        ms(c.timestamp) > newest &&
        !held.has(c.id) &&
        (c.builds?.length ?? 0) > 0 &&
        c.indexes != null &&
        c.valid_indexes === c.indexes &&
        c.groups != null &&
        c.groups > 0 &&
        c.valid_groups === c.groups,
    )
    .sort((a, b) => ms(a.timestamp!) - ms(b.timestamp!) || a.id - b.id);
  return have ? ok.slice(0, NEW_BUILDS_PER_RUN) : ok.slice(-1);
}

/** The game build an archive cache is (its first listed major). */
export const buildOf = (c: ArchiveCache): number => c.builds?.[0]?.major ?? 0;

/** A group as a reference table lists it: what says whether it changed. */
export interface GroupStamp {
  crc: number;
  revision: number;
}

/**
 * Splits a new build's groups of one index into those to fetch (new, or listed differently) and
 * those to share with the build before (same CRC and version, and on disk there).
 */
export function planIndex(next: ReadonlyMap<number, GroupStamp>, prev: ReadonlyMap<number, GroupStamp> | null, prevHas: (group: number) => boolean): { fetch: number[]; share: number[] } {
  const fetch: number[] = [];
  const share: number[] = [];
  for (const [g, s] of next) {
    const p = prev?.get(g);
    if (p && p.crc === s.crc && p.revision === s.revision && prevHas(g)) share.push(g);
    else fetch.push(g);
  }
  fetch.sort((a, b) => a - b);
  share.sort((a, b) => a - b);
  return { fetch, share };
}

const DAY = 86_400_000;

/**
 * The builds kept recordings are drawn with, from the days they were recorded on (UTC day starts,
 * epoch ms). A build is in use when a recording falls between its capture and the next build's,
 * widened by a day each side (stamps pick by revision too, and the archive captures a build a little
 * after it goes live). Recordings expire (sessions after 90 days); clip replays are kept with their clip.
 */
export function buildsInUse(set: CacheVersions, recordedDays: readonly number[]): Set<number> {
  const used = new Set<number>();
  const all = set.versions;
  for (let i = 0; i < all.length; i++) {
    const from = ms(all[i].timestamp) - DAY;
    const to = i + 1 < all.length ? ms(all[i + 1].timestamp) + DAY : Infinity;
    // A day bucket [d, d + DAY) overlapping [from, to).
    if (recordedDays.some((d) => d + DAY > from && d < to)) used.add(all[i].id);
  }
  // Recordings older than every build are drawn with the oldest.
  if (all.length && recordedDays.some((d) => d < ms(all[0].timestamp))) used.add(all[0].id);
  return used;
}

/** Builds kept whatever recordings use (the newest few: a page mid-load, a recording not yet counted). */
export const KEEP_LATEST = 4;

/**
 * The builds that may go: not among the newest `keepLatest`, never the latest, and not in use. When
 * usage isn't known (null: a site didn't answer) nothing goes.
 */
export function buildsToPrune(set: CacheVersions, inUse: ReadonlySet<number> | null, keepLatest = KEEP_LATEST): number[] {
  if (!inUse) return [];
  const all = set.versions;
  const keep = new Set(all.slice(Math.max(0, all.length - Math.max(1, keepLatest))).map((v) => v.id));
  keep.add(set.latest);
  return all.filter((v) => !keep.has(v.id) && !inUse.has(v.id)).map((v) => v.id);
}

/** The set after adding a build (listed oldest first; the newest by capture time becomes latest). */
export function withVersion(set: CacheVersions | null, v: CacheVersion): CacheVersions {
  const versions = [...(set?.versions.filter((x) => x.id !== v.id) ?? []), v].sort((a, b) => ms(a.timestamp) - ms(b.timestamp) || a.id - b.id);
  return { v: 1, latest: versions[versions.length - 1].id, versions };
}

/** The set without some builds (the latest is never removed). */
export function withoutVersions(set: CacheVersions, ids: readonly number[]): CacheVersions {
  const drop = new Set(ids.filter((id) => id !== set.latest));
  return { v: 1, latest: set.latest, versions: set.versions.filter((v) => !drop.has(v.id)) };
}
