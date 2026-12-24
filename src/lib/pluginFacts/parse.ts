import { parseFactId } from '@/lib/pluginFacts/factIds';
import { parseEncounter } from '@/lib/gearRules';
import { parseInvocationRead, type InvocationRead } from '@/lib/toaInvocations';
import type { Fact, SourceKind } from '@/lib/pluginFacts/match';

const KINDS = new Set<SourceKind>(['npc', 'event', 'pvp', 'pickpocket', 'clog', 'bank']);
export const MAX_FACTS = 50;
const MAX_ITEMS = 100;
const str = (v: unknown, max = 96) => (typeof v === 'string' && v.length <= max ? v : null);
const int = (v: unknown, max = 2_147_483_647) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : null);
const opt = <T>(v: T | null): T | undefined => (v == null ? undefined : v);

/** A raid's room lines: up to 40 short strings, else absent. */
function roomLines(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out = v.slice(-40).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300);
  return out.length ? out : undefined;
}

/**
 * A Doom descent's cumulative delve seconds: non-negative, never going down, else absent. A part
 * second rounds up, so a time is never read as faster than the game showed.
 */
function splits(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || v.length > 1_000) return undefined;
  const out: number[] = [];
  for (const x of v) {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 86_400) return undefined;
    const s = Math.ceil(x);
    if (out.length && s < out[out.length - 1]) return undefined;
    out.push(s);
  }
  return out;
}

/** A run's running supply counts after each step (`se` bites, `sd` sips): whole, -1 = not followed. */
function stepCounts(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || v.length > 1_000) return undefined;
  return v.every((x) => Number.isInteger(x) && (x as number) >= -1 && (x as number) <= 100_000) ? (v as number[]) : undefined;
}

/**
 * The `toa` facts: a current plugin sends one 5 seconds after entering Tombs of Amascut, carrying its
 * Invocations-tab read (`enc`: i, il, ia, l0, e0, pt), so every member's read reaches the pool
 * (lib/toaPartyReads) before the first kill is judged. They credit nothing: parseFacts drops them
 * and the facts route stores them. Only a read with its entry time and level is kept. Older plugins
 * never send one.
 */
export function parseToaReads(raw: unknown, max = MAX_FACTS): InvocationRead[] {
  if (!Array.isArray(raw)) return [];
  const out: InvocationRead[] = [];
  for (const f of raw.slice(0, max)) {
    if (!f || typeof f !== 'object' || (f as Record<string, unknown>).k !== 'toa') continue;
    const inv = parseInvocationRead((f as Record<string, unknown>).enc);
    if (inv?.e0 != null && inv.l0 != null) out.push(inv);
  }
  return out;
}

/**
 * The `left` facts: the player left the boss of a kills-in-a-row tile (teleported, walked off, left
 * its instance), which breaks that boss's streaks like a death (lib/deathlessStreakDb). Credit nothing.
 */
export function parseLefts(raw: unknown, max = MAX_FACTS): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const f of raw.slice(0, max)) {
    const o = f && typeof f === 'object' ? (f as Record<string, unknown>) : null;
    if (o?.k === 'left' && typeof o.src === 'string' && o.src.trim() && o.src.length <= 64) out.push(o.src.trim());
  }
  return [...new Set(out)].slice(0, 4);
}

