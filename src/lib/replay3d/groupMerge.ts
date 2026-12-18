/**
 * GROUP VIEW: several players' live tapes (lib/reelTape frames) played as ONE game scene. Pure (no three.js,
 * no database): the group page runs it in the browser on the tapes it was sent, and the server runs the
 * same alignment to find (and leave out) a teammate this viewer may not watch (lib/liveGroup).
 *
 *  1. TICKS. Each tape's frames are numbered by game tick (`tickNumbers`): by the client's game cycle, 30
 *     cycles a tick, else by the gap in its clock, 600 ms a tick. A frame the recorder missed leaves a gap in
 *     the numbers, never a shift.
 *  2. ALIGNMENT (`alignTapes`). Each client's clock drifts and starts its cycle count at login, so neither
 *     ms nor cycles line two tapes up. The game tick does: the server moves every actor once a tick, the same
 *     for everyone, and NPC and player keys (`n<index>`, `p<index>`) are the server's own indexes, the same
 *     in every client of one world. The clocks give a first guess; then, for each tick shift within
 *     ±ALIGN_SEARCH_TICKS of it, the actors both tapes hold are compared tick by tick (true tile where the
 *     tape has it, else the tile, and the health bar); the shift where most agree wins. Tapes that share no
 *     moving actor (somewhere else, or nothing moved) keep the clock's guess and are not linked: their actors
 *     are never mixed into another's scene.
 *  3. WHO IS WHO (`selfKeys`). A streamer is `me` in their own tape and `p<index>` in a teammate's. Their
 *     index is found by name where a tape's Player Indicators names them (`pi`), else by standing on their
 *     exact tile tick after tick.
 *  4. MERGE (`mergeForPov`). The selected player's tape is the base: their camera, HUD and `me`. Every other
 *     linked tape adds what the base didn't see (an NPC out of range, a player behind a wall), and each
 *     streamer's own actor comes from their own tape (the truth: their own client's position and look).
 *     Looks are renamed per tape so two tapes' `p5~2` never mix. Only the base's HUD is kept.
 *
 * The delay is NOT this file's job: every tape the page holds is already past the group's longest delay
 * (lib/liveGroup cuts it on the server), and the merge only plays up to the tick every current tape has
 * reached, so no one tape runs ahead of another.
 */
import { chatWithTime as withTime } from './hud/chatbox';
import { lookKeyOf } from './planner';
import { CHAT_LINE_KEYS, filterChatLines } from './chatLines';

export const TICK_MS = 600;
export const CYCLES_PER_TICK = 30;
/** How far either way (ticks) from the clocks' guess the alignment looks: 9 s of clock difference. */
export const ALIGN_SEARCH_TICKS = 15;
/** Fewest actor comparisons a shift needs before it can be trusted. */
export const ALIGN_MIN_COMPARED = 24;
/** The winning shift must agree on this share of comparisons, and beat the runner-up (not its neighbours) by ALIGN_MARGIN. */
export const ALIGN_MIN_SCORE = 0.6;
export const ALIGN_MARGIN = 0.08;
/** Nothing moving: one place when this share of comparisons, over at least this many shared actors, agree. */
export const STILL_MIN_SCORE = 0.9;
export const STILL_MIN_KEYS = 3;
/** A tape whose newest tick is this far behind the newest of the group has stopped: it no longer holds the group back. */
export const STALE_TICKS = 20;
/** Ticks a player must stand where a streamer stands to be taken for them (when no name says it). */
export const SELF_MIN_TICKS = 5;
export const SELF_MIN_SHARE = 0.8;

export type Frame = unknown[];
type Actor = unknown[];

/** One player's tape as the group page holds it. */
export interface GroupTape {
  /** The stream's key. */
  id: string;
  /** Their character's name (lib/liveStream StreamRow.rsn). */
  name: string;
  frames: Frame[];
  /** Each frame's game tick (`tickNumbers`), the same length as `frames`. */
  ticks: number[];
  looks?: Record<string, unknown>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Each frame's tick number, counting on from `start` (the first frame's number) by the game cycle gap
 * (30 a tick), else the clock gap (600 ms a tick); every frame at least one tick after the one before.
 * `prev` is the frame just before these (appending to a held tape): numbering goes on from it.
 */
