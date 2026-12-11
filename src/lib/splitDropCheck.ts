// Splits: what a plugin drop is allowed to claim (pure, no database; lib/clanSplitsDb records it).
//
// The notify body is the client's word: any item id, any quantity, any source. A split's gp gates
// ranks, so before a drop becomes "split this?" the site checks it against its own tables:
//
//   - the item must be something that drops (the wiki drop tables, raid chests, the collection log);
//   - when the stated source is one the site knows, that source must drop the item, and the
//     quantity is held to the most it gives in one kill (a raid or chest unique: one);
//   - an item no table gives a quantity for counts as one.
//
// A drop whose source the site couldn't check (none sent, a casket, a source outside the tables)
// is still recorded, marked unchecked: it can be split and thanked for, but its gp doesn't count
// toward a rank's "gp given in splits" (lib/clanSplitsDb splitTotals), the same as a /split value.

import clogData from '@/data/clog.json';
import droppableData from '@/data/droppableItems.json';
import npcDrops from '@/data/npcDrops.json';
import raidRewards from '@/data/raidRewards.json';

type DropRow = { i?: number; q?: number; m?: number; n?: number; r?: number };

/** One source's items → the most of each it gives in one kill. */
type SourceTable = Map<number, number>;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

let sources: Map<string, SourceTable> | null = null;
/** Every item → the most any one source gives in a kill. */
let anyMax: Map<number, number> | null = null;
let droppable: Set<number> | null = null;

function rowMax(d: DropRow): number {
  const each = Math.max(1, d.n ?? d.q ?? 1);
  return each * Math.max(1, d.r ?? 1);
}

function put(table: SourceTable, id: number, max: number) {
  table.set(id, Math.max(table.get(id) ?? 0, max));
}

function build() {
  sources = new Map();
  anyMax = new Map();
  droppable = new Set();
  const data = droppableData as { combat?: number[]; other?: number[] };
  for (const id of [...(data.combat ?? []), ...(data.other ?? [])]) droppable.add(id);

  // Monster drop tables: "Vorkath#Post-quest" answers for "Vorkath".
  for (const [key, rows] of Object.entries(npcDrops as unknown as Record<string, DropRow[]>)) {
    const name = norm(key.split('#')[0]);
    const table = sources.get(name) ?? new Map<number, number>();
    for (const d of rows) {
      if (typeof d?.i !== 'number') continue;
      const max = rowMax(d);
      put(table, d.i, max);
      put(anyMax, d.i, max);
      droppable.add(d.i);
    }
    sources.set(name, table);
  }

  // Raid chests and collection-log activities: uniques, one at a time. Named by the raid ("Chambers
  // of Xeric"), its label ("… (challenge mode)") and its chest ("Ancient chest").
  const chest = (name: string, ids: number[]) => {
    const key = norm(name);
    if (!key) return;
    const table = sources!.get(key) ?? new Map<number, number>();
    for (const id of ids) {
      if (!table.has(id)) table.set(id, 1);
      droppable!.add(id);
    }
    sources!.set(key, table);
  };
  for (const r of Object.values(raidRewards as unknown as Record<string, { label?: string; chest?: string; items?: DropRow[] }>)) {
    const ids = (r.items ?? []).map((d) => d.i).filter((i): i is number => typeof i === 'number');
    if (r.label) {
      chest(r.label, ids);
      chest(r.label.replace(/\s*\([^)]*\)\s*$/, ''), ids);
    }
    if (r.chest) chest(r.chest, ids);
  }
  const activities = (clogData as { activities?: Record<string, { id?: number }[]> }).activities ?? {};
  for (const [name, items] of Object.entries(activities)) {
    const ids = items.map((it) => it.id).filter((i): i is number => typeof i === 'number');
    chest(name, ids);
    // The log's "Barrows Chests" is the game's "Barrows".
    if (/\schests?$/i.test(name)) chest(name.replace(/\s+chests?$/i, ''), ids);
  }
}

function tables() {
  if (!sources) build();
  return { sources: sources!, anyMax: anyMax!, droppable: droppable! };
}

/** The most of an item one source gives in a kill; the noted form (id + 1) counts as the item. */
function inTable(table: SourceTable, id: number): number | null {
  return table.get(id) ?? table.get(id + 1) ?? null;
}

export interface VettedSplitItem {
  itemId: number;
  qty: number;
  /** The stated source is one the site knows, and it drops this item. */
  checked: boolean;
}

/**
 * A plugin drop item as the site will record it, or null when it can't be a real drop: an id that
 * isn't a positive whole number, an item nothing drops, or a known source that doesn't drop it.
 */