/** Only well-formed facts survive; anything else is dropped, never trusted (a `toa` fact: parseToaReads). */
export function parseFacts(raw: unknown, max = MAX_FACTS): Fact[] {
  if (!Array.isArray(raw)) return [];
  const out: Fact[] = [];
  for (const f of raw.slice(0, max)) {
    if (!f || typeof f !== 'object') continue;
    const o = f as Record<string, unknown>;
    const n = out.length;
    const kind = KINDS.has(o.kind as SourceKind) ? (o.kind as SourceKind) : null;
    if (o.k === 'loot' && kind && kind !== 'bank' && Array.isArray(o.items)) {
      const items = (o.items as unknown[])
        .slice(0, MAX_ITEMS)
        .filter((p): p is [number, number] => Array.isArray(p) && int(p[0], 1_000_000) != null && int(p[1]) != null)
        .map(([id, q]) => [id, q] as [number, number]);
      // Inside a raid the loot also says the ToA level at the chest and the deaths seen (lib/tileConditions).
      const lvl = int(o.lvl, 1_000);
      const deaths = int(o.deaths, 255);
      if (items.length) out.push({ k: 'loot', src: str(o.src), kind, items, party: int(o.party, 255), inf: str(o.inf, 48), ...(lvl != null ? { lvl } : {}), ...(deaths != null ? { deaths } : {}) });
    } else if (o.k === 'value' && kind && int(o.gp, Number.MAX_SAFE_INTEGER) != null) {
      // gp, and a bank's worth runs to trillions: any safe integer, not an int.
      // The items behind it ([id, qty]), from a plugin that sends them: a Boss Rush prices them itself.
      const items = Array.isArray(o.items)
        ? (o.items as unknown[])
            .slice(0, MAX_ITEMS)
            .filter((p): p is [number, number] => Array.isArray(p) && int(p[0], 1_000_000) != null && int(p[1]) != null)
            .map(([id, q]) => [id, q] as [number, number])
        : [];
      out.push({ k: 'value', src: str(o.src), kind, gp: o.gp as number, ...(items.length ? { items } : {}) });
    } else if (o.k === 'kill' && o.n && typeof o.n === 'object') {
      const n: Record<string, number> = {};
      for (const [name, amount] of Object.entries(o.n as Record<string, unknown>).slice(0, 8)) {
        if (str(name) && int(amount, 10_000)) n[name] = amount as number;
      }
      const unv = Array.isArray(o.unv) ? (o.unv as unknown[]).map((x) => str(x)).filter((x): x is string => !!x) : undefined;
      // The game's count line per name, when the plugin read one: the absolute count after this kill.
      let c: Record<string, number> | undefined;
      if (o.c && typeof o.c === 'object' && !Array.isArray(o.c)) {
        for (const [name, count] of Object.entries(o.c as Record<string, unknown>).slice(0, 8)) {
          if (str(name) && int(count, 10_000_000) != null && (count as number) > 0) (c ??= {})[name] = count as number;
        }
      }
      // Inside ToA: the raid level at the kill (lib/toaInvocations judges a timer from it).
      const lvl = int(o.lvl, 1_000);
      if (Object.keys(n).length) out.push({ k: 'kill', n, unv, inf: str(o.inf, 48), ...(c ? { c } : {}), ...(lvl != null ? { lvl } : {}) });
    } else if (o.k === 'tile' && Number.isInteger(o.t) && o.t !== 0 && Math.abs(o.t as number) <= 2_147_483_647 && int(o.n, typeof o.note === 'string' ? undefined : 10_000)) {
      // A replayed older proof (`note`) may carry a value tile's gp as its amount.
      out.push({
        k: 'tile',
        t: o.t as number,
        n: o.n as number,
        sec: opt(int(o.sec, 86_400)),
        what: opt(str(o.what, 160)),
        tier: opt(str(o.tier, 32)),
        pg: o.pg === true || undefined,
        tr: o.tr === true || undefined,
        lvl: opt(int(o.lvl, 1_000)),
        party: opt(int(o.party, 255)),
        place: opt(int(o.place, 1_000)),
        kills: opt(int(o.kills, 1_000)),
        item: opt(int(o.item, 1_000_000)),
        inf: opt(str(o.inf, 48)),
        note: opt(str(o.note, 500)),
      });
    } else if (o.k === 'raid' && str(o.key, 64)) {
      // A raid clear (lib/tileConditions RaidRun): each number only when the plugin saw it.
      out.push({
        k: 'raid',
        key: (o.key as string).toLowerCase(),
        sec: opt(int(o.sec, 86_400)),
        party: opt(int(o.party, 255)),
        scale: opt(int(o.scale, 255)),
        deaths: opt(int(o.deaths, 255)),
        lvl: opt(int(o.lvl, 1_000)),
        mates: opt(int(o.mates, 255)),
        all: o.all === true || undefined,
        kc: opt(int(o.kc, 10_000_000)),
        // A run (lib/runKinds): the deepest delve / wave cleared, the added-up seconds after each,
        // and the running bites and sips after each.
        ...(int(o.dl, 1_000) != null ? { dl: int(o.dl, 1_000)! } : {}),
        ...(splits(o.sp) ? { sp: splits(o.sp) } : {}),
        ...(stepCounts(o.se) ? { se: stepCounts(o.se) } : {}),
        ...(stepCounts(o.sd) ? { sd: stepCounts(o.sd) } : {}),
        // A raid's room lines as the game printed them (lib/raidRooms reads the names and times).
        ...(roomLines(o.rm) ? { rm: roomLines(o.rm) } : {}),
      });
    } else if (o.k === 'fight' && o.out === 'death' && str(o.n, 64)) {
      // A death in a boss fight (lib/pluginFacts/match matchFight): only its encounter says anything.
      if (parseEncounter(o.enc)) out.push({ k: 'fight', n: o.n as string, out: 'death' });
    }
    // A re-sent fact: the tiles it already landed on.
    if (out.length > n && Array.isArray(o.done)) {
      const done = (o.done as unknown[]).filter((t): t is number => Number.isInteger(t) && Math.abs(t as number) <= 2_147_483_647).slice(0, 100);
      if (done.length) out[n].done = done;
    }
    // Its id, when it carries a well-formed one; a malformed id is no id (never a refused batch).
    // The fight behind a kill or a clear (lib/gearRules), cleaned to its id lists.
    if (out.length > n && o.k !== 'loot' && o.k !== 'value') {
      const enc = parseEncounter(o.enc);
      if (enc) out[n].enc = enc;
    }
    // Inside ToA, any fact: the invocations the party's tab last showed (lib/toaInvocations).
    if (out.length > n) {
      const inv = parseInvocationRead(o.enc);
      if (inv) out[n].inv = inv;
    }
    const id = out.length > n ? parseFactId(o.id) : null;
    if (id) out[n].id = id;
  }
  return out;
}