export function tickNumbers(frames: readonly Frame[], start = 0, prev?: Frame): number[] {
  const out: number[] = [];
  let last = prev;
  let t = start;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (last) {
      const gc0 = num(last[6]);
      const gc1 = num(f[6]);
      const ms0 = num(last[0]) ?? 0;
      const ms1 = num(f[0]) ?? ms0 + TICK_MS;
      const step = gc0 != null && gc1 != null && gc1 > gc0 ? Math.round((gc1 - gc0) / CYCLES_PER_TICK) : Math.round((ms1 - ms0) / TICK_MS);
      t += Math.max(1, Math.min(step, 1000));
    }
    out.push(t);
    last = f;
  }
  return out;
}

/** Where on the clock a tape's tick 0 falls: the median of (frame ms - its tick x 600). */
export function clockBase(tape: Pick<GroupTape, 'frames' | 'ticks'>): number | null {
  const xs: number[] = [];
  for (let i = 0; i < tape.frames.length; i++) {
    const ms = num(tape.frames[i][0]);
    if (ms != null) xs.push(ms - tape.ticks[i] * TICK_MS);
  }
  if (!xs.length) return null;
  xs.sort((a, b) => a - b);
  return xs[xs.length >> 1];
}

/** An actor's tile this tick: its true tile (the server's, newer tapes) else the tile it is drawn on; with its plane. */
function actorTile(a: Actor, plane: number): number {
  const tile = num(a[11]);
  if (tile != null) return plane * 2 ** 32 + tile;
  const x = num(a[2]) ?? 0;
  const y = num(a[3]) ?? 0;
  return plane * 2 ** 32 + ((x >> 7) & 0xffff) * 65536 + ((y >> 7) & 0xffff);
}

/** A frame's actors by key (the shared, server-indexed ones only: never `me`), as [tile, health bar]. */
function sharedActors(f: Frame): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  const plane = num(f[1]) ?? 0;
  const actors = Array.isArray(f[2]) ? (f[2] as Actor[]) : [];
  for (const a of actors) {
    if (!Array.isArray(a) || typeof a[0] !== 'string' || a[0] === 'me') continue;
    const hp = num(a[8]) ?? -1;
    const scale = num(a[9]) ?? 0;
    out.set(a[0], [actorTile(a, plane), hp >= 0 && scale > 0 ? Math.round((hp / scale) * 30) : -1]);
  }
  return out;
}

/** Per tick, the shared actors (computed once per tape for the search). */
function tickIndex(t: GroupTape): Map<number, Map<string, [number, number]>> {
  const m = new Map<number, Map<string, [number, number]>>();
  for (let i = 0; i < t.frames.length; i++) m.set(t.ticks[i], sharedActors(t.frames[i]));
  return m;
}

export interface PairAlign {
  /** B's tick + shift = A's tick. */
  shift: number;
  /** Share of comparisons agreeing at the shift taken, how many there were, and the lead over the best shift not next to it. */
  score: number;
  compared: number;
  margin: number;
  /** Whether the tapes are one place (merged into one scene). */
  linked: boolean;
  /** Whether the shift was found on the game tick (else it is the clocks' guess: nothing moved to tell). */
  exact: boolean;
}

/**
 * The tick shift lining tape B up with tape A, searched around the clocks' guess. Every actor both hold
 * at a pair of ticks is a comparison: its tile, and its health bar where both show one. Actors that never
 * move or change count the same at every shift, so the moving ones decide it.
 */
