/**
 * RuneLite's Entity Hider as the streamer's client applied it (EntityHiderPlugin.shouldDraw and EntityHiderConfig;
 * adapted from RuneLite, BSD-2-Clause, see THIRD_PARTY_NOTICES.md). Pure.
 *
 * The plugin decides per actor twice: its model (3D) and its 2D elements, which are the client's own overhead text,
 * health bar, hitsplats and overhead icons (prayer, skull). RuneLite's plugin overlays (Player Indicators' names,
 * NPC Indicators' outlines) and the minimap dots aren't asked, so they still draw for a hidden actor, in the client
 * and here.
 *
 * What it reads:
 *  - its settings, in the recorded plugin settings (`rl`): "entityhider" present while the plugin is on, each switch
 *    as "entityhider.<key>", RuneLite's default when not stored;
 *  - from each actor's row: its key (me, p<id>, n<index>), NPC id (thralls, random events) and whom it is
 *    interacting with (attackers: the 17th field is "me");
 *  - `eh` {key: facts}: what the row lacks (Reel's SceneTape.hiderFacts), sent only while the plugin is on and only
 *    on change: a player 1 friend, 2 friends chat member, 4 clan member, 8 ignored, 16 party member, 128 no name;
 *    an NPC 32 someone else's pet, 64 dying (NpcUtil.isDying).
 * Old tapes have none of it: everything shows.
 *
 * Projectiles go with "Hide projectiles"; with "Hide dead NPCs" the Nylocas death graphics go too. Boats ("Hide
 * boats") aren't drawn by the viewer, so that switch does nothing here.
 */
import { settingsMap } from './overlays/parse';
import { MAX_GAP_TICKS } from './actors';

export interface EntityHiderConfig {
  others: boolean;
  others2D: boolean;
  party: boolean;
  friends: boolean;
  friendsChat: boolean;
  clan: boolean;
  ignores: boolean;
  local: boolean;
  local2D: boolean;
  npcs: boolean;
  npcs2D: boolean;
  pets: boolean;
  attackers: boolean;
  projectiles: boolean;
  deadNpcs: boolean;
  thralls: boolean;
  randomEvents: boolean;
}

/** The config keys and RuneLite's defaults (EntityHiderConfig). */
const KEYS: Record<keyof EntityHiderConfig, [string, boolean]> = {
  others: ['hidePlayers', true],
  others2D: ['hidePlayers2D', true],
  party: ['hidePartyMembers', false],
  friends: ['hideFriends', false],
  friendsChat: ['hideClanMates', false],
  clan: ['hideClanChatMembers', false],
  ignores: ['hideIgnores', false],
  local: ['hideLocalPlayer', false],
  local2D: ['hideLocalPlayer2D', false],
  npcs: ['hideNPCs', false],
  npcs2D: ['hideNPCs2D', false],
  pets: ['hidePets', false],
  attackers: ['hideAttackers', false],
  projectiles: ['hideProjectiles', false],
  deadNpcs: ['hideDeadNpcs', false],
  thralls: ['hideThralls', false],
  randomEvents: ['hideRandomEvents', false],
};

export const EH_FRIEND = 1;
export const EH_FRIENDS_CHAT = 2;
export const EH_CLAN = 4;
export const EH_IGNORED = 8;
export const EH_PARTY = 16;
export const EH_PET = 32;
export const EH_DYING = 64;
export const EH_NO_NAME = 128;

/** Thralls, Arceuus and the Leagues imp look (EntityHiderPlugin.THRALL_IDS). */
export const THRALL_IDS: ReadonlySet<number> = new Set([10878, 10879, 10880, 10881, 10882, 10883, 10884, 10885, 10886, 15701, 15702, 15703, 15704, 15705, 15706, 15707, 15708, 15709]);

/** Random event NPCs (EntityHiderPlugin.RANDOM_EVENT_NPC_IDS). */
export const RANDOM_EVENT_IDS: ReadonlySet<number> = new Set([
  6747, 5426, 307, 314, 322, 6749, 390, 6754, 6744, 6748, 5429, 5430, 5431, 5432, 312, 13445, 13446, 13443, 13444, 326, 327, 5438, 5441, 6746, 5437, 5440, 6750, 6751, 6752, 6753, 5436, 5439, 380,
  6738, 6755, 375, 376, 5510, 6743, 12551, 12552,
]);

/** The Nylocas death graphics "Hide dead NPCs" takes out (SpotanimID.TOB_NYLOCAS_DEATH_*). */
export const NYLOCAS_DEATH_GFX: ReadonlySet<number> = new Set([1562, 1563, 1564, 1565, 1566, 1567]);

/** The plugin's settings from a recorded settings map, or null while it is off (or never recorded). */
export function entityHiderConfig(m: ReadonlyMap<string, string>): EntityHiderConfig | null {
  if (!m.has('entityhider')) return null;
  const out = {} as EntityHiderConfig;
  for (const [k, [key, def]] of Object.entries(KEYS) as [keyof EntityHiderConfig, [string, boolean]][]) {
    const v = m.get(`entityhider.${key}`);
    out[k] = v === undefined ? def : v === 'true';
  }
  return out;
}

