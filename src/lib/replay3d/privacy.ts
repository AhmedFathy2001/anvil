/**
 * Interfaces a streamer keeps from viewers (stripped on the server before a live batch is kept) or a
 * viewer chooses not to see (left out when the interface is drawn). Private messages never reach a
 * replay at all (the recorder drops them), nor does a world number while World Hider is on: only the number goes
 * (as XXX, as World Hider writes it), never the interface it is in.
 */

import { settingsRef } from './imageRefs';
import { CHAT_LINE_KEYS, type ChatLineKey } from './chatLines';
import { cleanCharges } from './overlays/chargesFold';

/** The interface groups each choice covers. */
export const HIDE_CHOICES = {
  chat: { label: 'Chat box', groups: [162] },
  social: { label: 'Friends and clan lists', groups: [7, 429, 432, 701, 702, 707] },
  bank: { label: 'Bank', groups: [12, 15, 192] },
  trade: { label: 'Trades and the Grand Exchange', groups: [334, 335, 336, 465, 467] },
} as const;

export type HideChoice = keyof typeof HIDE_CHOICES;
export const HIDE_KEYS = Object.keys(HIDE_CHOICES) as HideChoice[];

/** Only known choices, each once. */
export function normalizeHide(v: unknown): HideChoice[] {
  if (!Array.isArray(v)) return [];
  return HIDE_KEYS.filter((k) => v.includes(k));
}

/** The groups a set of choices covers. */
export function hiddenGroups(choices: readonly HideChoice[]): Set<number> {
  const out = new Set<number>();
  for (const c of choices) for (const g of HIDE_CHOICES[c].groups) out.add(g);
  return out;
}

/** A HUD state without the hidden interfaces: gone from the groups drawn and from the drawing order. */
export function withoutGroups<S extends { side: ReadonlyMap<number, unknown>; ui: { order: readonly number[] } | null; chat?: readonly unknown[] }>(state: S, hide: ReadonlySet<number>): S {
  if (!hide.size) return state;
  const side = new Map([...state.side].filter(([g]) => !hide.has(g)));
  const out = { ...state, side, ui: state.ui ? { ...state.ui, order: state.ui.order.filter((g) => !hide.has(g)) } : null };
  // The chat box hidden: the chat lines drawn without a recorded chat box go too.
  if (hide.has(162) && state.chat) out.chat = [];
  return out;
}

/**
 * The HUD fields a live viewer is sent (each frame's 6th element); any other field is dropped, so a new one stays private until added here.
 * vb: the varbits Reel reads for the redrawn overlays (reminders, xp drops, raids); py: whether the player was in a party
 * (Party's status numbers draw only then; partyOnly turns an older tape's members into it first); hi: the item under the
 * mouse (Item Stats' tooltip); tz: the streamer's UTC offset in minutes (Chat Timestamps' times as their client shows them);
 * ph: boss phase marks (the stats' splits); dr: the map's own objects gone since it loaded, as `dl` lists those that came
 * (the minimap draws both); ehv: Entity Hider's verdicts (who is hidden, never why: replay3d/entityHider); cp: chat lines as the
 * chat box drew them (scrubbed as `chat`: hud/state applyDrawn); ci: the chat icons' images by hash; ich: Item Charges Improved's charges by its config key (item counts, nothing else); poh: the Player-owned House plugin's minimap icons (where, and the picture by hash). Never `eh` (an
 * unreleased Reel build's raw friend, clan, party and ignore facts), `grp` (the party and instance hashes: co-stream matching only)
 * nor `ov` (the drawn overlays: read at upload for the streamer's note and the staff counts, lib/overlayGaps).
 */
