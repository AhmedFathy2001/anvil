/**
 * Loot on a replay's tape: what an NPC dropped for you, and the game's own loot lines. Items the
 * player puts down themselves, a player's death pile and anything else that appears on the floor
 * are not loot. Two signals:
 *
 *  - ground items appearing at or near an NPC that just went down (lib/studio/deaths), within a few
 *    ticks of its fall, unless the player dropped the same item at their own feet a moment before;
 *  - the chatbox: "Valuable drop: 19 x Battlestaff (148,637 coins)", "Untradeable drop: X",
 *    "New item added to your collection log: X", a pet ("You have a funny feeling like you're being
 *    followed."), a raid's purple ("<name> found something special: X", "Special loot: X") and
 *    "Your loot is worth N coins".
 *
 * A loot moment carries its value (gp, when known) and whether it is rare: pets, raid uniques,
 * collection log items and clue scrolls count whatever their value. The caller decides the value a
 * drop must reach (LOOT_MIN_DEFAULT). Pure and defensive: the tape is untrusted.
 */
import { formatGp } from '@/lib/itemPrices';

import type { Death } from './deaths';

/** What the caller knows of an item (the cache's name, the GE's or the cache's value). */
export interface ItemFacts {
  name: string | null;
  /** gp for one, null when it has none (untradeable, or prices unknown). */
  value: number | null;
  /** A pet, raid unique, collection log item or clue scroll: a moment whatever it is worth. */
  rare: boolean;
}

export interface LootOptions {
  /** The item's facts by id (noted ids resolve to the item). */
  item?: (id: number) => ItemFacts | null | undefined;
  /** Whether an item named so (from a chat line) is rare; defaults to clue scrolls only. */
  rareName?: (name: string) => boolean;
  /** The raid a chest's loot is from when the tape's own lines don't say ("Theatre of Blood"). */
  place?: string | null;
}

export interface Loot {
  tick: number;
  label: string;
  /** gp, when known. */
  value: number | null;
  rare: boolean;
}

/** The value a drop must reach to be a moment, unless it is rare (the game's own default is 1 gp; most people raise it). */
export const LOOT_MIN_DEFAULT = 100_000;
/** The thresholds offered in the session player. */
export const LOOT_MIN_CHOICES = [10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000] as const;
/** Loot below this is never kept with a session's moments (the lowest threshold offered). */
export const LOOT_KEEP_MIN = LOOT_MIN_CHOICES[0];

/** Ticks after an NPC's fall its drop may land (the death animation plays first). */
const LOOT_AFTER = 20;
const LOOT_BEFORE = 1;
/** Tiles from the NPC's middle its drop may land (a big boss drops on its south-west tile). */
const LOOT_TILES = 5;
/** Ticks an item you put down stays "yours" on your tile. */
const OWN_DROP_TICKS = 3;
const MAX_LOOT = 200;
const MAX_FRAMES = 20_000;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const plain = (s: string) => s.replace(/<[^>]*>|@[a-z_]+@/g, '').replace(/ /g, ' ').trim();

/** Clue scrolls and their boxes, bottles, geodes and nests: always a moment. */
export const isClueName = (name: string) => /^(?:clue scroll|scroll box|clue bottle|clue geode|clue nest|reward casket)\b/i.test(name.trim());

/** Whether a loot moment shows at threshold `min`. */
export const lootShown = (value: number | null | undefined, rare: boolean | undefined, min: number): boolean => !!rare || (value != null && value >= min);