export function alignPair(a: GroupTape, b: GroupTape, idx?: { a?: Map<number, Map<string, [number, number]>>; b?: Map<number, Map<string, [number, number]>> }): PairAlign {
  const ba = clockBase(a);
  const bb = clockBase(b);
  const guess = ba != null && bb != null ? Math.round((bb - ba) / TICK_MS) : 0;
  const ia = idx?.a ?? tickIndex(a);
  const ib = idx?.b ?? tickIndex(b);
  const scores: { k: number; agree: number; compared: number; keys: number }[] = [];
  for (let k = guess - ALIGN_SEARCH_TICKS; k <= guess + ALIGN_SEARCH_TICKS; k++) {
    let agree = 0;
    let compared = 0;
    const keys = new Set<string>();
    for (const [tb, mb] of ib) {
      const ma = ia.get(tb + k);
      if (!ma) continue;
      for (const [key, [tile, hp]] of mb) {
        const sa = ma.get(key);
        if (!sa) continue;
        compared++;
        keys.add(key);
        if (sa[0] === tile) agree++;
        if (hp >= 0 && sa[1] >= 0) {
          compared++;
          if (sa[1] === hp) agree++;
        }
      }
    }
    scores.push({ k, agree, compared, keys: keys.size });
  }
  const rated = scores.filter((s) => s.compared >= ALIGN_MIN_COMPARED).map((s) => ({ ...s, score: s.agree / s.compared }));
  if (!rated.length) return { shift: guess, score: 0, compared: 0, margin: 0, linked: false, exact: false };
  rated.sort((x, y) => y.score - x.score || Math.abs(x.k - guess) - Math.abs(y.k - guess));
  const best = rated[0];
  // The runner-up that isn't the best's neighbour (a slow walker agrees a tick either way too).
  const second = rated.find((s) => Math.abs(s.k - best.k) > 1);
  const margin = best.score - (second?.score ?? 0);
  const exact = best.score >= ALIGN_MIN_SCORE && margin >= ALIGN_MARGIN;
  // Nothing moved, so no shift beats another: the same NPCs and players by the server's own index, standing
  // on the same tiles, still say it is one place (another world or instance would not match key and tile
  // both). Linked at the clocks' guess (the best tie nearest it): with nothing moving, a tick off shows nothing.
  const still = !exact && best.score >= STILL_MIN_SCORE && best.keys >= STILL_MIN_KEYS;
  return { shift: exact ? best.k : guess, score: best.score, compared: best.compared, margin, linked: exact || still, exact };
}

export interface GroupAlign {
  /** The tape every shift is measured from. */
  ref: string;
  /** Group tick = a tape's own tick + its shift. */
  shift: Map<string, number>;
  /** Which tapes play in one scene: the same number, the same place (tapes in no shared scene have their own). */
  scene: Map<string, number>;
  /** Each streamer's own actor's key in the group: `p<index>`, or `me@<tape>` when no other tape shows them. */
  self: Map<string, string>;
  /** How well each tape lined up with the one it was linked through (null: the reference, or not linked). */
  quality: Map<string, PairAlign | null>;
}

/**
 * Lines every tape up on one tick count. The longest tape is the reference (or `opts.ref` while it is there); tapes link to it (directly or
 * through another linked tape) where alignPair trusts the shift. A tape that links to none keeps its
 * clocks' guess and a scene of its own.
 */
export function alignTapes(tapes: readonly GroupTape[], opts: { ref?: string; prior?: GroupAlign | null } = {}): GroupAlign {
  const live = tapes.filter((t) => t.frames.length);
  const shift = new Map<string, number>();
  const scene = new Map<string, number>();
  const quality = new Map<string, PairAlign | null>();
  if (!live.length) return { ref: '', shift, scene, self: new Map(), quality };
  // The reference kept while it holds ticks (`opts.ref`: the group page keeps its tick numbers steady), else the longest tape.
  const ref = live.find((t) => t.id === opts.ref) ?? [...live].sort((a, b) => b.frames.length - a.frames.length || (a.id < b.id ? -1 : 1))[0];
  const idx = new Map(live.map((t) => [t.id, tickIndex(t)]));
  const pairs = new Map<string, PairAlign>();
  const pair = (a: GroupTape, b: GroupTape) => {
    const k = `${a.id}\n${b.id}`;
    let p = pairs.get(k);
    if (!p) pairs.set(k, (p = alignPair(a, b, { a: idx.get(a.id), b: idx.get(b.id) })));
    return p;
  };
  // Breadth first from each scene's first tape, the reference first.
  let sceneNo = 0;
  const order = [ref, ...live.filter((t) => t !== ref)];
  const refBase = clockBase(ref) ?? 0;
  for (const root of order) {
    if (shift.has(root.id)) continue;
    const no = sceneNo++;
    const rb = clockBase(root);
    shift.set(root.id, rb != null ? Math.round((rb - refBase) / TICK_MS) : 0);
    scene.set(root.id, no);
    quality.set(root.id, null);
    const queue = [root];
    while (queue.length) {
      const a = queue.shift()!;
      for (const b of live) {
        if (shift.has(b.id)) continue;
        const p = pair(a, b);
        // Once found on the tick, a tape keeps that shift while a quiet stretch can't tell (`prior`, the same reference).
        const kept = keptShift(opts.prior, ref.id, root.id, b.id);
        if (!p.linked && kept == null) continue;
        shift.set(b.id, !p.exact && kept != null ? kept : shift.get(a.id)! + p.shift);
        scene.set(b.id, no);
        quality.set(b.id, !p.exact && kept != null ? (opts.prior!.quality.get(b.id) ?? p) : p);
        queue.push(b);
      }
    }
  }
  const al: GroupAlign = { ref: ref.id, shift, scene, self: new Map(), quality };
  al.self = selfKeys(live, al);
  return al;
}