const LIVE_FIELDS = new Set(['ph', 'cv', 'cam', 'inv', 'eq', 'pray', 'orbs', 'tabs', 'lv', 'dl', 'gi', 'mus', 'gfx', 'chat', 'click', 'mv', 'af', 'wf', 'ix', 'snd', 'xp', 'la', 'rp', 'it', 'rl', 'brb', 'pz', 'ib', 'ibi', 'wsi', 'rf', 'tl', 'pi', 'w', 'sl', 'wo', 'pin', 'side', 'gip', 'tk', 'ic', 'ec', 'vb', 'py', 'hi', 'tz', 'fps', 'dr', 'ehv', 'cp', 'ci', 'ich', 'cxt', 'gsn', 'pan', 'ad', 'agq', 'poh']);
/** The fields an in-between interface change (`wf`) may carry. */
const CHANGE_FIELDS = new Set(['cv', 'sl', 'wo', 'pin']);
const isGroupKey = (k: string) => /^w\d+$/.test(k);

/** Chat types that are private messages (ChatMessageType 3, 5, 6 and 7, as the recorder drops them). */
const PM_TYPES = new Set([3, 5, 6, 7]);
/** The split private-message layer. */
const PM_GROUP = 163;

/** World Hider installed and on in a recorded settings map (`rl`). */
export function worldHiderOn(rl: unknown): boolean | null {
  if (!rl || typeof rl !== 'object' || Array.isArray(rl)) return null;
  const m = rl as Record<string, unknown>;
  return 'worldhider' in m && m['runelite.worldhiderplugin'] !== 'false' && String(m['runelite.externalPlugins'] ?? '').split(',').some((x) => x.trim() === 'world-hider');
}

const WORLD = /\b(w|world\s*(?:-\s*)?)\d{3}\b/i;

/**
 * Whether a world number is in text however tags or line breaks split it (as Reel's SceneTape.worldIn): the text with its
 * tags taken out ("w<col=ff0000>302"), with each tag a space ("World<br>301"), and each line on its own.
 */
export function worldIn(t: string): boolean {
  if (WORLD.test(t.replace(/<[^>]*>/g, '')) || WORLD.test(t.replace(/<[^>]*>/g, ' '))) return true;
  return t.split(/<br>/i).some((line) => WORLD.test(line.replace(/<[^>]*>/g, '')));
}

/**
 * Text without world numbers: unchanged when it has none, else (as Reel's SceneTape.maskAll) in one form, every tag a
 * space, with every digit masked, so no part of the number survives however tags split it.
 */
export const scrubWorld = (s: string): string =>
  worldIn(s)
    ? s
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\d/g, 'X')
    : s;

/** The world switcher. */
const WORLD_SWITCHER = 69;

/** The world switcher's list (its scroll layer, from `sl`: [id, x, y, w, h, ...]) as [x, y, w, h] boxes; null when none is known. */
function switcherLists(sl: unknown): [number, number, number, number][] | null {
  if (!Array.isArray(sl)) return null;
  const out: [number, number, number, number][] = [];
  for (const e of sl) if (Array.isArray(e) && typeof e[0] === 'number' && e[0] >>> 16 === WORLD_SWITCHER && e.slice(1, 5).every((n) => typeof n === 'number')) out.push([e[1], e[2], e[3], e[4]] as [number, number, number, number]);
  return out.length ? out : null;
}

/** A recorded interface list's parts: a whole list, or an in-between change ([kept from the start, kept from the end, parts]). */
function partsOf(v: unknown): unknown[] | null {
  if (!Array.isArray(v)) return null;
  if (v.length === 3 && typeof v[0] === 'number' && typeof v[1] === 'number' && Array.isArray(v[2])) return v[2] as unknown[];
  return v;
}

/**
 * The world switcher while World Hider is on, failing closed whatever World Hider's own settings left: every part of a
 * list row (any part overlapping the list's box, `lists`, cut rows too) masked whole: its text as XXX (number, activity, player count alike), its
 * sprites and boxes gone (flag, star, the current world's highlight). The frame, title, tabs and scrollbar stay, any
 * world number in them as XXX. With no list box known, every text in it is XXX and every small sprite (a flag's size) goes.
 */
