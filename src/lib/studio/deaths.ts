/**
 * Who died on a replay's tape, and who they were to the player. A health bar only shows while
 * someone is in combat, so the empty bar alone misses many deaths around you (a teammate in a raid,
 * a clanmate nearby). Several signals are read and joined, one death per actor:
 *
 *  - a health bar reaching empty (players and NPCs);
 *  - a player starting a death animation (the cache's player death sequences);
 *  - an NPC that was being hit vanishing close to you (raid bosses show no bar over their head);
 *  - the chatbox: "Oh dear, you are dead!", raid lines ("<name> has died."), clan broadcasts
 *    ("<name> has been defeated by <name>"), PvP kills ("You have defeated <name>.").
 *
 * The tape keys players by index, never by name, so names come from the tape too: the chatbox's
 * input line names you, a public chat line names whoever has those words over their head that tick,
 * and a named death line names the unnamed player who fell just before it. Teammates are names on a
 * raid party list (ToA, ToB) or named by a raid death line; clanmates are members on the clan tab,
 * names in clan chat or in a clan broadcast of their own (a level, a drop), or players Player
 * Indicators marks as clan. A guest in the clan channel is not a clanmate: the clan tab marks them
 * with the guest icon, Player Indicators doesn't flag them, and "<name> has joined." is broadcast for
 * guests too, so it proves nothing. Pure and defensive: the tape is untrusted.
 */

/**
 * Player death sequences: 836 (the death every player shows), 2304 (its shorter cut, same frames)
 * and 10629 (what the recording player's own death plays as).
 */
export const PLAYER_DEATH_ANIMS: ReadonlySet<number> = new Set([836, 2304, 10629]);

/** Signals of one actor this close together (ticks) are one death: the bar empties ~3 ticks before the fall. */
const MERGE_TICKS = 12;
/** A death line in the chat names a fall up to this many ticks before it (a PvP kill line comes ~7 later). */
const CHAT_BEFORE = 15;
const CHAT_AFTER = 2;
/** An NPC hit this recently that vanishes this close to you (tiles) went down. */
const NPC_GONE_HIT_TICKS = 6;
const NPC_GONE_TILES = 12;
const MAX_DEATHS = 300;
/** The most ticks read (a 5-minute window is 500; a session chunk at most 150). */
const MAX_FRAMES = 20_000;
/** The most actor keys remembered across the tape (keys past it are not followed). */
const MAX_KEYS = 20_000;

export type DeathTie = 'party' | 'clan';

export interface Death {
  tick: number;
  /** The actor's key, or null for a death only the chat told of. */
  key: string | null;
  /** The NPC's id, -1 for a player. */
  npcId: number;
  /** The player's name when the tape gives it, or the NPC's (from opts.npcName). */
  name: string | null;
  /** The recording player themself. */
  me: boolean;
  /** A teammate (raid party) or clanmate, when the tape says so. */
  tie: DeathTie | null;
}

export interface DeathOptions {
  /** An NPC's name by id (the cache's NPC configs), when the caller has them. */
  npcName?: (id: number) => string | null | undefined;
  /**
   * Whether a death already showing on the first tick counts (true: a clip starts there). A session
   * chunk carries on from the one before, which already marked it, so chunks pass false.
   */
  countOpening?: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Chat or interface text as shown: tags and colour codes gone, the game's non-breaking spaces plain. */
const plain = (s: string) => s.replace(/<[^>]*>|@[a-z_]+@/g, '').replace(/ /g, ' ').trim();

/** A player name as the game spells it: 1 to 12 letters, digits, spaces, hyphens, underscores, not all digits. */
export function isPlayerName(s: string): boolean {
  return /^[A-Za-z0-9 _-]{1,12}$/.test(s) && /[A-Za-z]/.test(s) && s.trim() === s;
}

/** The game treats spaces, hyphens and underscores in names alike, and ignores case. */
const nameKey = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim();

/** Interface groups listing a raid party's names: ToA's party sidebar, ToB's party overlay. */
const PARTY_GROUPS = ['w773', 'w28'];
/** The clan tab's member list (names and worlds, each name beside its rank icon). */
const CLAN_GROUPS = ['w701'];
/** The clan tab's icon beside a guest in the channel (sprite chat_type_icon,2), where members show their rank's. */
const CLAN_GUEST_ICON = 3061;
/** Player Indicators' flag (the tape's pi) for a player in your clan. */
const PI_CLAN = 4;
/** Chat types: public and moderator public chat, clan chat, clan broadcasts. */
const PUBLIC = new Set([1, 2]);
const CLAN_CHAT = 41;
const CLAN_MESSAGE = 43;

/** The texts of a widget dump (rows whose last element is a string), split on line breaks. */
function widgetTexts(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const row of v.slice(0, 600)) {
    if (!Array.isArray(row) || !row.length) continue;
    const t = row[row.length - 1];
    if (typeof t !== 'string' || t.length > 400) continue;
    for (const part of t.split(/<br>/i)) {
      const p = plain(part);
      if (p) out.push(p);
    }
  }
  return out;
}

