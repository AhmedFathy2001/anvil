/**
 * RuneLite's Player Indicators as its overlays draw it (PlayerIndicatorsService, PlayerIndicatorsOverlay,
 * PlayerIndicatorsTileOverlay, PlayerIndicatorsMinimapOverlay; adapted from RuneLite, BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md): who gets which colour (own player, friends, friends chat, team, clan, others,
 * each on, off or only in PvP), the friends chat rank or clan title icon beside the name, the name above
 * the head, at the model's centre or to its right, the tile, and the name on the minimap.
 *
 * The recorder sends, for the players it drew and only while the plugin is on, what picks the colour and
 * icon: `pi` {key: "flags,team,friends chat rank,clan title,name"} (flags 1 friend, 2 friends chat member,
 * 4 clan member; -1 no rank) and w "wilderness,PvP area". Party membership is not recorded: party members
 * get the colour their other flags give.
 */
import { IDX, type ReplayCache } from '../cache';
import { ByteBuffer } from '../rs/io/ByteBuffer';
import type { Argb, HighlightSetting, PlayerIndicators, PlayerNameLocation } from './parse';

/** What the recorder saw of a player: flags, team, friends chat rank (FriendsChatRank value), clan title id, name. */
export interface PlayerInfo {
  friend: boolean;
  friendsChat: boolean;
  clan: boolean;
  team: number;
  /** FriendsChatRank's value (-1 unranked or not found). */
  rank: number;
  /** ClanTitle id (-1 none). */
  title: number;
  name: string;
}

export interface PlayersTick {
  players: ReadonlyMap<string, PlayerInfo>;
  /** In the Wilderness or a PvP area (varbits 5963, 8121): settings set to PVP apply. */
  pvp: boolean;
}

const MAX_PLAYERS = 400;
const MAX_NAME = 64;

/** One tick's `pi`, or null when it isn't one. */
export function parsePlayersTick(v: unknown): PlayersTick | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const players = new Map<string, PlayerInfo>();
  let pvp = false;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (typeof raw !== 'string' || raw.length > 200) continue;
    if (k === 'w') {
      pvp = raw.split(',').some((x) => x.trim() === '1');
      continue;
    }
    if (players.size >= MAX_PLAYERS || !/^(me|p\d{1,6})$/.test(k)) continue;
    const parts = raw.split(',');
    if (parts.length < 5) continue;
    const [flags, team, rank, title] = parts.slice(0, 4).map((x) => (/^-?\d{1,6}$/.test(x) ? Number(x) : NaN));
    if (![flags, team, rank, title].every(Number.isFinite)) continue;
    const name = parts.slice(4).join(',').slice(0, MAX_NAME);
    players.set(k, { friend: (flags & 1) !== 0, friendsChat: (flags & 2) !== 0, clan: (flags & 4) !== 0, team, rank, title, name });
  }
  return { players, pvp };
}

/** Each tick's players as last sent (`pi` comes only when it changed); null before the first. */
export function playersTimeline(frames: readonly (readonly unknown[])[]): (PlayersTick | null)[] {
  let cur: PlayersTick | null = null;
  return frames.map((f) => {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui) && 'pi' in ui) cur = parsePlayersTick((ui as Record<string, unknown>).pi) ?? cur;
    return cur;
  });
}

/** What Player Indicators draws for a player: its colour, and the friends chat rank or clan title shown beside its name. */
export interface Decorations {
  colour: Argb;
  /** FriendsChatRank value: -1 unranked (no icon, and no clan icon either), null when not looked up. */
  rank: number | null;
  /** ClanTitle id, null when none. */
  title: number | null;
}

/** RuneLite's Text.sanitize: tags out, non-breaking spaces as spaces. */
export function sanitizeName(name: string): string {
  return name.replace(/<[^>]*>/g, '').replace(/ /g, ' ');
}

/**
 * PlayerIndicatorsService.getDecorations, then forEachPlayer's rule that a player without a colour is not
 * drawn: null when nothing shows for this player.
 */
export function decorations(cfg: PlayerIndicators, isMe: boolean, p: PlayerInfo, me: PlayerInfo | undefined, pvp: boolean): Decorations | null {
  const on = ([s]: [HighlightSetting, Argb]) => s === 'ENABLED' || (s === 'PVP' && pvp);
  let colour: Argb | null = null;
  if (isMe) {
    if (on(cfg.own)) colour = cfg.own[1];
  } else if (p.friend && on(cfg.friends)) colour = cfg.friends[1];
  else if (p.friendsChat && on(cfg.friendsChat)) colour = cfg.friendsChat[1];
  else if (p.team > 0 && me?.team === p.team && on(cfg.team)) colour = cfg.team[1];
  else if (p.clan && on(cfg.clan)) colour = cfg.clan[1];
  else if (!p.friendsChat && !p.clan && on(cfg.others)) colour = cfg.others[1];
  if (colour == null) return null;
  const rank = p.friendsChat && cfg.friendsChatRanks ? p.rank : null;
  const title = p.clan && cfg.clanRanks && p.title >= 0 ? p.title : null;
  return { colour, rank, title };
}

