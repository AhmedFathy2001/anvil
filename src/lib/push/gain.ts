import type { PushScope } from './ticket.ts';

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Live gains: an item-gain tile (flax, ore, coins from pouches) is saved in 30-second batches by the
// plugin, so a teammate's panel only moved when a batch was credited. Now each pick also goes over the
// push socket and straight on to the rest of the team, so their count moves within a second. Nothing
// is written: Postgres still gets one batch per 30 s, and the saved count it pushes corrects any drift.
//
// In, on the plugin's authenticated push socket:  {"t":"gain","e":<event>,"i":<tile>,"n":<1..10000>}
// Out, to the sender's team room minus that socket: {"t":"gain","eventId":e,"teamId":team,"tileId":i,"n":n}
//
// The team comes from the signed ticket, never the message: the event must be the ticket's seat board
// (its first, the one its team is on). The tile must be one the site would let that team's plugins
// track as a TEAM gain tile (lib/push/views gainTiles: revealed, on the team's race route, an easier
// option only once open for it, trackingMode 'team'); an individual tile is the sender's own business.
// That list is asked of the site once per team and kept a minute (`tiles`, injected). Past the rate
// limit, or anything malformed, is dropped without a word back.
//
// Only sockets whose ticket says `gain` (plugin 1.18.0 and later) are SENT a gain: 1.17.3 reads any
// unknown push carrying an eventId as "the board changed" and refetches its whole panel, so a busy
// teammate would have it refetching several times a second.
//
// Pure (the clock and the site lookup are injected), so it is tested directly
// (tests/plugin-push-gain.test.ts); push/server.ts feeds it the sockets.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface GainClient {
  scope: PushScope;
  send(message: string): void;
}

/** Gains per second a socket may send, and the burst on top (a stack of pouches opened at once). */
export const GAIN_RATE = 10;
export const GAIN_BURST = 20;
export const GAIN_MAX_N = 10_000;
/** How long a team's gain-tile list is trusted. */
export const GAIN_TILES_TTL_MS = 60_000;
/** A tile not on the list asks the site again at most this often (a race step just opened it). */
export const GAIN_MISS_GAP_MS = 10_000;
/** A lookup that failed is not asked again for this long. */
export const GAIN_FAIL_HOLD_MS = 5_000;
/** Teams' lists kept at once. */
export const GAIN_CACHE_MAX = 5_000;

export interface GainRelayOptions {
  /** The team's TEAM gain tiles the site lets it track, or null when the site didn't answer. */
  tiles: (eventId: number, teamId: number) => Promise<number[] | null>;
  now?: () => number;
}

interface Member {
  client: GainClient;
  room: string;
  eventId: number;
  teamId: number;
  tokens: number;
  at: number;
}

interface Entry {
  ids: Set<number>;
  /** Trusted until then. */
  until: number;
  /** When the site was last asked (answered or not). */
  askedAt: number;
  pending: Promise<void> | null;
}

/** A client gain message, or null when it isn't one. */
export function parseGain(raw: unknown): { e: number; i: number; n: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.t !== 'gain') return null;
  const { e, i, n } = m;
  if (!Number.isInteger(e) || !Number.isInteger(i) || !Number.isInteger(n)) return null;
  if ((e as number) <= 0 || (i as number) <= 0 || (n as number) < 1 || (n as number) > GAIN_MAX_N) return null;
  return { e: e as number, i: i as number, n: n as number };
}

/** The team room a plugin socket sits in: its seat board and team. Null for a browser or a teamless seat. */
export function gainRoom(scope: PushScope): string | null {
  const e = scope.eventIds[0];
  if (scope.web || e == null || scope.teamId == null) return null;
  return `${e}:${scope.teamId}`;
}

/** The tile ids (lib/push/views gainTiles) of a tracked-gains list counted as a team. */
export function teamGainTileIds(list: unknown): number[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((g): g is { tileId: number; trackingMode?: string } => !!g && Number.isInteger((g as { tileId?: unknown }).tileId))
    .filter((g) => (g.trackingMode ?? 'team') === 'team')
    .map((g) => g.tileId);
}