function scrubSwitcher(v: unknown, lists: [number, number, number, number][] | null): boolean {
  const parts = partsOf(v);
  if (!parts) return false;
  let changed = false;
  const kept: unknown[] = [];
  for (const it of parts) {
    if (!Array.isArray(it) || typeof it[1] !== 'number' || typeof it[2] !== 'number') {
      kept.push(it);
      continue;
    }
    const [k, x, y] = [it[0], it[1], it[2]];
    // A part's box (an item part has none: its corner). Any overlap with the list counts as a row: the recorder also
    // sends rows the list cuts at its top or bottom edge, whose corner sits outside it. A sprite or box holding the
    // whole list is the switcher's own frame, not a row; text is masked whatever its size.
    const sized = k !== 2 && typeof it[3] === 'number' && typeof it[4] === 'number';
    const [w, h] = sized ? [Math.max(1, it[3] as number), Math.max(1, it[4] as number)] : [1, 1];
    const inList = ([lx, ly, lw, lh]: [number, number, number, number]) =>
      x < lx + lw && x + w > lx && y < ly + lh && y + h > ly && (k === 1 || !(x <= lx && y <= ly && x + w >= lx + lw && y + h >= ly + lh));
    if (k === 6) kept.push(it);
    else if (lists ? lists.some(inList) : true) {
      if (k === 1 && typeof it[10] === 'string') {
        if (it[10] !== 'XXX') {
          it[10] = 'XXX';
          changed = true;
        }
        kept.push(it);
      } else if (!lists && k === 0 && (Number(it[3]) > 32 || Number(it[4]) > 32)) kept.push(it);
      else changed = true;
    } else {
      if (k === 1 && typeof it[10] === 'string') {
        const t = scrubWorld(it[10]);
        if (t !== it[10]) {
          it[10] = t;
          changed = true;
        }
      }
      kept.push(it);
    }
  }
  if (changed) parts.splice(0, parts.length, ...kept);
  return changed;
}

const SCROLL_UP = new Set([773, 1185]);
const SCROLL_THUMB = new Set([789, 790, 791, 1187, 1188, 1190]);

/**
 * The world switcher's list as if scrolled to the top (World Hider on): its scroll offset 0 in `sl`, and its scrollbar's
 * dragger just under the up arrow, so where it was scrolled (the client opens it at the current world) says nothing.
 */
function pinSwitcherOffset(sl: unknown): boolean {
  let changed = false;
  if (Array.isArray(sl))
    for (const e of sl as unknown[])
      if (Array.isArray(e) && typeof e[0] === 'number' && e[0] >>> 16 === WORLD_SWITCHER && e.length > 6 && e[6] !== 0) {
        e[6] = 0;
        changed = true;
      }
  return changed;
}

/** The scrollbar's dragger in the switcher's parts (a whole list or an in-between change) moved just under its up arrow. */
function pinSwitcherThumb(v: unknown): boolean {
  let changed = false;
  const parts = partsOf(v);
  if (!parts) return changed;
  const sprites = parts.filter((p): p is number[] => Array.isArray(p) && p[0] === 0 && p.slice(1, 6).every((n) => typeof n === 'number'));
  for (const up of sprites) {
    if (!SCROLL_UP.has(up[5])) continue;
    const thumb = sprites.filter((p) => SCROLL_THUMB.has(p[5]) && p[1] === up[1]);
    if (!thumb.length) continue;
    const d = up[2] + up[4] - Math.min(...thumb.map((p) => p[2]));
    if (d === 0) continue;
    for (const p of thumb) p[2] += d;
    changed = true;
  }
  return changed;
}

/** The world switcher's parts wherever they come (its own list, a side entry, an in-between change): rows masked, scroll pinned to the top. */
function scrubSwitcherAll(v: unknown, lists: [number, number, number, number][] | null): boolean {
  const a = scrubSwitcher(v, lists);
  const b = pinSwitcherThumb(v);
  return a || b;
}