/** The shift a tape had in the reference's scene last time, found on the tick; null when it had none. */
function keptShift(prior: GroupAlign | null | undefined, ref: string, root: string, id: string): number | null {
  if (!prior || prior.ref !== ref || root !== ref) return null;
  const q = prior.quality.get(id);
  if (!q?.exact || prior.scene.get(id) !== prior.scene.get(ref)) return null;
  return prior.shift.get(id) ?? null;
}

const normName = (s: string) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/[\s _-]+/g, ' ')
    .trim()
    .toLowerCase();

/** A tape's Player Indicators names (`pi`) by player key, as last sent by each tick. */
function piNames(f: Frame): Map<string, string> | null {
  const ui = f[5];
  if (!ui || typeof ui !== 'object' || Array.isArray(ui)) return null;
  const pi = (ui as Record<string, unknown>).pi;
  if (!pi || typeof pi !== 'object' || Array.isArray(pi)) return null;
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(pi as Record<string, unknown>)) {
    if (k === 'me' || !/^p\d{1,6}$/.test(k) || typeof v !== 'string') continue;
    const parts = v.split(',');
    if (parts.length >= 5) out.set(k, normName(parts.slice(4).join(',')));
  }
  return out;
}

/** The key a player goes by in a tape, found by the name Player Indicators gives them there; null when none does. */
export function keyByName(tape: Pick<GroupTape, 'frames'>, name: string): string | null {
  const want = normName(name);
  if (!want) return null;
  for (let i = tape.frames.length - 1; i >= 0; i--) {
    const names = piNames(tape.frames[i]);
    if (!names) continue;
    for (const [k, n] of names) if (n === want) return k;
  }
  return null;
}

/**
 * Each streamer's own actor's key in the others' tapes (`p<index>`): by name where a tape names them, else
 * the player standing on their exact tile (same plane) on SELF_MIN_TICKS ticks or more and SELF_MIN_SHARE of
 * the ticks both show. The most-voted key across tapes wins; `me@<id>` when none.
 */