export class GainRelay {
  private readonly opts: GainRelayOptions;
  private readonly now: () => number;
  private readonly rooms = new Map<string, Set<Member>>();
  private readonly members = new Map<GainClient, Member>();
  private readonly cache = new Map<string, Entry>();

  constructor(opts: GainRelayOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.members.size;
  }

  /** A plugin socket opened: into its team room (if it has one). The returned function takes it out. */
  add(client: GainClient): () => void {
    const room = gainRoom(client.scope);
    if (!room) return () => {};
    const m: Member = { client, room, eventId: client.scope.eventIds[0], teamId: client.scope.teamId as number, tokens: GAIN_BURST, at: this.now() };
    this.members.set(client, m);
    let set = this.rooms.get(room);
    if (!set) this.rooms.set(room, (set = new Set()));
    set.add(m);
    return () => {
      this.members.delete(client);
      set.delete(m);
      if (set.size === 0 && this.rooms.get(room) === set) this.rooms.delete(room);
    };
  }

  /**
   * One gain from a plugin. Resolves to why it went nowhere (for tests and the log), else null once it
   * was sent on. Never sends anything back to the sender.
   */
  async receive(client: GainClient, raw: unknown): Promise<string | null> {
    const g = parseGain(raw);
    if (!g) return 'bad';
    const m = this.members.get(client);
    if (!m) return 'no-team';
    if (g.e !== m.eventId) return 'scope';
    if (!this.take(m)) return 'rate';
    if (!(await this.allowed(m.eventId, m.teamId, g.i))) return 'tile';
    // The socket may have closed while the list was being asked for.
    if (!this.members.has(client)) return 'gone';
    const text = JSON.stringify({ t: 'gain', eventId: m.eventId, teamId: m.teamId, tileId: g.i, n: g.n });
    for (const o of this.rooms.get(m.room) ?? []) {
      if (o === m || !o.client.scope.gain) continue;
      o.client.send(text);
    }
    return null;
  }

  /** A token from the socket's bucket: GAIN_RATE a second, up to GAIN_BURST saved. */
  private take(m: Member): boolean {
    const now = this.now();
    m.tokens = Math.min(GAIN_BURST, m.tokens + ((now - m.at) * GAIN_RATE) / 1000);
    m.at = now;
    if (m.tokens < 1) return false;
    m.tokens -= 1;
    return true;
  }

  /** Is the tile one of the team's TEAM gain tiles? From the kept list, asking the site when it's stale. */
  private async allowed(eventId: number, teamId: number, tileId: number): Promise<boolean> {
    const key = `${eventId}:${teamId}`;
    let e = this.cache.get(key);
    const now = this.now();
    if (!e || now >= e.until) e = await this.load(key, eventId, teamId);
    else if (e.pending) await e.pending;
    if (e.ids.has(tileId)) return true;
    // Not on it: a tile can open since (a race step, a reveal). Asked again, but not for every pick.
    if (this.now() - e.askedAt < GAIN_MISS_GAP_MS) return false;
    e = await this.load(key, eventId, teamId);
    return e.ids.has(tileId);
  }

  /** The team's list from the site, one ask at a time per team; everyone waiting shares it. */
  private async load(key: string, eventId: number, teamId: number): Promise<Entry> {
    let e = this.cache.get(key);
    if (e?.pending) {
      await e.pending;
      return e;
    }
    if (!e) {
      // Bounded: the oldest list goes first.
      if (this.cache.size >= GAIN_CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
      e = { ids: new Set(), until: -Infinity, askedAt: -Infinity, pending: null };
      this.cache.set(key, e);
    }
    const entry = e;
    entry.pending = (async () => {
      let ids: number[] | null = null;
      try {
        ids = await this.opts.tiles(eventId, teamId);
      } catch {
        ids = null;
      }
      const now = this.now();
      entry.askedAt = now;
      if (ids) {
        entry.ids = new Set(ids);
        entry.until = now + GAIN_TILES_TTL_MS;
      } else {
        // The site didn't answer: keep what we had, and don't ask again for a few seconds.
        entry.until = now + GAIN_FAIL_HOLD_MS;
      }
    })();
    try {
      await entry.pending;
    } finally {
      entry.pending = null;
    }
    return entry;
  }
}
