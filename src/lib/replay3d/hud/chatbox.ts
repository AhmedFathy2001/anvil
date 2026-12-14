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
import { gameMessageText } from './chatTags';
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
}

export const DEFAULT_CHATBOX: ChatboxSettings = Object.freeze({
  transparent: null,
  scrollLeft: false,
  timestamp: null,
  enterToChat: false,
  joinLeaveTicks: 20,
  me: null,
  tz: null,
});

const TRANSPARENT_CHATBOX = 4608;
const SCROLLBAR_SIDE = 6374;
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
    for (let i = 0; i + 1 < vb.length && i < 4000; i += 2) {
      if (vb[i] === TRANSPARENT_CHATBOX) transparent = vb[i + 1] === 1;
      else if (vb[i] === SCROLLBAR_SIDE) left = vb[i + 1] === 1;
    }
    if (transparent !== next.transparent || left !== next.scrollLeft) next = { ...next, transparent, scrollLeft: left };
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
/**
 * Types the chatbox never lists: dialogue boxes (115), and what goes to the private chat area (logins
 * and logouts, private messages: 5, 3, 6, 7). Tapes already leave private messages out.
 */
const NOT_LISTED = new Set([3, 5, 6, 7, 115]);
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

/** The game's chatbox colours: opaque (parchment) and transparent. */
const COLOURS = {
  opaque: { text: 0x000000, name: 0x000000, said: 0x0000ff, channel: 0x7f0000, trade: 0x800080, input: 0x0000ff, room: 0x0000ff },
  transparent: { text: 0xffffff, name: 0xffffff, said: 0x9090ff, channel: 0xef5050, trade: 0xff00ff, input: 0x9090ff, room: 0x9090ff },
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
export function chatboxPieces(lines: readonly HudChatLine[], s: ChatboxSettings, font: Measure, left: number, top: number): SideItem[] {
  const transparent = s.transparent === true;
  const c = transparent ? COLOURS.transparent : COLOURS.opaque;
  const sp = transparent ? SPRITES.transparent : SPRITES.opaque;
  const out: SideItem[] = [];
  const shadow = transparent;
  const rows: [number, number] = [top + CHAT.rows[0], top + CHAT.rows[1]];
  const shift = s.scrollLeft ? 16 + 3 : 0;
  const cols: [number, number] = s.scrollLeft ? [left + 7 + 16, left + CHAT.right + 16] : [left + 7, left + CHAT.right];
  const tsColour = s.timestamp ? (transparent ? s.timestamp.transparent : s.timestamp.opaque) : null;
  let y = top + CHAT.newestTop + CHAT.rowH;
  for (let i = lines.length - 1; i >= 0 && y > rows[0]; i--) {
    const l = lines[i];
    if (NOT_LISTED.has(l.type)) continue;
    let ts = '';
    if (s.timestamp && l.ms !== undefined) {
      const t = formatTimestamp(s.timestamp.format, l.ms, s.tz);
      ts = (tsColour !== null ? `<col=${tsColour.toString(16).padStart(6, '0')}>${t}</col>` : t) + ' ';
    }
    const x0 = left + CHAT.lineX + shift;
    const name = NAMED.has(l.type) && l.name ? l.name.replace(/ /g, ' ') : '';
    const base = CHANNEL.has(l.type) ? c.channel : l.type === 101 ? c.trade : c.text;
    const room = channelPrefix(l.channel, transparent);
    if (name) {
      const head = `${ts}${room}${name}:`;
      const mx = x0 + font.taggedWidth(head) + CHAT.gap;
      const mw = Math.max(1, cols[1] - mx);
      const n = Math.max(1, font.componentLines(l.text, mw, 2 * CHAT.rowH).length);
      y -= n * CHAT.rowH;
      out.push({ k: 'text', x: x0, y, w: CHAT.lineW, h: CHAT.rowH, font: CHAT.font, colour: c.name, xAlign: 0, yAlign: 0, shadow, text: head, rows, cols });
      out.push({ k: 'text', x: mx, y, w: mw, h: n * CHAT.rowH, font: CHAT.font, colour: CHANNEL.has(l.type) ? c.channel : c.said, xAlign: 0, yAlign: 0, shadow, text: l.text, rows, cols });
    } else {
      const text = ts + room + gameMessageText(l.text, transparent);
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
