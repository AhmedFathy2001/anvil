/**
 * Rendering problems seen while a replay plays, for the staff list of what breaks in the field
 * (lib/replayProblemRules says what is accepted, /api/replays/problems stores it).
 *
 * The replay code calls `noteProblem` where it already catches a failure (a model that would not
 * build, a cache file that did not come, an interface piece of a kind it does not know). Nothing
 * happens unless a page has set a sink (problemWatch.ts does, for the viewer, the session player
 * and the studio), so tests and the offline sweep pay nothing and send nothing.
 *
 * Pure: no DOM, no network. The collector folds repeats of one problem into a count, so a broken
 * model drawn every frame is one line with a count, not thousands.
 */
import { MAX_ITEMS_PER_BATCH, PROBLEM_KEY_MAX, PROBLEM_DETAIL_MAX, type ProblemClass, type ProblemItem } from '../replayProblemRules';

export type { ProblemClass, ProblemItem } from '../replayProblemRules';

type Sink = (cls: ProblemClass, key: string, detail?: unknown) => void;

let sink: Sink | null = null;

/** Sets (or clears, with null) where problems go. Returns the previous sink. */
export function setProblemSink(next: Sink | null): Sink | null {
  const prev = sink;
  sink = next;
  return prev;
}

/** Records a problem if a page is listening. Never throws: it runs inside catch blocks. */
export function noteProblem(cls: ProblemClass, key: string | number, detail?: unknown): void {
  if (!sink) return;
  try {
    sink(cls, String(key), detail);
  } catch {
    /* reporting must never be the thing that breaks the replay */
  }
}

/** A short, id-free line for an error: its name and message with numbers folded, for grouping. */
export function errorKey(e: unknown): string {
  const name = e instanceof Error ? e.name || 'Error' : typeof e;
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return `${name}: ${msg}`
    .replace(/0x[0-9a-f]+/gi, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROBLEM_KEY_MAX);
}

/** The error's message and its first frame inside the replay code, as a sample detail. */
export function errorDetail(e: unknown): string {
  if (!(e instanceof Error)) return String(e).slice(0, PROBLEM_DETAIL_MAX);
  const frame = (e.stack ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.includes('replay3d'));
  // Paths only from the replay code (no query strings or hosts that could say where the viewer was).
  const where = frame ? frame.replace(/https?:\/\/[^/\s)]+/g, '').replace(/\?[^\s):]*/g, '') : '';
  return `${e.message}${where ? ` @ ${where}` : ''}`.slice(0, PROBLEM_DETAIL_MAX);
}

/** Where and when a problem was seen (filled in by the watcher from the playing replay). */
export interface ProblemPlace {
  /** The clip replay (its clip id) or the recorded session, whichever is playing. */
  replayId?: number;
  sessionId?: number;
  /** Position in the recording, ms (a session's own clock for a session). */
  at?: number;
  /** Map square, (x >> 6) << 8 | (y >> 6) of the recording player's tile. */
  area?: number;
}

interface Held {
  item: ProblemItem;
  /** Count already sent. */
  sent: number;
}

/**
 * Folds problems for one page view: the same class and key (and area) is one entry with a count.
 * At most `maxDistinct` entries are kept; past that, new ones are dropped (the first ones seen are
 * the ones worth knowing). `take` hands back what changed since the last take, in batch-size pieces.
 */
export class ProblemCollector {
  private readonly held = new Map<string, Held>();
  dropped = 0;

  constructor(private readonly maxDistinct = 120) {}

  add(cls: ProblemClass, key: string, detail: unknown, place: ProblemPlace = {}): void {
    const k = key.slice(0, PROBLEM_KEY_MAX);
    const area = place.area ?? -1;
    const id = `${cls}\u0000${k}\u0000${area}`;
    const h = this.held.get(id);
    if (h) {
      h.item.n = Math.min(1_000_000, h.item.n + 1);
      return;
    }
    if (this.held.size >= this.maxDistinct) {
      this.dropped++;
      return;
    }
    const item: ProblemItem = { c: cls, k, n: 1, area };
    const d = detail === undefined ? '' : detail instanceof Error ? errorDetail(detail) : String(detail);
    if (d) item.d = d.slice(0, PROBLEM_DETAIL_MAX);
    if (place.at != null && Number.isFinite(place.at)) item.at = Math.max(0, Math.round(place.at));
    if (place.replayId) item.r = place.replayId;
    if (place.sessionId) item.s = place.sessionId;
    this.held.set(id, { item, sent: 0 });
  }

  get size(): number {
    return this.held.size;
  }

  /** What is new since the last take, each with the count seen since then; marks it sent. */
  take(max = MAX_ITEMS_PER_BATCH): ProblemItem[] {
    const out: ProblemItem[] = [];
    for (const h of this.held.values()) {
      if (h.item.n <= h.sent) continue;
      out.push({ ...h.item, n: h.item.n - h.sent });
      h.sent = h.item.n;
      if (out.length >= max) break;
    }
    return out;
  }

  /** Whether anything is waiting to be sent. */
  pending(): boolean {
    for (const h of this.held.values()) if (h.item.n > h.sent) return true;
    return false;
  }
}