/** A loot line of the chatbox, or null. */
export function chatLoot(type: number, text: string, opts: LootOptions = {}): { name: string; label: string; value: number | null; rare: boolean; worth?: true } | null {
  // Game messages only: a player can type any of these words. A chest's worth line comes as an engine message (11).
  if (type !== 0 && type !== 11) return null;
  const t = plain(text);
  if (type !== 0 && !/^Your loot is worth/i.test(t)) return null;
  const rareName = (n: string) => isClueName(n) || !!opts.rareName?.(n);
  let m = /^Valuable drop: (?:(\d[\d,]*) x )?(.{1,60}?) \((\d[\d,]*) coins\)/i.exec(t);
  if (m) {
    const name = m[2].trim();
    const value = Number(m[3].replace(/,/g, ''));
    const qty = m[1] ? `${m[1]} x ` : '';
    return { name, label: `${qty}${name} (${formatGp(value)})`, value, rare: rareName(name) };
  }
  m = /^Untradeable drop: (?:(\d[\d,]*) x )?(.{1,60}?)\.?$/i.exec(t);
  if (m) {
    const name = m[2].trim();
    // The game tells of every untradeable drop (a raid's room items too): only the rare ones are moments.
    return rareName(name) ? { name, label: name, value: null, rare: true } : null;
  }
  m = /^New item added to your collection log: (.{1,60}?)\.?$/i.exec(t);
  if (m) return { name: m[1].trim(), label: m[1].trim(), value: null, rare: true };
  if (/^You (?:have a funny feeling like you(?:'re being| would have been) followed|feel something weird sneaking into your backpack)/i.test(t)) {
    return { name: 'Pet', label: 'Pet drop', value: null, rare: true };
  }
  m = /^(.{1,12}?) found something special: (.{1,60}?)\.?$/i.exec(t) ?? /^Special loot: (.{1,60}?)\.?$/i.exec(t);
  if (m) {
    const name = (m[2] ?? m[1]).trim();
    return { name, label: m[2] ? `${m[1].trim()} found ${name}` : name, value: null, rare: true };
  }
  m = /^Your loot is worth (?:approximately |around )?(\d[\d,]*) coins/i.exec(t);
  if (m) {
    const value = Number(m[1].replace(/,/g, ''));
    return { name: '', label: `Loot worth ${formatGp(value)}`, value, rare: false, worth: true };
  }
  return null;
}

/** The raids whose names the game's own lines carry ("Your completed Theatre of Blood count is: 87."). */
const RAID_WORDS: [RegExp, string][] = [
  [/\bTheatre of Blood\b|\brewards from the Theatre\b/i, 'Theatre of Blood'],
  [/\bChambers of Xeric\b|^Congratulations - your raid is complete!/i, 'Chambers of Xeric'],
  [/\bTombs of Amascut\b/i, 'Tombs of Amascut'],
];

/** The raid a game message names, or null. */
export function raidNamed(text: string): string | null {
  const t = plain(text);
  // Anvil's own lines ("[Anvil] Boss Rush: Chambers of Xeric + ...") name raids that aren't this one.
  if (/^\[Anvil\b/.test(t)) return null;
  for (const [re, name] of RAID_WORDS) if (re.test(t)) return name;
  return null;
}

/** Ticks apart the lines of one chest (its worth line and each valuable item) may land. */
const CHEST_TICKS = 2;

/**
 * Loot lines told together (a raid chest, a barrows chest, one boss's several valuable items) as one
 * moment: "Theatre of Blood loot: 360k (625 x Blood rune, 165 x Adamantite ore)". Its value is the
 * game's worth line when there is one, else its items' sum. A rare line stays its own moment.
 */
export function joinChestLines<T extends { tick: number; label: string; value: number | null; rare: boolean; name: string; worth?: true }>(lines: readonly T[], place: (tick: number) => string | null): (T | Loot)[] {
  const out: (T | Loot)[] = [];
  let group: T[] = [];
  const flush = () => {
    if (!group.length) return;
    const worth = group.find((l) => l.worth);
    if (group.length === 1 && !worth) {
      out.push(group[0]);
    } else {
      const items = group.filter((l) => !l.worth);
      const sum = items.reduce((t, l) => t + (l.value ?? 0), 0);
      const value = worth?.value ?? (items.some((l) => l.value != null) ? sum : null);
      const where = place(group[0].tick);
      const head = `${where ? `${where} loot` : worth ? 'Chest loot' : 'Loot'}${value != null ? `: ${formatGp(value)}` : ''}`;
      const names = items.map((l) => l.label.replace(/ \([^)]*\)$/, ''));
      let list = '';
      for (let i = 0; i < names.length; i++) {
        const left = names.length - i - 1;
        const next = `${list ? `${list}, ` : ''}${names[i]}`;
        const tail = left ? `, ${left} more` : '';
        if (`${head} (${next}${tail})`.length > 80 && list) {
          list += `, ${names.length - i} more`;
          break;
        }
        list = next;
      }
      out.push({ tick: group[0].tick, label: list ? `${head} (${list})` : head, value, rare: false });
    }
    group = [];
  };
  for (const l of lines) {
    if (l.rare) {
      out.push(l);
      continue;
    }
    if (group.length && l.tick - group[group.length - 1].tick > CHEST_TICKS) flush();
    group.push(l);
  }
  flush();
  return out.sort((a, b) => a.tick - b.tick || Number(a.rare) - Number(b.rare));
}

/** Ground items of a frame's `gi` list ([id, qty, x, y, plane] flattened, tiles). */
function groundItems(v: unknown): { id: number; qty: number; x: number; y: number; key: string }[] {
  if (!Array.isArray(v)) return [];
  const out: { id: number; qty: number; x: number; y: number; key: string }[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i + 4 < v.length && out.length < 500; i += 5) {
    const id = num(v[i]);
    if (id == null || id < 0) continue;
    const x = num(v[i + 2]) ?? 0;
    const y = num(v[i + 3]) ?? 0;
    // The same item twice on one tile is two stacks: keyed by how many came before.
    const base = `${id}@${x},${y}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ id, qty: Math.max(1, num(v[i + 1]) ?? 1), x, y, key: `${base}#${n}` });
  }
  return out;
}

/** An inventory's counts by item id (the tape's inv: [id, qty, ...]). */
function invCounts(v: unknown): Map<number, number> {
  const out = new Map<number, number>();
  if (!Array.isArray(v)) return out;
  for (let i = 0; i + 1 < v.length && i < 120; i += 2) {
    const id = num(v[i]);
    const q = num(v[i + 1]);
    if (id == null || id < 0 || q == null || q <= 0) continue;
    out.set(id, (out.get(id) ?? 0) + q);
  }
  return out;
}

/**
 * The loot on a tape, oldest first. `deaths` are the tape's (lib/studio/deaths replayDeaths): only
 * NPCs' falls drop loot.
 */
export function replayLoot(frames: readonly (readonly unknown[])[], deaths: readonly Death[], opts: LootOptions = {}): Loot[] {
  if (!Array.isArray(frames) || !frames.length) return [];
  const falls = deaths.filter((d) => d.npcId >= 0 && d.key);
  // Where each fallen NPC last stood (tiles), from the tick it fell back.
  const where = new Map<Death, { x: number; y: number }>();
  for (const d of falls) {
    for (let i = Math.min(d.tick, frames.length - 1); i >= 0 && i >= d.tick - 10; i--) {
      const f = frames[i];
      const a = Array.isArray(f) && Array.isArray(f[2]) ? (f[2] as unknown[]).find((r) => Array.isArray(r) && r[0] === d.key) : null;
      if (Array.isArray(a)) {
        where.set(d, { x: (num(a[2]) ?? 0) / 128, y: (num(a[3]) ?? 0) / 128 });
        break;
      }
    }
  }

  type Stack = { tick: number; id: number; qty: number; fall: Death };
  const stacks: Stack[] = [];
  const chat: (Loot & { name: string; worth?: true })[] = [];
  /** The raid the game last named, by tick (a chest's loot comes after its completion lines). */
  const raidAt: [number, string][] = [];
  let ground: Set<string> | null = null;
  let inv: Map<number, number> | null = null;
  /** Items that left the inventory lately: id -> tick. */
  const putDown = new Map<number, number>();
  let me: { x: number; y: number } | null = null;

  for (let i = 0; i < frames.length && i < MAX_FRAMES; i++) {
    const f = frames[i];
    if (!Array.isArray(f)) continue;
    const actors = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
    const mine = actors.find((a) => Array.isArray(a) && a[0] === 'me');
    if (Array.isArray(mine)) me = { x: (num(mine[2]) ?? 0) / 128, y: (num(mine[3]) ?? 0) / 128 };
    const ui = obj(f[5]);
    if (!ui) continue;

    if ('inv' in ui) {
      const now = invCounts(ui.inv);
      if (inv) for (const [id, q] of inv) if ((now.get(id) ?? 0) < q && putDown.size < 500) putDown.set(id, i);
      inv = now;
    }

    if ('gi' in ui) {
      const items = groundItems(ui.gi);
      if (ground) {
        for (const it of items) {
          if (ground.has(it.key)) continue;
          // Put down by the player: at their feet, just after it left their inventory.
          const own = putDown.get(it.id);
          if (own != null && i - own <= OWN_DROP_TICKS && me && Math.abs(it.x - Math.floor(me.x)) <= 1 && Math.abs(it.y - Math.floor(me.y)) <= 1) continue;
          let best: Death | null = null;
          let bestD = Infinity;
          for (const d of falls) {
            if (i < d.tick - LOOT_BEFORE || i > d.tick + LOOT_AFTER) continue;
            const p = where.get(d);
            if (!p) continue;
            const dist = Math.max(Math.abs(it.x - p.x), Math.abs(it.y - p.y));
            if (dist <= LOOT_TILES && dist < bestD) {
              best = d;
              bestD = dist;
            }
          }
          if (best && stacks.length < MAX_LOOT * 8) stacks.push({ tick: i, id: it.id, qty: it.qty, fall: best });
        }
      }
      ground = new Set(items.map((x) => x.key));
    }

    // The first tick's lines were already in the chatbox.
    if (i > 0 && Array.isArray(ui.chat)) {
      for (const l of (ui.chat as unknown[]).slice(0, 40)) {
        if (!Array.isArray(l) || typeof l[2] !== 'string') continue;
        const type = num(l[0]) ?? -1;
        const c = chatLoot(type, l[2], opts);
        if (c && chat.length < MAX_LOOT) chat.push({ tick: i, ...c });
        const raid = (type === 0 || type === 11) && (typeof l[1] !== 'string' || !l[1]) ? raidNamed(l[2]) : null;
        if (raid && raidAt.length < MAX_LOOT) raidAt.push([i, raid]);
      }
    }
  }

  // Told twice (a collection log line and a valuable drop line of one item): one moment, the richer words kept.
  const told: (Loot & { name: string; worth?: true })[] = [];
  for (const c of chat) {
    const twin = c.name ? told.find((o) => o.name.toLowerCase() === c.name.toLowerCase() && Math.abs(o.tick - c.tick) <= 15) : null;
    if (!twin) {
      told.push(c);
      continue;
    }
    twin.rare ||= c.rare;
    if (c.value != null && (twin.value == null || c.value > twin.value)) {
      twin.value = c.value;
      twin.label = c.label;
    }
  }

  // A chest's lines (or one fall's several valuable items) as one moment, named by the raid the game names nearest before it (else after).
  const place = (tick: number) => {
    let name: string | null = null;
    for (const [t, n] of raidAt) if (t <= tick + CHEST_TICKS) name = n;
    // Else the first named after it ("You leave the Tombs of Amascut.").
    return name ?? raidAt.find(([t]) => t > tick)?.[1] ?? opts.place ?? null;
  };
  // Each fall's stacks as one moment, minus those a chat line already tells of.
  const out: Loot[] = joinChestLines(told, place).map(({ tick, label, value, rare }) => ({ tick, label, value, rare }));
  const byFall = new Map<Death, Stack[]>();
  for (const s of stacks) {
    const list = byFall.get(s.fall);
    if (list) list.push(s);
    else byFall.set(s.fall, [s]);
  }
  for (const list of byFall.values()) {
    const items = list
      .map((s) => {
        const facts = opts.item?.(s.id) ?? null;
        const name = facts?.name ?? null;
        return { ...s, name, value: facts?.value != null ? facts.value * s.qty : null, rare: !!facts?.rare || (name != null && isClueName(name)) };
      })
      .filter((s) => !(s.name && told.some((c) => c.name && c.name.toLowerCase() === s.name!.toLowerCase() && Math.abs(c.tick - s.tick) <= 15)));
    if (!items.length) continue;
    items.sort((a, b) => Number(b.rare) - Number(a.rare) || (b.value ?? -1) - (a.value ?? -1));
    const lead = items[0];
    const known = items.filter((s) => s.value != null);
    const total = known.length ? known.reduce((t, s) => t + (s.value ?? 0), 0) : null;
    const name = lead.name ? `${lead.qty > 1 ? `${lead.qty} x ` : ''}${lead.name}` : items.length > 1 ? `${items.length} items` : 'An item';
    const more = lead.name && items.length > 1 ? ` and ${items.length - 1} more` : '';
    out.push({ tick: Math.min(...items.map((s) => s.tick)), label: `${name}${more}${total != null ? ` (${formatGp(total)})` : ''}`, value: total, rare: items.some((s) => s.rare) });
  }
  return out.sort((a, b) => a.tick - b.tick).slice(0, MAX_LOOT);
}