/**
 * The clan tab's names, each with whether it is a guest: a name's row is a text part, its rank icon
 * the sprite part (type 0) on the same line to its left.
 */
export function clanTabNames(v: unknown): { name: string; guest: boolean }[] {
  if (!Array.isArray(v)) return [];
  const rows = v.slice(0, 600).filter((r): r is unknown[] => Array.isArray(r) && r.length > 5);
  const icons = rows.filter((r) => r[0] === 0).map((r) => ({ x: num(r[1]) ?? 0, y: num(r[2]) ?? 0, h: num(r[4]) ?? 0, sprite: num(r[5]) }));
  const out: { name: string; guest: boolean }[] = [];
  for (const r of rows) {
    const t = r[r.length - 1];
    if (r[0] !== 1 || typeof t !== 'string' || t.length > 400) continue;
    const x = num(r[1]) ?? 0;
    const y = num(r[2]) ?? 0;
    const h = num(r[4]) ?? 0;
    const mid = y + h / 2;
    let icon: (typeof icons)[number] | undefined;
    for (const i of icons) {
      if (i.h > 20 || i.x >= x || i.x < x - 30 || mid < i.y - 2 || mid > i.y + i.h + 2) continue;
      if (!icon || Math.abs(i.y + i.h / 2 - mid) < Math.abs(icon.y + icon.h / 2 - mid)) icon = i;
    }
    for (const part of t.split(/<br>/i)) {
      const p = plain(part);
      if (isPlayerName(p) && !/^W\d+$/.test(p)) out.push({ name: p, guest: icon?.sprite === CLAN_GUEST_ICON });
    }
  }
  return out;
}

/** Your own name on one tick's interface: the chatbox's input line reads "<name>: Press Enter to Chat...". */
export function ownNameIn(ui: Record<string, unknown> | null): string | null {
  if (!ui) return null;
  let out: string | null = null;
  for (const t of widgetTexts(ui.w162)) {
    const m = /^(.{1,12}?): (?:Press Enter to Chat|.*\*$)/.exec(t);
    if (m && isPlayerName(m[1])) out = m[1];
  }
  return out;
}

/** A death a chat line tells of: whose (null: yours), and whether the line makes them a teammate or clanmate. */
interface ChatDeath {
  name: string | null;
  tie: DeathTie | null;
}

/** Reads one chat line for a death. */
export function chatDeath(type: number, text: string): ChatDeath | null {
  const t = plain(text);
  if (/^Oh dear, you are dead!/i.test(t)) return { name: null, tie: null };
  const clan = type === CLAN_MESSAGE;
  const pick = (re: RegExp, tie: DeathTie | null): ChatDeath | null => {
    const m = re.exec(t);
    const name = m?.[1]?.trim();
    return name && isPlayerName(name) ? { name, tie } : null;
  };
  return (
    // Raid lines are game messages; the same words as a clan broadcast name a clanmate.
    pick(/^(.{1,12}?) has died\b/, clan ? 'clan' : type === 0 ? 'party' : null) ??
    pick(/^(.{1,12}?) has been defeated by\b/, clan ? 'clan' : null) ??
    pick(/^.{1,12}? has defeated (.{1,12}?)(?: in | and |[.!,]|$)/, null) ??
    pick(/^You have defeated (.{1,12}?)[.!]/, null) ??
    pick(/^Target killed: (.{1,12}?)!/, null)
  );
}