/** Text in an interface list (text parts: [1, x, y, w, h, font, colour, xAlign, yAlign, shadow, text, ...]). */
function scrubList(v: unknown): boolean {
  let changed = false;
  v = partsOf(v);
  if (Array.isArray(v))
    for (const it of v)
      if (Array.isArray(it) && it[0] === 1 && typeof it[10] === 'string') {
        const t = scrubWorld(it[10]);
        if (t !== it[10]) {
          it[10] = t;
          changed = true;
        }
      }
  return changed;
}

/** Chat lines without private messages (unless the person shows them: `keepPm`), and (World Hider on) without world numbers. */
/**
 * A chat-like list (replay3d/chatLines: `chat`, and `cp` the lines as drawn, [type, name, text, drawn name, drawn text]):
 * private ones go unless kept, and World Hider takes the world numbers out of the words (a drawn line's both texts).
 * Anything but a list: [] (nothing of it is kept).
 */
function scrubChat(v: unknown, world: boolean, keepPm: boolean, key: ChatLineKey = 'chat'): unknown[] {
  if (!Array.isArray(v)) return [];
  const texts = key === 'cp' ? [2, 4] : [2];
  return v
    .filter((l) => keepPm || !(Array.isArray(l) && PM_TYPES.has(l[0] as number)))
    .map((l) => {
      if (!world || !Array.isArray(l)) return l;
      const out = [...l];
      for (const i of texts) if (typeof out[i] === 'string') out[i] = scrubWorld(out[i] as string);
      return out;
    });
}

/**
 * Party members' synced stats (`pm`: names, hitpoints, prayer, spec, vengeance) never leave the server: only
 * whether the player was in a party (`py`: 1 or 0, as newer Reel builds send it themselves), which is all Party's
 * status overlay needs (it draws the player's own numbers in a party). In place, top-level HUD patches only;
 * returns whether anything changed.
 */
export function partyOnly(frames: unknown[]): boolean {
  let changed = false;
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const u = f[5];
    if (!u || typeof u !== 'object' || Array.isArray(u) || !('pm' in u)) continue;
    const d = u as Record<string, unknown>;
    if (!('py' in d)) d.py = Array.isArray(d.pm) && d.pm.length > 0 ? 1 : 0;
    delete d.pm;
    changed = true;
  }
  return changed;
}

/**
 * What must never leave the server, from any replay kept (a recording's chunk or a live batch), in place:
 * private messages (their chat lines and the split layer), and while the player had World Hider on, every
 * world number ("World 302", "W302", "Current world - 302" in interface text, chat and overhead text) as XXX. The
 * world switcher itself stays drawn (frame, title, tabs), but its list rows fail closed (scrubSwitcher), whatever
 * World Hider's own settings left in them.
 * The recorder already leaves these out; this holds for an older or altered plugin too. `hider`: World
 * Hider as the replay last said before these frames (null: never said, so world numbers go: fail closed).
 * Returns whether anything changed and World Hider as the frames leave it, to keep for the next ones.
 * `hiderOf`: World Hider in the stored settings a `{"$rl": hash}` names (null: not held). `keepPm`: the person
 * switched private messages on where this shows (lib/chatShowRules): their chat lines stay, World Hider
 * still applying to them; the split private-message layer always goes.
 */