export function selfKeys(tapes: readonly GroupTape[], al: Pick<GroupAlign, 'shift' | 'scene'>): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of tapes) {
    const votes = new Map<string, number>();
    for (const a of tapes) {
      if (a === b || al.scene.get(a.id) !== al.scene.get(b.id)) continue;
      const byName = keyByName(a, b.name);
      if (byName) {
        votes.set(byName, (votes.get(byName) ?? 0) + 1000);
        continue;
      }
      // B's own tile by group tick.
      const mine = new Map<number, number>();
      const sb = al.shift.get(b.id) ?? 0;
      for (let i = 0; i < b.frames.length; i++) {
        const f = b.frames[i];
        const me = (Array.isArray(f[2]) ? (f[2] as Actor[]) : []).find((x) => Array.isArray(x) && x[0] === 'me');
        if (me) mine.set(b.ticks[i] + sb, actorTile(me, num(f[1]) ?? 0));
      }
      const sa = al.shift.get(a.id) ?? 0;
      const hit = new Map<string, [number, number]>();
      for (let i = 0; i < a.frames.length; i++) {
        const tile = mine.get(a.ticks[i] + sa);
        if (tile == null) continue;
        const f = a.frames[i];
        const plane = num(f[1]) ?? 0;
        for (const x of Array.isArray(f[2]) ? (f[2] as Actor[]) : []) {
          if (!Array.isArray(x) || typeof x[0] !== 'string' || !x[0].startsWith('p') || x[1] !== -1) continue;
          const h = hit.get(x[0]) ?? [0, 0];
          h[1]++;
          if (actorTile(x, plane) === tile) h[0]++;
          hit.set(x[0], h);
        }
      }
      let best: string | null = null;
      let bestN = 0;
      for (const [k, [same, seen]] of hit) if (same >= SELF_MIN_TICKS && same / seen >= SELF_MIN_SHARE && same > bestN) [best, bestN] = [k, same];
      if (best) votes.set(best, (votes.get(best) ?? 0) + bestN);
    }
    let key = `me@${b.id}`;
    let n = 0;
    for (const [k, v] of votes) if (v > n) [key, n] = [k, v];
    out.set(b.id, key);
  }
  return out;
}

/** The group tick every tape of a scene has reached (tapes stopped STALE_TICKS behind the newest don't hold it back). */
export function sceneEdge(tapes: readonly GroupTape[], al: GroupAlign, sceneNo: number): number | null {
  const lasts = tapes.filter((t) => t.frames.length && al.scene.get(t.id) === sceneNo).map((t) => t.ticks[t.ticks.length - 1] + (al.shift.get(t.id) ?? 0));
  if (!lasts.length) return null;
  const newest = Math.max(...lasts);
  return Math.min(...lasts.filter((l) => l >= newest - STALE_TICKS));
}

/** The clock the merged frames use (ms at group tick 0): the reference tape's, so it is the same whoever is the POV. */
export function groupClock(tapes: readonly GroupTape[], al: Pick<GroupAlign, 'ref' | 'shift'>): number {
  const ref = tapes.find((t) => t.id === al.ref) ?? tapes.find((t) => t.frames.length);
  if (!ref) return 0;
  return (clockBase(ref) ?? 0) - (al.shift.get(ref.id) ?? 0) * TICK_MS;
}

export interface MergedReplay {
  v: 1;
  frames: Frame[];
  looks: Record<string, unknown>;
  /** Each frame's group tick. */
  ticks: number[];
}

const TRANSIENT = ['xp', ...CHAT_LINE_KEYS, 'click', 'mv', 'gfx', 'af', 'sc', 'snd', 'la', 'ad'];
const CHAT_KEEP = 50;
const plain = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** An actor from tape `t` under the group's key, wearing that tape's look under a name only that tape uses. */
function adopt(a: Actor, key: string, tapeNo: number, t: GroupTape, looks: Record<string, unknown>): Actor {
  const b = [...a];
  b[0] = key;
  if (b[1] === -1) {
    const ref = lookKeyOf(a);
    const look = t.looks?.[ref];
    while (b.length < 11) b.push(null);
    if (look !== undefined) {
      const name = `g${tapeNo}/${ref}`;
      looks[name] = look;
      b[10] = name;
    } else b[10] = null;
  }
  return b;
}

/**
 * One replay as `povId` saw it, with everyone else the group's tapes saw added: their HUD, their camera and
 * `me`; what they didn't see from the tapes linked to theirs; each streamer's own actor from their own tape.
 * From group tick `from` (default the POV's first) to the scene's edge. The first frame carries the POV's
 * whole HUD as it stood (built from their ticks before it), so the replay plays from its first frame.
 * `msBase`: the clock for the merged frames (group tick x 600 on from it), the same whoever is the POV, so
 * the frames line up when the POV changes. Null when the POV has nothing in range.
 */
