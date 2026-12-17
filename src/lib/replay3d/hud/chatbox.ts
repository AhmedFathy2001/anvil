/**
 * The chatbox's message area as the client draws it (interface 162, component 57: the lines, the
 * scrollbar beside them and the input line under them). Reel never records that component (what the
 * player types, and private messages, are never on a tape): the lines come from the tape's own chat
 * list and are laid out here as the client lays them out, read from older tapes that still carried the
 * component (box-relative: lines 14 high from x 10, the newest with its top at 104, cut to rows 6-120
 * and left of the scrollbar at 496; the scrollbar 16 wide from row 6 to 120; a rule at row 120; the
 * input line under it).
 *
 * Chat Timestamps (RuneLite, group "timestamp") puts the time each message arrived before it, in the
 * player's own clock: the tape stamps each line with the epoch ms of the frame that brought it, and
 * the streamer's UTC offset when it carries one (`tz`, minutes), else the viewer's own zone is used.
 *
 * Chat Channels (RuneLite, group "clanchat") adds the clan and friends chat join/leave lines itself and
 * takes each back out of the chatbox `joinLeaveTimeout` ticks later (20 by default; 0 keeps them).
 *
 * Pure apart from the font it measures with.
 */
import { lineText } from './chatTags';
import type { GlyphFont } from './font';
import type { HudChatLine, SideItem } from './state';

/** The chatbox's settings a tape carries (RuneLite's and the game's), folded tick by tick. */
export interface ChatboxSettings {
  /** The game's transparent chatbox (varbit 4608, resizable modes only); null when not recorded. */
  transparent: boolean | null;
  /** The scrollbar on the left (varbit 6374). */
  scrollLeft: boolean;
  /** Chat Timestamps, while on: its format and colours (null: the line's own colour). */
  timestamp: { format: string; opaque: number | null; transparent: number | null } | null;
  /** Key Remapping on: the input line reads "Press Enter to Chat...". */
  enterToChat: boolean;
  /** Chat Channels' join/leave timeout, ticks (0: kept). */
  joinLeaveTicks: number;
  /** The player's name (Player Indicators' own entry), for the input line. */
  me: string | null;
  /** The streamer's UTC offset in minutes, when the tape says. */
  tz: number | null;
  /** The game's "Split friends private chat" (varp 287): null when not recorded (then split, the client's way). */
  splitPm: boolean | null;
  /** The split private chat's colour the player set (varp 3008, the colour + 1; 0 the default): null for the default. */
  splitColour: number | null;
}

export const DEFAULT_CHATBOX: ChatboxSettings = Object.freeze({
  transparent: null,
  scrollLeft: false,
  timestamp: null,
  enterToChat: false,
  joinLeaveTicks: 20,
  me: null,
  tz: null,
  splitPm: null,
  splitColour: null,
});

const TRANSPARENT_CHATBOX = 4608;
const SCROLLBAR_SIDE = 6374;
/** varp 287 ("Split friends private chat"), as vb keys a varp: ~287. */
const SPLIT_PM = ~287;
/** varp 3008, the split private chat's colour setting: ~3008. */
const SPLIT_COLOUR = ~3008;
/** A tick, ms (Chat Channels counts its timeout in ticks). */
const TICK_MS = 600;

const str = (v: unknown) => (typeof v === 'string' ? v : null);
/** A RuneLite Color setting (an ARGB int as a string), or null. */
function colour(v: unknown): number | null {
  const s = str(v);
  if (s === null || !/^-?\d{1,10}$/.test(s)) return null;
  return Number(s) & 0xffffff;
}