export function scrubPrivate(
  frames: unknown[],
  hider: boolean | null = null,
  hiderOf: (hash: string) => boolean | null = () => null,
  keepPm = false,
): { changed: boolean; hider: boolean | null } {
  let changed = false;
  let seen = hider;
  let world = hider !== false;
  // The world switcher's list box, as the latest scroll layers said.
  let lists: [number, number, number, number][] | null = null;
  const patch = (u: Record<string, unknown>, top: boolean) => {
    if (Array.isArray(u.sl)) lists = switcherLists(u.sl);
    if (top) {
      // Settings by reference (lib/reelTape): as the stored value says, and one never sent counts as on (fail closed).
      const ref = settingsRef(u.rl);
      const on = ref ? (hiderOf(ref) ?? true) : worldHiderOn(u.rl);
      if (on != null) world = seen = on;
    }
    if (world && pinSwitcherOffset(u.sl)) changed = true;
    // The party and instance hashes serve co-stream matching on live only, and the drawn overlays (`ov`) only the
    // streamer's note and the staff counts, both read at upload (lib/overlayGaps): a recording keeps neither.
    // Nor raw Entity Hider facts (`eh`, an unreleased Reel build's friend, clan, party and ignore flags): only verdicts (`ehv`).
    for (const k of ['grp', 'ov', 'eh'] as const) {
      if (top && k in u) {
        delete u[k];
        changed = true;
      }
    }
    // Item Charges Improved's charges: well-formed pairs only, a bounded number (overlays/chargesFold), else none.
    if ('ich' in u) {
      const c = top ? cleanCharges(u.ich) : null;
      if (c === null) {
        delete u.ich;
        changed = true;
      } else if (c !== u.ich) {
        u.ich = c;
        changed = true;
      }
    }
    for (const k of Object.keys(u)) {
      if (!isGroupKey(k)) continue;
      const g = Number(k.slice(1));
      if (g === PM_GROUP) {
        if (top) {
          if (Array.isArray(u[k]) && !(u[k] as unknown[]).length) continue;
          u[k] = [];
        } else delete u[k];
        changed = true;
      } else if (world && (g === WORLD_SWITCHER ? scrubSwitcherAll(u[k], lists) : scrubList(u[k]))) changed = true;
    }
    if (Array.isArray(u.side))
      for (const e of u.side as unknown[])
        if (Array.isArray(e)) {
          if (e[0] === PM_GROUP) {
            if (Array.isArray(e[1]) && e[1].length) {
              e[1] = [];
              changed = true;
            }
          } else if (world && (e[0] === WORLD_SWITCHER ? scrubSwitcherAll(e[1], lists) : scrubList(e[1]))) changed = true;
        }
    // Every chat-like list (chat, cp: replay3d/chatLines), the same way.
    for (const k of CHAT_LINE_KEYS) {
      if (!(k in u)) continue;
      const c = scrubChat(u[k], world, keepPm, k);
      if (JSON.stringify(c) !== JSON.stringify(u[k])) {
        u[k] = c;
        changed = true;
      }
    }
  };
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const u = f[5];
    if (u && typeof u === 'object' && !Array.isArray(u)) {
      const d = u as Record<string, unknown>;
      patch(d, true);
      if (Array.isArray(d.wf))
        for (const e of d.wf as unknown[]) {
          const c = Array.isArray(e) ? e[1] : null;
          if (c && typeof c === 'object' && !Array.isArray(c)) patch(c as Record<string, unknown>, false);
        }
    }
    // Overhead text (each actor's 16th element).
    if (world && Array.isArray(f[2]))
      for (const a of f[2] as unknown[])
        if (Array.isArray(a) && typeof a[15] === 'string') {
          const t = scrubWorld(a[15]);
          if (t !== a[15]) {
            a[15] = t;
            changed = true;
          }
        }
  }
  if (partyOnly(frames)) changed = true;
  return { changed, hider: seen };
}

/**
 * A live batch made fit for viewers, in place: only the HUD fields viewers are sent (LIVE_FIELDS; in an
 * in-between change only interfaces and CHANGE_FIELDS), the streamer's hidden interfaces closed (each
 * `w<group>` empty, gone from `wo`, `side` and the in-between changes; the chat box hidden takes the chat
 * lines with it), then scrubPrivate (`hider` as there). While a hidden interface is open the item under the
 * mouse (`hi`) goes as none and the menu (`ix`) as shut: they would name what is in it. `hiddenOpen`: whether one
 * was open as the batch before ended (null: not known, so open until this batch's `wo` says). Returns whether
 * anything changed, World Hider after, and whether a hidden interface is open as the batch ends.
 */