export function mergeForPov(tapes: readonly GroupTape[], al: GroupAlign, povId: string, opts: { from?: number; to?: number; msBase?: number } = {}): MergedReplay | null {
  const pov = tapes.find((t) => t.id === povId);
  if (!pov || !pov.frames.length) return null;
  const sceneNo = al.scene.get(pov.id);
  const edge = sceneNo != null ? sceneEdge(tapes, al, sceneNo) : null;
  const sp = al.shift.get(pov.id) ?? 0;
  const povFirst = pov.ticks[0] + sp;
  const povLast = pov.ticks[pov.ticks.length - 1] + sp;
  const from = Math.max(opts.from ?? povFirst, povFirst);
  const to = Math.min(opts.to ?? Infinity, edge ?? povLast, povLast);
  if (to < from) return null;
  const msBase = opts.msBase ?? groupClock(tapes, al);
  const others = tapes
    .map((t, no) => ({ t, no }))
    .filter(({ t }) => t !== pov && t.frames.length && al.scene.get(t.id) === sceneNo)
    .map(({ t, no }) => {
      const s = al.shift.get(t.id) ?? 0;
      const at = new Map<number, Frame>();
      for (let i = 0; i < t.frames.length; i++) at.set(t.ticks[i] + s, t.frames[i]);
      return { t, no, at, self: al.self.get(t.id) ?? `me@${t.id}` };
    });
  const povSelf = al.self.get(pov.id) ?? `me@${pov.id}`;
  const looks: Record<string, unknown> = { ...(pov.looks ?? {}) };
  const frames: Frame[] = [];
  const ticks: number[] = [];
  // The POV's HUD before the window, folded into the first frame.
  let hud: Record<string, unknown> = {};
  let chat: unknown[] = [];
  // How the chat box drew the carried lines (cp: they match by type, name and text, the time aside).
  let drawn: unknown[] = [];
  let i = 0;
  for (; i < pov.frames.length && pov.ticks[i] + sp < from; i++) {
    const ui = plain(pov.frames[i][5]);
    if (!ui) continue;
    hud = { ...hud, ...ui };
    if (Array.isArray(ui.chat)) chat = [...chat, ...ui.chat.map((l) => withTime(l, pov.frames[i][0] as number))].slice(-CHAT_KEEP);
    if (Array.isArray(ui.cp)) drawn = [...drawn, ...ui.cp].slice(-CHAT_KEEP);
  }
  let base: Frame | null = i > 0 ? pov.frames[i - 1] : null;
  let gc = base ? num(base[6]) : null;
  for (let g = from; g <= to; g++) {
    const own = i < pov.frames.length && pov.ticks[i] + sp === g ? pov.frames[i++] : null;
    const src = own ?? base;
    if (!src) continue;
    base = src;
    gc = own ? (num(own[6]) ?? (gc != null ? gc + CYCLES_PER_TICK : null)) : gc != null ? gc + CYCLES_PER_TICK : null;
    const actors = new Map<string, Actor>();
    for (const a of Array.isArray(src[2]) ? (src[2] as Actor[]) : []) {
      if (!Array.isArray(a) || typeof a[0] !== 'string' || a[0] === povSelf) continue;
      actors.set(a[0], a);
    }
    for (const o of others) {
      const f = o.at.get(g);
      if (!f) continue;
      for (const a of Array.isArray(f[2]) ? (f[2] as Actor[]) : []) {
        if (!Array.isArray(a) || typeof a[0] !== 'string') continue;
        if (a[0] === 'me') {
          // Their own actor, from their own tape: the truth, over how anyone else saw them.
          actors.set(o.self, adopt(a, o.self, o.no, o.t, looks));
          continue;
        }
        if (a[0] === povSelf || actors.has(a[0])) continue;
        actors.set(a[0], adopt(a, a[0], o.no, o.t, looks));
      }
    }
    const out: Frame = [msBase + g * TICK_MS, src[1], [...actors.values()], own ? (src[3] ?? []) : [], own ? (src[4] ?? []) : [], own ? (src[5] ?? null) : null, gc];
    if (!frames.length) {
      const state = { ...hud };
      for (const k of TRANSIENT) delete state[k];
      const ui = plain(out[5]);
      const first: Record<string, unknown> = { ...state, ...(ui ?? {}) };
      if (chat.length) first.chat = [...chat, ...(Array.isArray(ui?.chat) ? ui!.chat : [])].slice(-CHAT_KEEP);
      if (drawn.length) first.cp = [...drawn, ...(Array.isArray(ui?.cp) ? ui!.cp : [])].slice(-CHAT_KEEP);
      out[5] = first;
    }
    frames.push(out);
    ticks.push(g);
  }
  return frames.length ? { v: 1, frames, looks, ticks } : null;
}