/** The settings after one frame's patch (`rl` whole when sent, `vb` whole when sent, `pi`, `tz`). */
export function foldChatbox(prev: ChatboxSettings, patch: Record<string, unknown>): ChatboxSettings {
  let next = prev;
  const rl = patch.rl;
  if (rl && typeof rl === 'object' && !Array.isArray(rl)) {
    const r = rl as Record<string, unknown>;
    const fmt = str(r['timestamp.format']);
    const ticks = Number(str(r['clanchat.joinLeaveTimeout']) ?? NaN);
    next = {
      ...next,
      timestamp: r.timestamp === 'on' || r['runelite.timestampplugin'] === 'true' ? { format: fmt && fmt.length <= 64 ? fmt : '[HH:mm]', opaque: colour(r['timestamp.opaqueTimestamp']), transparent: colour(r['timestamp.transparentTimestamp']) } : null,
      enterToChat: r.keyremapping === 'on' || r['runelite.keyremappingplugin'] === 'true',
      joinLeaveTicks: Number.isInteger(ticks) && ticks >= 0 && ticks <= 100_000 ? ticks : 20,
    };
  }
  if (Array.isArray(patch.vb)) {
    const vb = patch.vb;
    let transparent: boolean | null = null;
    let left = false;
    let split: boolean | null = null;
    let splitColour: number | null = null;
    for (let i = 0; i + 1 < vb.length && i < 4000; i += 2) {
      if (vb[i] === TRANSPARENT_CHATBOX) transparent = vb[i + 1] === 1;
      else if (vb[i] === SCROLLBAR_SIDE) left = vb[i + 1] === 1;
      else if (vb[i] === SPLIT_PM) split = vb[i + 1] !== 0;
      else if (vb[i] === SPLIT_COLOUR && Number.isInteger(vb[i + 1]) && vb[i + 1] !== 0) splitColour = (vb[i + 1] - 1) & 0xffffff;
    }
    if (transparent !== next.transparent || left !== next.scrollLeft || split !== next.splitPm || splitColour !== next.splitColour) next = { ...next, transparent, scrollLeft: left, splitPm: split, splitColour };
  }
  const pi = patch.pi;
  if (pi && typeof pi === 'object' && !Array.isArray(pi)) {
    const me = str((pi as Record<string, unknown>).me);
    // "flags,team,friends chat rank,clan title,name"
    const name = me ? me.split(',').slice(4).join(',').slice(0, 12) || null : null;
    if (name && name !== next.me) next = { ...next, me: name };
  }
  const tz = patch.tz;
  if (typeof tz === 'number' && Number.isInteger(tz) && Math.abs(tz) <= 14 * 60 && tz !== next.tz) next = { ...next, tz };
  return next;
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * `ms` (epoch) in a Java SimpleDateFormat pattern, as Chat Timestamps formats it: the letters it is
 * likely to be given (y M d E H k K h m s S a), 'quoted' text, anything else as it is. `tz`: the UTC
 * offset in minutes, else the local zone.
 */
export function formatTimestamp(pattern: string, ms: number, tz: number | null): string {
  const d = new Date(tz === null ? ms : ms + tz * 60_000);
  const u = tz !== null;
  const f = {
    y: u ? d.getUTCFullYear() : d.getFullYear(),
    M: (u ? d.getUTCMonth() : d.getMonth()) + 1,
    d: u ? d.getUTCDate() : d.getDate(),
    E: u ? d.getUTCDay() : d.getDay(),
    H: u ? d.getUTCHours() : d.getHours(),
    m: u ? d.getUTCMinutes() : d.getMinutes(),
    s: u ? d.getUTCSeconds() : d.getSeconds(),
    S: u ? d.getUTCMilliseconds() : d.getMilliseconds(),
  };
  let out = '';
  for (let i = 0; i < pattern.length; ) {
    const c = pattern[i];
    if (c === "'") {
      const end = pattern.indexOf("'", i + 1);
      if (end === i + 1) {
        out += "'";
        i += 2;
        continue;
      }
      out += pattern.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? pattern.length : end + 1;
      continue;
    }
    let n = 1;
    while (pattern[i + n] === c) n++;
    i += n;
    switch (c) {
      case 'y':
        out += n === 2 ? pad(f.y % 100, 2) : pad(f.y, n);
        break;
      case 'M':
        out += n >= 4 ? MONTHS[f.M - 1] : n === 3 ? MONTHS[f.M - 1].slice(0, 3) : pad(f.M, n);
        break;
      case 'd':
        out += pad(f.d, n);
        break;
      case 'E':
        out += n >= 4 ? DAYS[f.E] : DAYS[f.E].slice(0, 3);
        break;
      case 'H':
        out += pad(f.H, n);
        break;
      case 'k':
        out += pad(f.H || 24, n);
        break;
      case 'K':
        out += pad(f.H % 12, n);
        break;
      case 'h':
        out += pad(f.H % 12 || 12, n);
        break;
      case 'm':
        out += pad(f.m, n);
        break;
      case 's':
        out += pad(f.s, n);
        break;
      case 'S':
        out += pad(f.S, n);
        break;
      case 'a':
        out += f.H < 12 ? 'AM' : 'PM';
        break;
      default:
        out += c.repeat(n);
    }
  }
  return out;
}

/** Message types whose lines carry the sender's name ("Name: message"). */
const NAMED = new Set([1, 2, 9, 41, 44, 90, 91]);
/** Friends chat and clan chat (the message in the channel colour). */
const CHANNEL = new Set([9, 41, 44]);
/** Private messages: received (3), mod received (7), sent (6), and friends' logins and logouts (5). */
export const PM_TYPES: ReadonlySet<number> = new Set([3, 5, 6, 7]);
/** Dialogue boxes (115): never listed. */
const NOT_LISTED = new Set([115]);
/** Chat Channels' own join/leave lines: friends chat (11), clan (43) and guest clan (46) notices. */
const JOIN_LEAVE_TYPES = new Set([11, 43, 46]);
const JOIN_LEAVE = /has (joined|left)\.(<\/col>)*\s*$/;

export const isJoinLeave = (l: HudChatLine) => JOIN_LEAVE_TYPES.has(l.type) && JOIN_LEAVE.test(l.text);

/** The lines still in the chatbox at `ms`: Chat Channels' join/leave lines gone once timed out. */
export function liveChat(lines: readonly HudChatLine[], ms: number, joinLeaveTicks: number): readonly HudChatLine[] {
  if (!joinLeaveTicks || !lines.some(isJoinLeave)) return lines;
  const keep = lines.filter((l) => !isJoinLeave(l) || l.ms === undefined || ms <= l.ms + (joinLeaveTicks + 1) * TICK_MS);
  return keep.length === lines.length ? lines : keep;
}

/** The chatbox's tabs, as their buttons read. */
export type ChatTab = 'All' | 'Game' | 'Public' | 'Private' | 'Channel' | 'Clan' | 'Trade';

/**
 * What the chatbox lists: the tab selected (null: none, the chatbox closed) and each tab's filter as its
 * button reads it ("On", "Filtered", "Off", "Friends", "Hide"), by tab.
 */
export interface ChatView {
  tab: ChatTab | null;
  filters: Readonly<Partial<Record<ChatTab, string>>>;
}

/** The All tab, nothing filtered: what a recording without the tab buttons is drawn as. */
export const ALL_VIEW: ChatView = Object.freeze({ tab: 'All', filters: Object.freeze({}) });

/**
 * The types each tab lists (clientscript 193, the chat build's filter: the Game tab by enum 892). The All
 * tab lists everything; the clan tab's broadcast lines (43) are listed but for a few the script names.
 */
const TAB_TYPES: Readonly<Record<Exclude<ChatTab, 'All'>, ReadonlySet<number>>> = {
  Game: new Set([0, 4, 26, 27, 28, 29, 30, 31, 99, 105, 106, 107, 108, 114, 115, 116, 118, 119]),
  Public: new Set([1, 2, 90, 91]),
  Private: new Set([3, 5, 6, 7]),
  Channel: new Set([9, 11, 104]),
  Clan: new Set([41, 43, 44, 46, 109, 110, 112]),
  Trade: new Set([101, 102, 103, 113]),
};
const TABS: readonly ChatTab[] = ['All', 'Game', 'Public', 'Private', 'Channel', 'Clan', 'Trade'];
/** The game's spam (type 105: "You drink some of your..."), which the Game filter's "Filtered" hides. */
const SPAM = 105;

/** The tab buttons' sprites: plain 3051, hovered 3052, selected 3053, selected and hovered 3054, flashing 3055. */
const TAB_BUTTON_SPRITES: ReadonlySet<number> = new Set([3051, 3052, 3053, 3054, 3055]);
const TAB_SELECTED: ReadonlySet<number> = new Set([3053, 3054]);

const plain = (t: string) => t.replace(/<[^>]*>/g, '').trim();
const views = new WeakMap<readonly SideItem[], ChatView>();

/**
 * The tab selected and the filters, read off the recorded chatbox's buttons (interface 162): a button's
 * sprite says it is selected, its label ("Game<br> ") and state ("<br>On") are text on the same box.
 * Without the buttons (older or other layouts), the All tab. Kept per recorded list.
 */
export function chatView(items: readonly SideItem[]): ChatView {
  const had = views.get(items);
  if (had) return had;
  let view: ChatView = ALL_VIEW;
  const buttons = items.filter((it): it is Extract<SideItem, { k: 'sprite' }> => it.k === 'sprite' && TAB_BUTTON_SPRITES.has(it.sprite));
  if (buttons.length) {
    let tab: ChatTab | null = null;
    const filters: Partial<Record<ChatTab, string>> = {};
    for (const b of buttons) {
      let label: ChatTab | null = null;
      let state: string | null = null;
      for (const it of items) {
        if (it.k !== 'text' || it.x !== b.x || it.y !== b.y || it.w !== b.w) continue;
        const [head, tail] = it.text.split(/<br>/i);
        const name = plain(head ?? '');
        if (name && (TABS as readonly string[]).includes(name)) label = name as ChatTab;
        if (tail !== undefined && plain(tail)) state = plain(tail);
      }
      if (!label) continue;
      if (state) filters[label] = state;
      if (TAB_SELECTED.has(b.sprite)) tab = label;
    }
    view = { tab, filters };
  }
  views.set(items, view);
  return view;
}

/** Whether the chatbox lists a line of `type` in `view` (the private ones only when not split, or on their own tab). */
export function listedInView(type: number, view: ChatView, splitPm: boolean): boolean {
  if (NOT_LISTED.has(type)) return false;
  if (view.tab === null) return false;
  if (PM_TYPES.has(type) && splitPm && view.tab !== 'Private') return false;
  if (type === SPAM && view.filters.Game === 'Filtered') return false;
  return view.tab === 'All' || TAB_TYPES[view.tab].has(type);
}

/** The game's chatbox colours: opaque (parchment) and transparent. */
const COLOURS = {
  opaque: { text: 0x000000, name: 0x000000, said: 0x0000ff, channel: 0x7f0000, trade: 0x800080, input: 0x0000ff, room: 0x0000ff, pm: 0x7f0000 },
  transparent: { text: 0xffffff, name: 0xffffff, said: 0x9090ff, channel: 0xef5050, trade: 0xff00ff, input: 0x9090ff, room: 0x9090ff, pm: 0xbf2020 },
};

/** A carried chat line with the time it came as its 4th element (unless it has one); a newer line's 5th (its channel) kept after it. */
export const chatWithTime = (l: unknown, ms: number): unknown => (Array.isArray(l) && l.length >= 3 && typeof l[3] !== 'number' ? [l[0], l[1], l[2], ms, ...l.slice(4)] : l);

/** "[The AFK Spot] " before a line that came in a channel, as the client writes it: the brackets in the line's colour, the channel's name in blue. */
export function channelPrefix(channel: string | undefined, transparent: boolean): string {
  if (!channel) return '';
  const room = (transparent ? COLOURS.transparent : COLOURS.opaque).room;
  return `[<col=${room.toString(16).padStart(6, '0')}>${channel.replace(/[<>]/g, '')}</col>] `;
}

/** The message area's layout (box-relative). */
export const CHAT = {
  font: 495,
  lineX: 10,
  lineW: 486,
  rowH: 14,
  newestTop: 104,
  rows: [6, 120] as const,
  right: 496,
  scrollX: 496,
  inputY: 120,
  /** Room between "Name:" and the message. */
  gap: 3,
} as const;

const SPRITES = {
  opaque: { up: 773, down: 788, top: 789, mid: 790, bottom: 791, track: 792 },
  transparent: { up: 1185, down: 1186, top: 1187, mid: 1188, bottom: 1190, track: 792 },
};

/**
 * The sprites the drawn message area needs (its scrollbar, both looks): fetched with the HUD's own (plan.ts
 * hudSpriteIds). Newer recordings leave the message area out, so no recorded part names them.
 */
export const CHATBOX_SPRITES: readonly number[] = [...new Set([...Object.values(SPRITES.opaque), ...Object.values(SPRITES.transparent)])];

type Measure = Pick<GlyphFont, 'taggedWidth' | 'componentLines' | 'ascent'>;

/**
 * The message area's pieces (lines, scrollbar, rule, input line), placed for a chatbox whose top-left
 * is (left, top): drawn like any recorded interface piece (draw.ts drawSide). Newest at the bottom; a
 * message too wide for its line wraps onto more, as the client wraps it.
 */
export function chatboxPieces(lines: readonly HudChatLine[], s: ChatboxSettings, font: Measure, left: number, top: number, view: ChatView = ALL_VIEW): SideItem[] {
  const transparent = s.transparent === true;
  const c = transparent ? COLOURS.transparent : COLOURS.opaque;
  const sp = transparent ? SPRITES.transparent : SPRITES.opaque;
  const out: SideItem[] = [];
  const shadow = transparent;
  const rows: [number, number] = [top + CHAT.rows[0], top + CHAT.rows[1]];
  const shift = s.scrollLeft ? 16 + 3 : 0;
  const cols: [number, number] = s.scrollLeft ? [left + 7 + 16, left + CHAT.right + 16] : [left + 7, left + CHAT.right];
  const tsColour = s.timestamp ? (transparent ? s.timestamp.transparent : s.timestamp.opaque) : null;
  const split = s.splitPm !== false;
  let y = top + CHAT.newestTop + CHAT.rowH;
  for (let i = lines.length - 1; i >= 0 && y > rows[0]; i--) {
    const l = lines[i];
    if (!listedInView(l.type, view, split)) continue;
    let ts = '';
    if (s.timestamp && l.ms !== undefined) {
      const t = formatTimestamp(s.timestamp.format, l.ms, s.tz);
      ts = (tsColour !== null ? `<col=${tsColour.toString(16).padStart(6, '0')}>${t}</col>` : t) + ' ';
    }
    const x0 = left + CHAT.lineX + shift;
    const pm = PM_TYPES.has(l.type);
    const said = (NAMED.has(l.type) || (pm && l.type !== 5)) && !!l.name;
    const name = said ? pmHead(l) : '';
    const base = CHANNEL.has(l.type) ? c.channel : l.type === 101 ? c.trade : pm ? c.pm : c.text;
    const room = channelPrefix(l.channel, transparent);
    if (name) {
      const head = `${ts}${room}${name}:`;
      const mx = x0 + font.taggedWidth(head) + CHAT.gap;
      const mw = Math.max(1, cols[1] - mx);
      const n = Math.max(1, font.componentLines(l.text, mw, 2 * CHAT.rowH).length);
      y -= n * CHAT.rowH;
      out.push({ k: 'text', x: x0, y, w: CHAT.lineW, h: CHAT.rowH, font: CHAT.font, colour: c.name, xAlign: 0, yAlign: 0, shadow, text: head, rows, cols });
      out.push({ k: 'text', x: mx, y, w: mw, h: n * CHAT.rowH, font: CHAT.font, colour: CHANNEL.has(l.type) ? c.channel : pm ? c.pm : c.said, xAlign: 0, yAlign: 0, shadow, text: l.text, rows, cols });
    } else {
      const text = ts + room + lineText(l, transparent, false);
      const n = Math.max(1, font.componentLines(text, CHAT.lineW, 2 * CHAT.rowH).length);
      y -= n * CHAT.rowH;
      out.push({ k: 'text', x: x0, y, w: CHAT.lineW, h: n * CHAT.rowH, font: CHAT.font, colour: base, xAlign: 0, yAlign: 0, shadow, text, rows, cols });
    }
  }
  // The scrollbar, scrolled to the bottom; the client keeps far more history than a tape carries, so
  // its dragger is at its least (10 high).
  const sx = left + (s.scrollLeft ? 7 : CHAT.scrollX);
  const up = top + CHAT.rows[0];
  const down = top + CHAT.rows[1] - 16;
  const drag = 10;
  out.push({ k: 'sprite', x: sx, y: up + 16, w: 16, h: down - up - 16, sprite: sp.track, opacity: 0, tiled: false });
  out.push({ k: 'sprite', x: sx, y: down - drag, w: 16, h: drag, sprite: sp.mid, opacity: 0, tiled: false });
  out.push({ k: 'sprite', x: sx, y: down - drag, w: 16, h: 5, sprite: sp.top, opacity: 0, tiled: false });
  out.push({ k: 'sprite', x: sx, y: down - 5, w: 16, h: 5, sprite: sp.bottom, opacity: 0, tiled: false });
  out.push({ k: 'sprite', x: sx, y: up, w: 16, h: 16, sprite: sp.up, opacity: 0, tiled: false });
  out.push({ k: 'sprite', x: sx, y: down, w: 16, h: 16, sprite: sp.down, opacity: 0, tiled: false });
  // The rule over the input line, then the input line itself, empty (nothing typed is ever recorded).
  if (!transparent) out.push({ k: 'box', x: left + 7, y: top + CHAT.inputY, w: 505, h: 1, colour: 0x807660, opacity: 0, filled: true });
  const who = s.me ?? '';
  const input = s.enterToChat ? `${who ? `${who}: ` : ''}Press Enter to Chat...` : `${who}: <col=${c.input.toString(16).padStart(6, '0')}>*</col>`;
  out.push({ k: 'text', x: left + CHAT.lineX, y: top + CHAT.inputY, w: 502, h: 16, font: CHAT.font, colour: c.name, xAlign: 0, yAlign: 2, shadow, text: input });
  return out;
}

/** A line's sender as written before its message ("From Name" or "To Name" for a private one), its no-break spaces as spaces. */
function pmHead(l: HudChatLine): string {
  const name = (l.drawnName ?? l.name).replace(/\u00a0/g, ' ');
  if (l.type === 6) return `To ${name}`;
  if (l.type === 3 || l.type === 7) return `From ${name}`;
  return name;
}

/** The split private chat (interface 163): its lines' look and room. */
export const SPLIT_CHAT = {
  font: 495,
  /** The game's split private chat colour (varp 3008 when the player set one). */
  colour: 0x00ffff,
  rowH: 14,
  /** Lines it shows at most. */
  lines: 5,
  /** Its newest line's bottom, above the chat area's top (or the tab buttons' while the chatbox is closed). */
  gap: 3,
} as const;

/**
 * The split private chat as the client draws it while "Split friends private chat" is on (the game's
 * default, and the case when a recording doesn't say): the last private messages, logins and logouts,
 * newest at the bottom just above the chatbox (its button row while closed), from the canvas's left
 * edge, shadowed, in the split chat colour. Chat Timestamps puts the time before each in the same colour.
 * Tapes only carry private messages while the streamer's switch shows them (the recorder and privacy.ts).
 */
export function splitChatPieces(lines: readonly HudChatLine[], s: ChatboxSettings, left: number, bottom: number): SideItem[] {
  if (s.splitPm === false) return [];
  const out: SideItem[] = [];
  const colour = s.splitColour ?? SPLIT_CHAT.colour;
  let y = bottom - SPLIT_CHAT.gap;
  for (let i = lines.length - 1; i >= 0 && out.length < SPLIT_CHAT.lines; i--) {
    const l = lines[i];
    if (!PM_TYPES.has(l.type)) continue;
    const ts = s.timestamp && l.ms !== undefined ? `${formatTimestamp(s.timestamp.format, l.ms, s.tz)} ` : '';
    const text = l.type === 5 || !l.name ? l.text : `${pmHead(l)}: ${l.text}`;
    y -= SPLIT_CHAT.rowH;
    out.push({ k: 'text', x: left, y, w: 512, h: SPLIT_CHAT.rowH, font: SPLIT_CHAT.font, colour, xAlign: 0, yAlign: 2, shadow: true, text: ts + text });
  }
  return out;
}