/** PlayerIndicatorsOverlay: how high on the model the name goes (game units), null when names are off. */
export function nameHeight(place: PlayerNameLocation, logicalHeight: number): number | null {
  if (place === 'DISABLED') return null;
  return place === 'MODEL_CENTER' || place === 'MODEL_RIGHT' ? Math.trunc(logicalHeight / 2) : logicalHeight + 40;
}

/** ChatIconManager's icons are 11 x 11; friends chat ones carry a 1-pixel (33, 33, 33) outline. */
export const RANK_ICON_SIZE = 11;
const OUTLINE = 0x212121;

/**
 * Where PlayerIndicatorsOverlay puts the name's left and the rank icon, given the text's anchor (`x`,
 * baseline `y`, where getCanvasTextLocation put it), the text's width and height (font height less its
 * descent), and the icon's size (null: no icon). Game pixels.
 */
export function nameLayout(place: PlayerNameLocation, x: number, y: number, textWidth: number, textHeight: number, icon: [number, number] | null): { textX: number; icon: [number, number] | null } {
  // getCanvasTextLocation centres the text on the point; "right of model" anchors an empty string, 10 to the right.
  let textX = place === 'MODEL_RIGHT' ? x + 10 : x - Math.trunc(textWidth / 2);
  if (!icon) return { textX, icon: null };
  const [iw, ih] = icon;
  const margin = place === 'MODEL_RIGHT' ? iw : Math.trunc(iw / 2);
  const negative = place === 'MODEL_RIGHT' ? 0 : Math.trunc(iw / 2);
  const at: [number, number] = [textX - negative - 1, y - Math.trunc(textHeight / 2) - Math.trunc(ih / 2)];
  textX += margin;
  return { textX, icon: at };
}

/**
 * A rank sprite as ChatIconManager makes it: centred on an 11 x 11 canvas (ImageUtil.resizeCanvas), and for
 * friends chat ranks outlined (ImageUtil.outlineImage: the four neighbours of each drawn pixel, not the
 * corners, in (33, 33, 33)). RGBA in, RGBA out.
 */
export function rankIconPixels(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, outline: boolean): Uint8ClampedArray<ArrayBuffer> {
  const S = RANK_ICON_SIZE;
  const ox = Math.trunc(S / 2) - Math.trunc(w / 2);
  const oy = Math.trunc(S / 2) - Math.trunc(h / 2);
  const out = new Uint8ClampedArray(new ArrayBuffer(S * S * 4));
  const put = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x < 0 || y < 0 || x >= S || y >= S || !a) return;
    const k = (y * S + x) * 4;
    // Drawn over what is there (Graphics2D.drawImage, source over).
    const da = out[k + 3] / 255;
    const sa = a / 255;
    const oa = sa + da * (1 - sa);
    out[k] = Math.round((r * sa + out[k] * da * (1 - sa)) / oa);
    out[k + 1] = Math.round((g * sa + out[k + 1] * da * (1 - sa)) / oa);
    out[k + 2] = Math.round((b * sa + out[k + 2] * da * (1 - sa)) / oa);
    out[k + 3] = Math.round(oa * 255);
  };
  if (outline)
    for (const [dx, dy] of [
      [-1, 0],
      [0, -1],
      [0, 1],
      [1, 0],
    ])
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3]) put(ox + x + dx, oy + y + dy, OUTLINE >> 16, (OUTLINE >> 8) & 0xff, OUTLINE & 0xff, 255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      put(ox + x, oy + y, rgba[k], rgba[k + 1], rgba[k + 2], rgba[k + 3]);
    }
  return out;
}

/** Config group of enums, and the two ChatIconManager reads: friends chat rank -> sprite, clan title -> sprite. */
export const ENUM_GROUP = 8;
export const FRIENDS_CHAT_RANK_ICONS = 1543;
export const CLAN_RANK_GRAPHIC = 3798;

/** An int-valued enum (EnumLoader): key -> value; null when it isn't one. */
export function decodeIntEnum(data: Int8Array): Map<number, number> | null {
  const b = new ByteBuffer(data);
  let out: Map<number, number> | null = null;
  while (b.remaining > 0) {
    const op = b.readUnsignedByte();
    if (op === 0) break;
    if (op === 1 || op === 2) b.readUnsignedByte();
    else if (op === 3) b.readString();
    else if (op === 4) b.readInt();
    else if (op === 5) {
      const n = b.readUnsignedShort();
      for (let i = 0; i < n; i++) {
        b.readInt();
        b.readString();
      }
    } else if (op === 6) {
      const n = b.readUnsignedShort();
      out = new Map();
      for (let i = 0; i < n; i++) out.set(b.readInt(), b.readInt());
    } else return out;
  }
  return out;
}