export function vetPluginSplitItem(itemId: unknown, qty: unknown, source: unknown): VettedSplitItem | null {
  if (typeof itemId !== 'number' || !Number.isInteger(itemId) || itemId <= 0) return null;
  const t = tables();
  const asked = typeof qty === 'number' && Number.isFinite(qty) && qty >= 1 ? Math.floor(qty) : 1;
  const from = typeof source === 'string' ? t.sources.get(norm(source)) : undefined;
  if (from) {
    const max = inTable(from, itemId);
    if (max == null) return null;
    return { itemId, qty: Math.min(asked, max), checked: true };
  }
  if (!t.droppable.has(itemId)) return null;
  const max = inTable(t.anyMax, itemId) ?? 1;
  return { itemId, qty: Math.min(asked, max), checked: false };
}

/** The `source` a split row is stored with: only a checked drop's gp counts toward rank needs. */
export const PLUGIN_SPLIT = 'plugin';
export const PLUGIN_SPLIT_UNCHECKED = 'plugin_unchecked';

// ── Staff check ──────────────────────────────────────────────────────────────────────────────────
//
// Clans take a picture of the drop as proof. A plugin drop from a source the site checked, posted
// with its screenshot to the clan's own channel, counts once each named person confirms (as before).
// Anything without that picture (a plugin drop with no screenshot or an unchecked source, every typed
// /split: Discord's /split takes no image) also waits for a clan moderator before it counts at all.

/** clan_splits.staff_check: null = no staff check needed. */
export type StaffCheck = 'waiting' | 'approved' | 'rejected';

/** What a new split waits on. `proofUrl`: the posted screenshot's Discord message, when there is one. */
export function staffCheckFor(split: { source: string; proofUrl: string | null }): StaffCheck | null {
  // A checked plugin drop, or a typed /split, with its screenshot posted in the clan's own channel.
  if ((split.source === PLUGIN_SPLIT || split.source === MANUAL_SPLIT) && safeProofUrl(split.proofUrl)) return null;
  return 'waiting';
}

/** A typed /split (Discord or the site). */
export const MANUAL_SPLIT = 'manual';

/** The biggest screenshot /split takes: the plugin's own cap. */
export const MAX_SPLIT_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const ATTACHMENT_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

/**
 * A /split screenshot the site will fetch and re-post, or null. Only a picture Discord itself holds
 * (its own CDN, over https), of a known image type and size: the URL comes in the signed interaction,
 * but nothing else is fetched on a member's say-so. The filename is ours.
 */
export function splitImage(att: { content_type?: unknown; size?: unknown; url?: unknown } | null | undefined): { url: string; filename: string; contentType: string } | null {
  if (!att) return null;
  const type = typeof att.content_type === 'string' ? att.content_type.split(';')[0].trim().toLowerCase() : '';
  const ext = IMAGE_TYPES[type];
  if (!ext) return null;
  if (typeof att.size !== 'number' || att.size <= 0 || att.size > MAX_SPLIT_IMAGE_BYTES) return null;
  if (typeof att.url !== 'string') return null;
  let u: URL;
  try {
    u = new URL(att.url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !ATTACHMENT_HOSTS.has(u.hostname) || u.username || u.password || u.port) return null;
  return { url: u.toString(), filename: `split.${ext}`, contentType: type };
}

/** Whether a split counts toward points, split counts and rank needs (confirmed shares aside). */
export function staffLetsCount(check: string | null | undefined, source: string): boolean {
  if (check === 'approved') return true;
  // An unchecked plugin source always needs a moderator: no check recorded fails closed.
  return check == null && source !== PLUGIN_SPLIT_UNCHECKED;
}

/** Whether a split's gp counts toward "gp given in splits": only a value the site priced itself. */
export function gpCounts(source: string): boolean {
  return source === PLUGIN_SPLIT || source === PLUGIN_SPLIT_UNCHECKED;
}

const SNOWFLAKE = /^\d{5,25}$/;

/** A Discord message link, or null when any id isn't one. */
export function discordMessageLink(guildId: unknown, channelId: unknown, messageId: unknown): string | null {
  if (typeof guildId !== 'string' || typeof channelId !== 'string' || typeof messageId !== 'string') return null;
  if (![guildId, channelId, messageId].every((s) => SNOWFLAKE.test(s))) return null;
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

/** A stored proof link, only when it is one of ours (it's rendered as a link for members and staff). */
export function safeProofUrl(url: unknown): string | null {
  return typeof url === 'string' && /^https:\/\/discord\.com\/channels\/\d{5,25}\/\d{5,25}\/\d{5,25}$/.test(url) ? url : null;
}