interface Candidate {
  tick: number;
  key: string | null;
  npcId: number;
  name: string | null;
  tie: DeathTie | null;
  chat: boolean;
}

/** Every death on the tape, oldest first (see the module comment for the signals). */
export function replayDeaths(frames: readonly (readonly unknown[])[], opts: DeathOptions = {}): Death[] {
  if (!Array.isArray(frames) || !frames.length) return [];
  const countOpening = opts.countOpening ?? true;
  const cands: Candidate[] = [];
  const emptied = new Set<string>();
  const anims = new Map<string, number>();
  const overheads = new Map<string, string>();
  const names = new Map<string, string>();
  /** Players Player Indicators named (its names are the game's own; a chat line never renames them). */
  const piNamed = new Set<string>();
  const party = new Set<string>();
  const clan = new Set<string>();
  // Known not to be clan members: the channel's guests, players Player Indicators doesn't flag as clan.
  const notClan = new Set<string>();
  const chatDeaths: (ChatDeath & { tick: number })[] = [];
  // NPCs last seen: tick, id, tile, last tick they were hit.
  const npcs = new Map<string, { tick: number; id: number; x: number; y: number; hit: number }>();
  let meAt: { x: number; y: number } | null = null;
  let prevTick = -1;
  const add = (c: Candidate) => {
    if (cands.length < MAX_DEATHS * 4) cands.push(c);
  };
  const remember = <V>(m: Map<string, V>, key: string, v: V) => {
    if (m.size < MAX_KEYS || m.has(key)) m.set(key, v);
  };

  for (let i = 0; i < frames.length && i < MAX_FRAMES; i++) {
    const f = frames[i];
    if (!Array.isArray(f)) continue;
    const opening = i === 0;
    const quiet = opening && !countOpening;
    const actors = Array.isArray(f[2]) ? (f[2] as unknown[]).slice(0, 400) : [];
    const hits = Array.isArray(f[3]) ? (f[3] as unknown[]).slice(0, 64) : [];
    const ui = obj(f[5]);
    const chat = ui && Array.isArray(ui.chat) ? (ui.chat as unknown[]).slice(0, 40) : [];

    const here = new Set<string>();
    let me: { x: number; y: number } | null = null;
    for (const a of actors) {
      if (!Array.isArray(a) || typeof a[0] !== 'string') continue;
      const key = a[0];
      here.add(key);
      const npcId = num(a[1]) ?? -1;
      const x = num(a[2]) ?? 0;
      const y = num(a[3]) ?? 0;
      if (key === 'me') me = { x, y };

      // A health bar reaching empty (once until it fills again).
      const ratio = num(a[8]);
      const scale = num(a[9]);
      if (ratio === 0 && scale != null && scale > 0) {
        if (!emptied.has(key)) {
          if (emptied.size < MAX_KEYS) emptied.add(key);
          if (!quiet) add({ tick: i, key, npcId, name: null, tie: null, chat: false });
        }
      } else if (ratio != null && ratio > 0) emptied.delete(key);

      // A player starting a death animation.
      const anim = num(a[5]) ?? -1;
      if (npcId < 0 && PLAYER_DEATH_ANIMS.has(anim) && !PLAYER_DEATH_ANIMS.has(anims.get(key) ?? -1) && !quiet) add({ tick: i, key, npcId, name: null, tie: null, chat: false });
      remember(anims, key, anim);

      // The words over a player's head, to name them from the public chat line that put them there.
      // Only when one speaker said those words that tick ("I'm planking!" said by two is no one's),
      // never with your own name on someone else, and never over a name Player Indicators gave.
      const over = typeof a[15] === 'string' ? plain(a[15]) : '';
      if (npcId < 0 && over && overheads.get(key) !== over && !piNamed.has(key)) {
        const said = new Set<string>();
        for (const l of chat) {
          if (!Array.isArray(l) || !PUBLIC.has(num(l[0]) ?? -1) || typeof l[1] !== 'string' || typeof l[2] !== 'string') continue;
          const who = plain(l[1]);
          if (isPlayerName(who) && plain(l[2]) === over) said.add(who);
        }
        const own = names.get('me');
        if (said.size === 1) {
          const who = [...said][0];
          const mine = own != null && nameKey(own) === nameKey(who);
          if (key === 'me' ? true : !mine) remember(names, key, who);
        }
      }
      if (npcId < 0) remember(overheads, key, over);

      if (npcId >= 0) {
        const prev = npcs.get(key);
        npcs.set(key, { tick: i, id: npcId, x, y, hit: prev && prev.id === npcId ? prev.hit : -99 });
      }
    }
    for (const h of hits) {
      if (!Array.isArray(h) || typeof h[0] !== 'string') continue;
      const n = npcs.get(h[0]);
      if (n && n.tick === i) n.hit = i;
    }

    // An NPC hit a moment ago that is gone this tick, while you stood near it and didn't move away.
    if (me && meAt && prevTick === i - 1) {
      const jumped = Math.hypot(me.x - meAt.x, me.y - meAt.y) / 128 > 20;
      for (const [key, n] of npcs) {
        if (n.tick !== i - 1 || here.has(key)) continue;
        const near = Math.hypot(n.x - meAt.x, n.y - meAt.y) / 128 <= NPC_GONE_TILES;
        if (!jumped && near && i - 1 - n.hit <= NPC_GONE_HIT_TICKS) add({ tick: i - 1, key, npcId: n.id, name: null, tie: null, chat: false });
      }
    }
    for (const [key, n] of npcs) if (n.tick < i - 1) npcs.delete(key);
    if (me) {
      meAt = me;
      prevTick = i;
    }

    if (!ui) continue;
    const own = ownNameIn(ui);
    if (own) names.set('me', own);
    for (const g of PARTY_GROUPS) for (const t of widgetTexts(ui[g])) if (isPlayerName(t) && !/^(?:Party|No Party)$/i.test(t)) party.add(nameKey(t));
    for (const g of CLAN_GROUPS)
      for (const m of clanTabNames(ui[g])) {
        if (m.guest) notClan.add(nameKey(m.name));
        else clan.add(nameKey(m.name));
      }
    // Player Indicators (newer tapes): each drawn player's "flags,team,friends chat rank,clan title,name", by actor key.
    const pi = obj(ui.pi);
    if (pi)
      for (const [key, v] of Object.entries(pi).slice(0, 400)) {
        if (key === 'w' || typeof v !== 'string') continue;
        const parts = v.split(',');
        const flags = Number(parts[0]);
        const who = plain(parts.slice(4).join(','));
        if (!Number.isInteger(flags) || !isPlayerName(who)) continue;
        if (key === 'me') {
          if (!names.has('me')) names.set('me', who);
        } else {
          remember(names, key, who);
          if (piNamed.size < MAX_KEYS) piNamed.add(key);
        }
        if (key === 'me') continue;
        if (flags & PI_CLAN) clan.add(nameKey(who));
        else notClan.add(nameKey(who));
      }

    for (const l of chat) {
      if (!Array.isArray(l) || typeof l[2] !== 'string') continue;
      const type = num(l[0]) ?? -1;
      const sender = typeof l[1] === 'string' ? plain(l[1]) : '';
      if (type === CLAN_CHAT && isPlayerName(sender)) clan.add(nameKey(sender));
      if (type === CLAN_MESSAGE) {
        // Broadcasts lead with a member's name: "<name> has reached ...". Joining and leaving the channel
        // is told of guests too, so those name no one.
        const line = plain(l[2]);
        const m = /^(.{1,12}?) has (?!joined\.?$|left\.?$)/.exec(line);
        if (m && isPlayerName(m[1])) clan.add(nameKey(m[1]));
      }
      // The first tick's lines were already in the chatbox: not news.
      if (opening) continue;
      if (sender && type !== CLAN_MESSAGE) continue;
      const d = chatDeath(type, l[2]);
      if (!d) continue;
      if (d.name && d.tie === 'party') party.add(nameKey(d.name));
      if (chatDeaths.length < MAX_DEATHS) chatDeaths.push({ ...d, tick: i });
    }
  }

  // One death per actor: its signals close together joined, at the first of them.
  cands.sort((a, b) => a.tick - b.tick);
  const deaths: Candidate[] = [];
  // Deaths by tick, so a chat line looks only at the few ticks before it.
  const byTick = new Map<number, Candidate[]>();
  const keep = (d: Candidate): boolean => {
    if (deaths.length >= MAX_DEATHS) return false;
    deaths.push(d);
    const list = byTick.get(d.tick);
    if (list) list.push(d);
    else byTick.set(d.tick, [d]);
    return true;
  };
  const near = function* (tick: number): Generator<Candidate> {
    for (let t = tick - CHAT_BEFORE; t <= tick + CHAT_AFTER; t++) yield* byTick.get(t) ?? [];
  };
  const lastOf = new Map<string, { death: Candidate; tick: number }>();
  for (const c of cands) {
    const k = c.key ?? '';
    const prev = lastOf.get(k);
    if (prev && c.tick - prev.tick <= MERGE_TICKS) {
      prev.tick = c.tick;
      continue;
    }
    const d = { ...c };
    if (!keep(d)) break;
    lastOf.set(k, { death: d, tick: c.tick });
  }

  // The chat's deaths: each names the fall it follows, or stands alone when the tape shows none.
  const meName = names.get('me');
  for (const cd of chatDeaths) {
    const isMe = cd.name == null || (meName != null && nameKey(cd.name) === nameKey(meName));
    let best: Candidate | null = null;
    for (const d of near(cd.tick)) {
      if (d.npcId >= 0) continue;
      if (isMe ? d.key !== 'me' : d.key === 'me') continue;
      const known = d.name ?? (d.key ? names.get(d.key) : undefined);
      if (!isMe && known && nameKey(known) !== nameKey(cd.name!)) continue;
      if (!best || Math.abs(d.tick - cd.tick) < Math.abs(best.tick - cd.tick)) best = d;
    }
    if (best) {
      if (!isMe && !best.name) best.name = cd.name;
      if (cd.tie && !best.tie) best.tie = cd.tie;
      continue;
    }
    // Told twice ("Target killed: X!" and a broadcast): one death.
    let twice = false;
    for (const d of near(cd.tick)) if (d.chat && (isMe ? d.key === 'me' : d.name != null && nameKey(d.name) === nameKey(cd.name!))) twice = true;
    if (twice) continue;
    keep({ tick: cd.tick, key: isMe ? 'me' : null, npcId: -1, name: isMe ? null : cd.name, tie: cd.tie, chat: true });
  }

  // Another actor read as you (your name on them): your own death, told once. Beside your fall it is
  // that fall; alone it is yours.
  const meKey = meName ? nameKey(meName) : null;
  const myTicks = deaths.filter((d) => d.key === 'me').map((d) => d.tick);
  const mine = (d: Candidate) => {
    if (meKey == null || d.key === 'me' || d.npcId >= 0) return false;
    const n = d.name ?? (d.key ? names.get(d.key) : undefined);
    return n != null && nameKey(n) === meKey;
  };
  const kept = deaths.filter((d) => {
    if (!mine(d)) return true;
    if (myTicks.some((t) => Math.abs(t - d.tick) <= MERGE_TICKS)) return false;
    d.key = 'me';
    myTicks.push(d.tick);
    return true;
  });

  return kept
    .sort((a, b) => a.tick - b.tick)
    .map((d) => {
      const me = d.key === 'me';
      if (d.npcId >= 0) {
        const n = opts.npcName?.(d.npcId);
        return { tick: d.tick, key: d.key, npcId: d.npcId, name: n && n !== 'null' ? plain(n).slice(0, 40) : null, me: false, tie: null };
      }
      const name = me ? (meName ?? null) : (d.name ?? (d.key ? (names.get(d.key) ?? null) : null));
      const k = name ? nameKey(name) : null;
      const guest = k != null && notClan.has(k);
      const told = d.tie === 'clan' && guest ? null : d.tie;
      const tie: DeathTie | null = me ? null : (k && party.has(k) ? 'party' : null) ?? told ?? (k && clan.has(k) && !guest ? 'clan' : null);
      return { tick: d.tick, key: d.key, npcId: -1, name, me, tie };
    });
}

/** A death's words for a moment: "You died", "Teammate Zezima died", "A player died", "Zebak went down". */
export function deathLabel(d: Death): string {
  if (d.me) return 'You died';
  if (d.npcId >= 0) return `${d.name ?? 'An NPC'} went down`;
  if (!d.name) return 'A player died';
  return d.tie === 'party' ? `Teammate ${d.name} died` : d.tie === 'clan' ? `Clanmate ${d.name} died` : `${d.name} died`;
}