/** An actor as the rules see it. */
export interface HiderActor {
  key: string;
  /** NPC id, -1 for a player. */
  npcId: number;
  /** The key of whom it is interacting with ("me": the local player), null when nobody. */
  interacting: string | null;
  /** `eh` facts (EH_*). */
  facts: number;
}

/** Whether the client draws the actor's model (`ui` false) or its 2D elements (`ui` true): EntityHiderPlugin.shouldDraw. */
export function shouldDraw(c: EntityHiderConfig, a: HiderActor, ui: boolean): boolean {
  if (a.npcId < 0) {
    if (a.facts & EH_NO_NAME) return true;
    if (a.key === 'me') return !(ui ? c.local2D : c.local);
    if (c.attackers && a.interacting === 'me') return false;
    if (a.facts & EH_PARTY) return !c.party;
    if (a.facts & EH_FRIEND) return !c.friends;
    if (a.facts & EH_FRIENDS_CHAT) return !c.friendsChat;
    if (a.facts & EH_CLAN) return !c.clan;
    if (a.facts & EH_IGNORED) return !c.ignores;
    return !(ui ? c.others2D : c.others);
  }
  if (a.facts & EH_PET) return !c.pets;
  // Dead NPCs can be interacting too, so this comes first.
  if (a.facts & EH_DYING && c.deadNpcs) return false;
  if (a.interacting === 'me') {
    let b = c.attackers;
    // Hide attackers follows the 2D or 3D NPC switch when either is on.
    if (c.npcs2D || c.npcs) b &&= ui ? c.npcs2D : c.npcs;
    return !b;
  }
  if (THRALL_IDS.has(a.npcId)) return !c.thralls;
  if (RANDOM_EVENT_IDS.has(a.npcId)) return !c.randomEvents;
  return !(ui ? c.npcs2D : c.npcs);
}

/** One tick of what the plugin hid. */
export interface HiddenTick {
  /** Actors whose model isn't drawn. */
  model: ReadonlySet<string>;
  /** Actors whose overhead text, health bar, hitsplats and overhead icons aren't drawn. */
  ui: ReadonlySet<string>;
  /** Projectiles hidden. */
  projectiles: boolean;
  /** The Nylocas death graphics hidden. */
  deathGfx: boolean;
}

/** One tick's `eh`, or null when it isn't one. */
export function parseHiderFacts(v: unknown): Map<string, number> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = new Map<string, number>();
  for (const [k, f] of Object.entries(v as Record<string, unknown>)) {
    if (out.size >= 400) break;
    if (/^(me|p\d{1,6}|n\d{1,6})$/.test(k) && typeof f === 'number' && Number.isInteger(f) && f > 0 && f < 256) out.set(k, f);
  }
  return out;
}

/**
 * Each tick's hidden actors (worked out once a tick, never a frame), null for a tick the plugin was off, or null
 * altogether for a replay that never had it on (old tapes, most streams). An actor the recorder left out for a
 * tick or two (a crowd; actors.ts bridges the gap) keeps the verdict it last had.
 */
export function entityHiddenByTick(frames: readonly (readonly unknown[])[]): (HiddenTick | null)[] | null {
  let cfg: EntityHiderConfig | null = null;
  let facts = new Map<string, number>();
  let any = false;
  const out: (HiddenTick | null)[] = new Array(frames.length).fill(null);
  // The latest verdict per actor: [tick seen, model hidden, 2D hidden].
  const seen = new Map<string, [number, boolean, boolean]>();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const u = f[5];
    if (u && typeof u === 'object' && !Array.isArray(u)) {
      const ui = u as Record<string, unknown>;
      if ('rl' in ui) cfg = entityHiderConfig(settingsMap(ui.rl));
      if ('eh' in ui) facts = parseHiderFacts(ui.eh) ?? facts;
    }
    if (!cfg) {
      seen.clear();
      continue;
    }
    any = true;
    const rows = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
    for (const r of rows) {
      if (!Array.isArray(r) || typeof r[0] !== 'string') continue;
      const a: HiderActor = { key: r[0], npcId: typeof r[1] === 'number' ? r[1] : -1, interacting: typeof r[16] === 'string' ? r[16] : null, facts: facts.get(r[0]) ?? 0 };
      seen.set(a.key, [i, !shouldDraw(cfg, a, false), !shouldDraw(cfg, a, true)]);
    }
    const model = new Set<string>();
    const ui = new Set<string>();
    for (const [k, [at, m, u]] of seen) {
      if (i - at > MAX_GAP_TICKS) {
        seen.delete(k);
        continue;
      }
      if (m) model.add(k);
      if (u) ui.add(k);
    }
    out[i] = { model, ui, projectiles: cfg.projectiles, deathGfx: cfg.deadNpcs };
  }
  return any ? out : null;
}

/** Whether a projectile or tile graphic is hidden at a tick. */
export function shotHidden(h: HiddenTick | null | undefined, shot: { id: number; still?: boolean }): boolean {
  if (!h) return false;
  return shot.still ? h.deathGfx && NYLOCAS_DEATH_GFX.has(shot.id) : h.projectiles;
}