export function sanitizeLive(
  frames: unknown[],
  hide: ReadonlySet<number>,
  hider: boolean | null = null,
  hiderOf: (hash: string) => boolean | null = () => null,
  hiddenOpen: boolean | null = null,
  keepPm = false,
): { changed: boolean; hider: boolean | null; hiddenOpen: boolean | null } {
  // Party members to the in-party flag first (the field filter below would drop pm, and the flag with it).
  let changed = partyOnly(frames);
  // Whether a hidden interface is open (the recorded `wo` says, on change): null, not known yet, counts as open.
  let open = hide.size ? hiddenOpen : false;
  const chatHidden = hide.has(162);
  const patch = (u: Record<string, unknown>, top: boolean) => {
    for (const k of Object.keys(u)) {
      const group = isGroupKey(k) ? Number(k.slice(1)) : null;
      if (group == null ? !(top ? LIVE_FIELDS : CHANGE_FIELDS).has(k) : false) {
        delete u[k];
        changed = true;
      } else if (group != null && hide.has(group)) {
        if (top) {
          if (Array.isArray(u[k]) && !(u[k] as unknown[]).length) continue;
          u[k] = [];
        } else delete u[k];
        changed = true;
      }
    }
    if (Array.isArray(u.wo)) {
      const wo = (u.wo as unknown[]).filter((g) => !hide.has(g as number));
      if (wo.length !== u.wo.length) {
        u.wo = wo;
        changed = true;
      }
    }
    if (Array.isArray(u.side)) {
      const side = (u.side as unknown[]).filter((e) => !(Array.isArray(e) && hide.has(e[0] as number)));
      if (side.length !== u.side.length) {
        u.side = side;
        changed = true;
      }
    }
    // The chat box hidden: every chat-like list goes (chat, cp: replay3d/chatLines).
    if (chatHidden)
      for (const k of CHAT_LINE_KEYS)
        if (k in u && !(Array.isArray(u[k]) && !(u[k] as unknown[]).length)) {
          u[k] = [];
          changed = true;
        }
  };
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const u = f[5];
    if (!u || typeof u !== 'object' || Array.isArray(u)) continue;
    const d = u as Record<string, unknown>;
    if (hide.size) {
      // The open interfaces as this tick leaves them, and whether a hidden one was open at any point in it.
      // The in-between changes first, the tick's own (its end) last.
      let seen = open !== false;
      const wos = [...(Array.isArray(d.wf) ? (d.wf as unknown[]).map((e) => (Array.isArray(e) && e[1] && typeof e[1] === 'object' ? (e[1] as Record<string, unknown>).wo : undefined)) : []), d.wo];
      for (const wo of wos)
        if (Array.isArray(wo)) {
          open = wo.some((g) => hide.has(g as number));
          if (open) seen = true;
        }
      // The item under the mouse and the menu say what is in a hidden interface (a banked item's name and id): not
      // while one is open. The menu (its changes through the tick) is sent as shut, its mouse button kept, while one
      // was open at any point of the tick; the item (as the tick ends) as none while one is open then.
      if (seen) {
        if ('hi' in d && d.hi !== -1 && open !== false) {
          d.hi = -1;
          changed = true;
        }
        if (Array.isArray(d.ix) && d.ix.length) {
          d.ix = (d.ix as unknown[]).map((e) => (Array.isArray(e) ? [e[0], [0, 0, [], 0, 0, Array.isArray(e[1]) ? (e[1][5] ?? 0) : 0]] : e));
          changed = true;
        }
      }
    }
    patch(d, true);
    if (Array.isArray(d.wf))
      for (const e of d.wf as unknown[]) {
        const c = Array.isArray(e) ? e[1] : null;
        if (c && typeof c === 'object' && !Array.isArray(c)) patch(c as Record<string, unknown>, false);
      }
  }
  const s = scrubPrivate(frames, hider, hiderOf, keepPm);
  return { changed: s.changed || changed, hider: s.hider, hiddenOpen: open };
}