/** A sprite's own pixels (not its canvas): what RuneLite's SpriteManager hands out. */
export interface RankSprite {
  width: number;
  height: number;
  rgba: Uint8ClampedArray | Uint8Array;
}

/** The friends chat rank and clan title icons, from the cache (prefetchPlayerIndicators first). */
export class RankIcons {
  private enums = new Map<number, Map<number, number> | null>();
  private made = new Map<string, HTMLCanvasElement | null>();

  constructor(
    private readonly cache: ReplayCache,
    private readonly sprite: (id: number) => RankSprite | null,
  ) {}

  private value(enumId: number, key: number): number | null {
    if (!this.enums.has(enumId)) {
      let m: Map<number, number> | null = null;
      try {
        const f = this.cache.configArchive(ENUM_GROUP).getFile(enumId);
        m = f ? decodeIntEnum(f.data) : null;
      } catch {
        m = null;
      }
      this.enums.set(enumId, m);
    }
    return this.enums.get(enumId)?.get(key) ?? null;
  }

  /** The icon for a friends chat rank (`fc`) or clan title, or null. */
  icon(kind: 'fc' | 'clan', id: number): HTMLCanvasElement | null {
    const key = `${kind}${id}`;
    if (this.made.has(key)) return this.made.get(key) ?? null;
    let out: HTMLCanvasElement | null = null;
    const sid = this.value(kind === 'fc' ? FRIENDS_CHAT_RANK_ICONS : CLAN_RANK_GRAPHIC, id);
    const s = sid != null && sid >= 0 ? this.sprite(sid) : null;
    if (s && typeof document !== 'undefined') {
      const px = rankIconPixels(s.rgba, s.width, s.height, kind === 'fc');
      out = document.createElement('canvas');
      out.width = out.height = RANK_ICON_SIZE;
      out.getContext('2d')?.putImageData(new ImageData(px, RANK_ICON_SIZE, RANK_ICON_SIZE), 0, 0);
    }
    this.made.set(key, out);
    return out;
  }
}

/** Fetches the enums and rank sprites a replay's Player Indicators shows (only when it shows any). */
export async function prefetchPlayerIndicators(cache: ReplayCache, frames: readonly (readonly unknown[])[], signal?: AbortSignal): Promise<void> {
  const fc = new Set<number>();
  const clan = new Set<number>();
  for (const t of playersTimeline(frames))
    if (t)
      for (const p of t.players.values()) {
        if (p.friendsChat && p.rank >= 0) fc.add(p.rank);
        if (p.clan && p.title >= 0) clan.add(p.title);
      }
  if (!fc.size && !clan.size) return;
  await cache.store.fetchGroups([[IDX.META, IDX.CONFIGS], [IDX.CONFIGS, ENUM_GROUP]], signal);
  const sprites = new Set<number>();
  for (const [e, keys] of [
    [FRIENDS_CHAT_RANK_ICONS, fc],
    [CLAN_RANK_GRAPHIC, clan],
  ] as const) {
    try {
      const f = cache.configArchive(ENUM_GROUP).getFile(e);
      const m = f ? decodeIntEnum(f.data) : null;
      for (const k of keys) {
        const v = m?.get(k);
        if (v != null && v >= 0) sprites.add(v);
      }
    } catch {
      /* no icons */
    }
  }
  if (sprites.size) await cache.store.fetchGroups([...sprites].map((s) => [IDX.SPRITES, s] as const), signal);
}

/** A name PlayerIndicatorsMinimapOverlay writes: where the player is (world, 1/128 tile), the text, its colour. */
export interface MinimapName {
  x: number;
  y: number;
  text: string;
  colour: Argb;
}

/** Actor.getMinimapLocation's reach (local units): no name past it. */
const MINIMAP_REACH = 6400;

/**
 * The names on the minimap (drawMinimapNames): each player Player Indicators colours, the name as the
 * client has it (non-breaking spaces as spaces, tags left), within 50 tiles of the player.
 */
export function minimapNames(cfg: PlayerIndicators | null, pt: PlayersTick | null, at: readonly { key: string; x: number; y: number }[], me: { x: number; y: number } | null): MinimapName[] {
  if (!cfg?.minimapNames || !pt || !me) return [];
  const own = pt.players.get('me');
  const out: MinimapName[] = [];
  for (const a of at) {
    const p = pt.players.get(a.key);
    const d = p ? decorations(cfg, a.key === 'me', p, own, pt.pvp) : null;
    const dx = a.x - me.x;
    const dy = a.y - me.y;
    if (!p || !d || dx * dx + dy * dy >= MINIMAP_REACH * MINIMAP_REACH) continue;
    out.push({ x: a.x, y: a.y, text: p.name.replace(/ /g, ' '), colour: d.colour });
  }
  return out;
}