/** The HP and prayer a tape's HUD showed by its newest tick (`orbs`: hp, max, prayer, max), or null. */
export function orbsOf(tape: Pick<GroupTape, 'frames'>, uptoMs = Infinity): { hp: number; maxHp: number; prayer: number; maxPrayer: number } | null {
  for (let i = tape.frames.length - 1; i >= 0; i--) {
    const f = tape.frames[i];
    if ((num(f[0]) ?? 0) > uptoMs) continue;
    const o = plain(f[5])?.orbs;
    if (Array.isArray(o) && o.length >= 4 && o.slice(0, 4).every((v) => typeof v === 'number')) return { hp: o[0] as number, maxHp: o[1] as number, prayer: o[2] as number, maxPrayer: o[3] as number };
  }
  return null;
}

/**
 * The keys a player goes by in these frames, by the name Player Indicators gives them (`pi`). Every key frame
 * carries `pi` whole (Anvil Reel), so a stretch holding one names them; frames between key frames don't need to.
 */
export function keysByName(frames: readonly Frame[], name: string): Set<string> {
  const who = normName(name);
  const out = new Set<string>();
  if (!who) return out;
  for (const f of frames) {
    const pi = plain(plain(f[5])?.pi);
    if (pi) for (const [pk, v] of Object.entries(pi)) if (pk !== 'me' && pk !== 'w' && typeof v === 'string' && normName(v.split(',').slice(4).join(',')) === who) out.add(pk);
  }
  return out;
}

/**
 * Takes a player out of a tape entirely, in place: their actor, the hits and projectiles on or from them, their
 * Player Indicators name, and chat lines they said. For a teammate this viewer may not watch (lib/liveGroup): not
 * shown as others saw them either. They are found by `key` (or keys) and by every key their name has anywhere in
 * these frames (keysByName), and stripped from EVERY frame, not only the frames that name them. Returns how many
 * actors went.
 */
export function stripPlayer(frames: Frame[], key: string | readonly string[] | null, name: string | null): number {
  const who = name ? normName(name) : null;
  const keys = new Set<string>(key == null ? [] : typeof key === 'string' ? [key] : key);
  if (name) for (const k of keysByName(frames, name)) keys.add(k);
  let n = 0;
  for (const f of frames) {
    const ui = plain(f[5]);
    if (ui) {
      const pi = plain(ui.pi);
      if (pi) for (const pk of Object.keys(pi)) if (keys.has(pk)) delete pi[pk];
    }
    // Their lines in every chat-like list (chat, and the drawn copies in cp by the sender or the drawn name), in-between changes too.
    if (who) filterChatLines([f], (l, k) => !((typeof l[1] === 'string' && normName(l[1]) === who) || (k === 'cp' && typeof l[3] === 'string' && normName(l[3]) === who)));
    if (!keys.size) continue;
    if (Array.isArray(f[2])) {
      const before = (f[2] as Actor[]).length;
      f[2] = (f[2] as Actor[]).filter((a) => !(Array.isArray(a) && typeof a[0] === 'string' && keys.has(a[0])));
      n += before - (f[2] as Actor[]).length;
    }
    if (Array.isArray(f[3])) f[3] = (f[3] as Actor[]).filter((h) => !(Array.isArray(h) && typeof h[0] === 'string' && keys.has(h[0])));
    if (Array.isArray(f[4])) f[4] = (f[4] as Actor[]).filter((s) => !(Array.isArray(s) && ((typeof s[1] === 'string' && keys.has(s[1])) || (typeof s[2] === 'string' && keys.has(s[2])))));
  }
  return n;
}
