/**
 * Chat Fade (hub "chat-fade"): while the chatbox is collapsed, the last few chat messages float above
 * where it was, in the RuneScape Small font, and each fades out a few seconds after it arrived.
 *
 * Its message list comes from the tape's chat lines: a message is shown from the tick it arrived, held
 * at full opacity for the display duration, then faded over the fade duration. The game's chat tabs
 * (their "On"/"Filtered"/"Off" lines in the recorded chatbox) hide what they hide in the chatbox.
 * Typed text, private messages and chat icons are not on the tape (see the report in chatFadeData).
 */
import { safeRegexLines, subject } from './safeRegex';
import type { Argb } from '../parse';
import { measureWith, type Measure } from './draw';
import type { HubxPanel, HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, colourOr, int, oneOf, reader, rgba } from './util';

/** ChatMessageType ids as the tape's chat lines carry them (GIM chat reports -1). */
export const T = {
  GAMEMESSAGE: 0,
  MODCHAT: 1,
  PUBLICCHAT: 2,
  PRIVATECHAT: 3,
  ENGINE: 4,
  LOGINLOGOUTNOTIFICATION: 5,
  PRIVATECHATOUT: 6,
  MODPRIVATECHAT: 7,
  FRIENDSCHAT: 9,
  FRIENDSCHATNOTIFICATION: 11,
  TRADE_SENT: 12,
  BROADCAST: 14,
  ITEM_EXAMINE: 27,
  NPC_EXAMINE: 28,
  OBJECT_EXAMINE: 29,
  FRIENDNOTIFICATION: 30,
  IGNORENOTIFICATION: 31,
  CLAN_CHAT: 41,
  CLAN_MESSAGE: 43,
  CLAN_GUEST_CHAT: 44,
  CLAN_GUEST_MESSAGE: 46,
  AUTOTYPER: 90,
  MODAUTOTYPER: 91,
  CONSOLE: 99,
  TRADEREQ: 101,
  TRADE: 102,
  SPAM: 105,
  WELCOME: 108,
  CLAN_GIM: -1,
  DIALOG: 114,
  MESBOX: 115,
  NPC_SAY: 116,
} as const;

type Kind = 'game' | 'notice' | 'public' | 'private' | 'clan' | 'guest' | 'gim' | 'fc' | 'trade' | 'broadcast' | 'examine' | 'npc' | 'other';

/** What the plugin treats a message type as (its show switch, colour and chat tab all follow this). */
export function kindOf(type: number): Kind {
  switch (type) {
    case T.GAMEMESSAGE:
    case T.ENGINE:
    case T.SPAM:
    case T.WELCOME:
    case T.CONSOLE:
      return 'game';
    case T.LOGINLOGOUTNOTIFICATION:
    case T.FRIENDNOTIFICATION:
    case T.IGNORENOTIFICATION:
      return 'notice';
    case T.PUBLICCHAT:
    case T.MODCHAT:
    case T.AUTOTYPER:
    case T.MODAUTOTYPER:
      return 'public';
    case T.PRIVATECHAT:
    case T.MODPRIVATECHAT:
    case T.PRIVATECHATOUT:
      return 'private';
    case T.CLAN_CHAT:
    case T.CLAN_MESSAGE:
      return 'clan';
    case T.CLAN_GUEST_CHAT:
    case T.CLAN_GUEST_MESSAGE:
      return 'guest';
    case T.CLAN_GIM:
      return 'gim';
    case T.FRIENDSCHAT:
    case T.FRIENDSCHATNOTIFICATION:
      return 'fc';
    case T.TRADE:
    case T.TRADE_SENT:
    case T.TRADEREQ:
      return 'trade';
    case T.BROADCAST:
      return 'broadcast';
    case T.ITEM_EXAMINE:
    case T.NPC_EXAMINE:
    case T.OBJECT_EXAMINE:
      return 'examine';
    case T.DIALOG:
    case T.MESBOX:
    case T.NPC_SAY:
      return 'npc';
    default:
      return 'other';
  }
}

export const isNpcSpeech = (type: number) => type === T.DIALOG || type === T.MESBOX || type === T.NPC_SAY;

/** What players say over their heads (public chat), carried a frame late. */
const SAID = new Set<number>([T.PUBLICCHAT, T.MODCHAT, T.AUTOTYPER, T.MODAUTOTYPER]);
/** Text a player typed (not markup: never macro-expanded). */
const PLAYER_AUTHORED = new Set<number>([T.PUBLICCHAT, T.MODCHAT, T.AUTOTYPER, T.MODAUTOTYPER, T.PRIVATECHAT, T.MODPRIVATECHAT, T.PRIVATECHATOUT, T.CLAN_CHAT, T.CLAN_GUEST_CHAT, T.CLAN_GIM, T.FRIENDSCHAT]);
/** Types whose sender the name filter applies to. */
const FILTERABLE_PLAYER_CHAT = new Set<number>([T.PUBLICCHAT, T.MODCHAT, T.AUTOTYPER, T.PRIVATECHAT, T.MODPRIVATECHAT, T.FRIENDSCHAT, T.CLAN_CHAT, T.CLAN_GUEST_CHAT, T.CLAN_GIM]);
/** Game-authored types folded with a counter when "Collapse Duplicate Game Messages" is on. */
const COLLAPSIBLE_GAME_CHAT = new Set<number>([T.ENGINE, T.GAMEMESSAGE, T.ITEM_EXAMINE, T.NPC_EXAMINE, T.OBJECT_EXAMINE, T.SPAM, T.NPC_SAY]);
/** Game-authored types the word filter applies to when "Filter Game Chat" is on. */
const FILTERABLE_GAME_CHAT = new Set<number>([T.GAMEMESSAGE, T.ENGINE, T.FRIENDSCHATNOTIFICATION, T.ITEM_EXAMINE, T.NPC_EXAMINE, T.OBJECT_EXAMINE, T.SPAM, T.CLAN_MESSAGE, T.CLAN_GUEST_MESSAGE, T.NPC_SAY]);

/** The plugin's own colour per kind ("Use Default Colors"), ARGB (literals: nothing called while the module loads). */
const DEFAULT_COLOURS: Record<Kind, Argb> = {
  game: 0xff64c8ff,
  notice: 0xffffff64,
  public: 0xffffffff,
  private: 0xff64ffc8,
  clan: 0xffff8282,
  guest: 0xff00d300,
  gim: 0xff7f0000,
  fc: 0xffffa064,
  trade: 0xffdc96ff,
  broadcast: 0xffffd700,
  examine: 0xff96ff96,
  npc: 0xffffdc50,
  other: 0xffffffff,
};

export type FilterType = 'CENSOR_WORDS' | 'CENSOR_MESSAGE' | 'REMOVE_MESSAGE';
const CENSORED_MESSAGE = 'Hey, everyone, I just tried to say something very silly!';

export interface ChatFadeSettings {
  displayMs: number;
  fadeMs: number;
  maxMessages: number;
  /** Game font standing in for its FontType (small 494, regular 495, bold 496). */
  font: number;
  maxWidth: number;
  xOffset: number;
  yOffset: number;
  bottomPadding: number;
  lineSpacing: number;
  wrapIndent: number;
  anchored: boolean;
  newestFirst: boolean;
  wrap: boolean;
  colorizeUsernames: boolean;
  usernameColour: Argb;
  colorizeNpcNames: boolean;
  npcNameColour: Argb;
  preserveInline: boolean;
  /** Per-kind colour in use (the defaults, or the custom pickers when "Use Default Colors" is off). */
  colours: Record<Kind, Argb>;
  onlyWhenHidden: boolean;
  showPmDirection: boolean;
  collapseGame: boolean;
  collapsePlayer: boolean;
  hideWhenDialogOpen: boolean;
  /** Show switches per kind. */
  show: Record<Kind, boolean>;
  ignoredFragments: readonly string[];
  ignoredRegex: readonly RegExp[];
  filter: WordFilter;
  filterGameChat: boolean;
  allowOnlyMatching: boolean;
  watchedMs: number;
  watch: WordFilter;
  highlightLoot: boolean;
  highlightCollectionLog: boolean;
  collectionLogColour: Argb;
  /** Value tiers, highest first: [threshold, colour]. */
  tiers: readonly (readonly [number, Argb])[];
}

/** Words (literal), regexes and name regexes, as the plugin's MessageFilter compiles them. */
export interface WordFilter {
  words: readonly RegExp[];
  names: readonly RegExp[];
  type: FilterType;
}

const csv = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * One case-insensitive regex per line; a line that isn't a valid one is skipped, as the plugin skips it,
 * and so is one that could hang the viewer (safeRegex: the streamer's patterns run in every browser).
 */
const regexLines = (v: string | undefined, flags = 'i'): RegExp[] => safeRegexLines(v, flags);

export const filterActive = (f: WordFilter) => f.words.length > 0 || f.names.length > 0;

/** The game's name form for matching (Text.standardize): no tags, no-break spaces as spaces, lower case. */
const standardize = (s: string) => s.replace(/<[^>]*>/g, '').replace(/[ _-]/g, ' ').trim().toLowerCase();

export type FilterResult = { outcome: 'pass' } | { outcome: 'block' } | { outcome: 'censored'; text: string };

/** MessageFilter.apply: a filtered name censors or removes the whole line; words are starred, or censor or remove it. */
export function applyFilter(f: WordFilter, sender: string | null, message: string): FilterResult {
  if (!filterActive(f)) return { outcome: 'pass' };
  if (sender && f.names.some((r) => r.test(subject(standardize(sender), r)))) {
    if (f.type === 'REMOVE_MESSAGE') return { outcome: 'block' };
    return { outcome: 'censored', text: f.type === 'CENSOR_MESSAGE' ? CENSORED_MESSAGE : '*'.repeat(message.length) };
  }
  let plain = subject(message);
  let censored = false;
  for (const r of f.words) {
    const g = new RegExp(r.source, r.flags.includes('g') ? r.flags : r.flags + 'g');
    // Run only on as much text as the pattern is allowed (safeRegex); the rest is kept as it is.
    const head = subject(plain, r);
    const rest = plain.slice(head.length);
    let out = '';
    let idx = 0;
    for (let m = g.exec(head); m; m = g.exec(head)) {
      if (m[0].length === 0) {
        g.lastIndex++;
        continue;
      }
      if (f.type === 'CENSOR_MESSAGE') return { outcome: 'censored', text: CENSORED_MESSAGE };
      if (f.type === 'REMOVE_MESSAGE') return { outcome: 'block' };
      out += head.slice(idx, m.index) + '*'.repeat(m[0].length);
      idx = m.index + m[0].length;
      censored = true;
    }
    plain = out + head.slice(idx) + rest;
  }
  return censored ? { outcome: 'censored', text: plain } : { outcome: 'pass' };
}

/** MessageFilter.matches: the watch list's test (a name, or any word or regex). */
export function filterMatches(f: WordFilter, sender: string | null, message: string): boolean {
  if (!filterActive(f)) return false;
  if (sender && f.names.some((r) => r.test(subject(standardize(sender), r)))) return true;
  return f.words.some((r) => r.test(subject(message, r)));
}

const FONTS = { SMALL: 494, REGULAR: 495, BOLD: 496 } as const;

export function chatFadeSettings(m: ReadonlyMap<string, string>): ChatFadeSettings {
  const g = reader(m, 'chatfade');
  const useOriginal = bool(g('useOriginalColors'), true);
  const custom: Record<Kind, Argb> = {
    game: colourOr(g('gameMessageColor'), DEFAULT_COLOURS.game),
    notice: colourOr(g('notificationColor'), DEFAULT_COLOURS.notice),
    public: colourOr(g('publicChatColor'), DEFAULT_COLOURS.public),
    private: colourOr(g('privateChatColor'), DEFAULT_COLOURS.private),
    clan: colourOr(g('clanChatColor'), DEFAULT_COLOURS.clan),
    guest: colourOr(g('guestChatColor'), DEFAULT_COLOURS.guest),
    gim: colourOr(g('gimChatColor'), DEFAULT_COLOURS.gim),
    fc: colourOr(g('friendsChatColor'), DEFAULT_COLOURS.fc),
    trade: colourOr(g('tradeColor'), DEFAULT_COLOURS.trade),
    broadcast: colourOr(g('broadcastColor'), DEFAULT_COLOURS.broadcast),
    examine: colourOr(g('examineColor'), DEFAULT_COLOURS.examine),
    npc: colourOr(g('npcDialogueColor'), DEFAULT_COLOURS.npc),
    // The custom set has no "other": anything unlisted takes the game message colour.
    other: colourOr(g('gameMessageColor'), DEFAULT_COLOURS.game),
  };
  const showGame = bool(g('showGameMessages'), true);
  const filterType = oneOf(g('filterType'), ['CENSOR_WORDS', 'CENSOR_MESSAGE', 'REMOVE_MESSAGE'] as const, 'CENSOR_WORDS');
  const words = (key: string, rxKey: string) => [...csv(g(key)).map((w) => new RegExp(escapeRe(w), 'i')), ...regexLines(g(rxKey))];
  return {
    displayMs: int(g('displayDuration'), 3, 1, 30) * 1000,
    fadeMs: int(g('fadeDuration'), 2, 1, 10) * 1000,
    maxMessages: int(g('maxMessages'), 8, 1, 20),
    font: FONTS[oneOf(g('fontType'), ['SMALL', 'REGULAR', 'BOLD'] as const, 'SMALL')],
    maxWidth: int(g('maxMessageWidth'), 500, 100, 1000),
    xOffset: int(g('xOffset'), 0, -2000, 2000),
    yOffset: int(g('yOffset'), 0, -2000, 2000),
    bottomPadding: int(g('bottomPadding'), 4, 0, 100),
    lineSpacing: int(g('lineSpacing'), 1, 0, 20),
    wrapIndent: int(g('wrapIndent'), 12, 0, 100),
    anchored: bool(g('anchoredOverlay'), false),
    newestFirst: bool(g('newestFirst'), false),
    wrap: bool(g('wrapMessages'), true),
    colorizeUsernames: bool(g('colorizeUsernames'), true),
    usernameColour: colourOr(g('usernameColor'), rgba(255, 255, 255)),
    colorizeNpcNames: bool(g('colorizeNpcNames'), true),
    npcNameColour: colourOr(g('npcNameColor'), rgba(255, 220, 80)),
    preserveInline: bool(g('preserveInlineColors'), true),
    colours: useOriginal ? DEFAULT_COLOURS : custom,
    onlyWhenHidden: bool(g('onlyWhenCollapsed'), true),
    showPmDirection: bool(g('showPmDirection'), true),
    collapseGame: bool(g('collapseGameMessages'), false),
    collapsePlayer: bool(g('collapsePlayerMessages'), false),
    hideWhenDialogOpen: bool(g('hideWhenDialogOpen'), false),
    show: {
      game: showGame,
      notice: showGame,
      public: bool(g('showPublicChat'), true),
      private: bool(g('showPrivateChat'), true),
      clan: bool(g('showClanChat'), true),
      guest: bool(g('showGuestClanChat'), true),
      gim: bool(g('showGIMChat'), true),
      fc: bool(g('showFriendsChat'), true),
      trade: bool(g('showTradeMessages'), false),
      broadcast: bool(g('showBroadcasts'), true),
      examine: bool(g('showExamineMessages'), false),
      npc: bool(g('showNpcDialogue'), true),
      other: showGame,
    },
    ignoredFragments: csv(g('ignoredMessages')).map((s) => s.toLowerCase()),
    ignoredRegex: regexLines(g('ignoredRegex')),
    filter: { words: words('filteredWords', 'filteredRegex'), names: regexLines(g('filteredNames')), type: filterType },
    filterGameChat: bool(g('filterGameChat'), false),
    allowOnlyMatching: bool(g('allowOnlyMatching'), false),
    watchedMs: int(g('watchedDuration'), 0, 0, 600) * 1000,
    watch: { words: words('allowedWords', 'allowedRegex'), names: regexLines(g('allowedNames')), type: 'CENSOR_WORDS' },
    highlightLoot: bool(g('highlightLootValue'), true),
    highlightCollectionLog: bool(g('highlightCollectionLog'), true),
    collectionLogColour: colourOr(g('collectionLogColor'), rgba(0xff, 0xd7, 0x00)),
    tiers: [
      [int(g('insaneValuePrice'), 50_000_000, 0, 2 ** 31 - 1), colourOr(g('insaneValueColor'), rgba(0xff, 0x66, 0xb2))],
      [int(g('highValuePrice'), 5_000_000, 0, 2 ** 31 - 1), colourOr(g('highValueColor'), rgba(0xff, 0x96, 0x00))],
      [int(g('mediumValuePrice'), 500_000, 0, 2 ** 31 - 1), colourOr(g('mediumValueColor'), rgba(0x99, 0xff, 0x99))],
      [int(g('lowValuePrice'), 20_000, 0, 2 ** 31 - 1), colourOr(g('lowValueColor'), rgba(0x66, 0xb2, 0xff))],
    ],
  };
}

/** A run of one colour. */
export interface Span {
  text: string;
  colour: Argb;
}

/** A message the plugin holds. */
export interface FadeLine {
  /** Replay ms it arrived. */
  at: number;
  type: number;
  /** Shown before the text ("Bob: "), with "From"/"To" on private messages; null for game messages. */
  sender: string | null;
  text: string;
  colour: Argb;
  /** Coloured runs when the message has more than its type's colour; else null. */
  spans: readonly Span[] | null;
  count: number;
  watched: boolean;
}

/** What the plugin has on one tick. */
export interface ChatFadeTick {
  lines: readonly FadeLine[];
  /** The chatbox's message area is closed (only its tab buttons show). */
  away: boolean;
  /** Something else uses the chat area (an interface nested in the chatbox: dialogue, a prompt). */
  dialog: boolean;
  /** Top of the open chat area, game pixels, when it is open. */
  chatTop: number | null;
}

/**
 * The client's colour macros (client.macroExpand) as they come out over the collapsed chatbox: the
 * highlight ones measured off the real client's captures (mes_hl_red agrees with the HUD's), the
 * classic ones the old palette.
 */
const MACROS: Record<string, number> = {
  mes_hl_red: 0xef1020,
  mes_hl_pur: 0x6800bf,
  mes_hl_mag: 0xf80088,
  mes_hl_blu: 0x0000ba,
  mes_hl_ora: 0xbf5600,
  mes_hl_gre: 0x087010,
  red: 0xff0000,
  gre: 0x00ff00,
  blu: 0x0000ff,
  yel: 0xffff00,
  cya: 0x00ffff,
  mag: 0xff00ff,
  whi: 0xffffff,
  bla: 0x000000,
  or1: 0xffb000,
  or2: 0xff9040,
  or3: 0xff7000,
  gr1: 0xc0ff00,
  gr2: 0x80ff00,
  gr3: 0x40ff00,
  dbl: 0x000080,
};

/** Combat Achievement and level-up messages' machine prefixes ("CA_ID:413|", "7|"). */
const CA_ID_PREFIX = /^((?:<[^>]+>|\s)*)CA_ID:\d+\s*\|?/;
const SKILL_ID_PREFIX = /^((?:<[^>]+>|\s)*)\d+\|/;

export function stripIngestPrefixes(raw: string): string {
  return raw.replace(CA_ID_PREFIX, '$1').trim().replace(SKILL_ID_PREFIX, '$1').trim();
}

/**
 * Text with markup into coloured runs: <col=rrggbb>, </col> back to `fallback`, the game's @code@ colour
 * macros, escaped printables (<lt>, <gt>, <at>, <nbh>) as their characters, other tags dropped. Null
 * when everything is in `fallback` (one colour says it all).
 */
export function colourSpans(raw: string, fallback: Argb, macros: boolean): Span[] | null {
  const spans: Span[] = [];
  let colour = fallback;
  let buf = '';
  const flush = () => {
    if (buf) spans.push({ text: buf, colour });
    buf = '';
  };
  const re = macros ? /<col=([0-9a-fA-F]{6})>|<\/col>|<([a-z]+)>|<[^>]*>|@([a-z0-9_]+)@/g : /<col=([0-9a-fA-F]{6})>|<\/col>|<([a-z]+)>|<[^>]*>/g;
  let last = 0;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    buf += raw.slice(last, m.index).replace(/\n/g, ' ');
    last = m.index + m[0].length;
    if (m[1]) {
      flush();
      colour = (0xff000000 | parseInt(m[1], 16)) >>> 0;
    } else if (m[0] === '</col>') {
      flush();
      colour = fallback;
    } else if (m[2] && ENTITIES[m[2]] != null) buf += ENTITIES[m[2]];
    else if (m[3] != null) {
      // An unknown macro: the client drops it and leaves the colour as it was.
      const c = MACROS[m[3]];
      if (c != null) {
        flush();
        colour = (0xff000000 | c) >>> 0;
      }
    }
  }
  buf += raw.slice(last).replace(/\n/g, ' ');
  flush();
  // Leading space left by a dropped icon or tag.
  while (spans.length && !spans[0].text.trim()) spans.shift();
  if (spans.length) spans[0] = { ...spans[0], text: spans[0].text.replace(/^\s+/, '') };
  const kept = spans.filter((s) => s.text);
  if (kept.every((s) => s.colour === fallback)) return null;
  return kept;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', at: '@', nbh: '-', br: ' ', n: ' ' };

/** The message as plain text (what's matched and measured): markup and macros out, line breaks as spaces. */
export function displayText(raw: string, macros: boolean): string {
  let s = raw.replace(/<([a-z]+)>/g, (t, n: string) => ENTITIES[n] ?? t).replace(/<[^>]*>/g, '');
  if (macros) s = s.replace(/@([a-z0-9_]+)@/g, '');
  return s.replace(/\n/g, ' ').trim();
}

/** Clan drop broadcasts and "Valuable drop": the item and its value; collection log items. */
const DROP = /(?:received a drop|Valuable drop): ((?:[\d,]+ x )?.+? \(([\d,]+) coins\))/;
const COLLECTION_LOG = /received a new collection log item: (.+?) \(\d+\/\d+\)/;

/** Recolours [start, end) of the plain text over the runs (Highlighter.highlightRange, replacing the game's colours too). */
export function highlightRange(spans: readonly Span[] | null, plain: string, fallback: Argb, start: number, end: number, colour: Argb): Span[] | null {
  if (start < 0 || end > plain.length || start >= end) return spans ? [...spans] : null;
  const source = spans?.length ? spans : [{ text: plain, colour: fallback }];
  const out: Span[] = [];
  let off = 0;
  for (const s of source) {
    const a = off;
    const b = off + s.text.length;
    off = b;
    if (b <= start || a >= end) {
      out.push(s);
      continue;
    }
    const ls = Math.max(start, a) - a;
    const le = Math.min(end, b) - a;
    if (ls > 0) out.push({ text: s.text.slice(0, ls), colour: s.colour });
    out.push({ text: s.text.slice(ls, le), colour });
    if (le < s.text.length) out.push({ text: s.text.slice(le), colour: s.colour });
  }
  return out;
}

function lootHighlight(s: ChatFadeSettings, spans: Span[] | null, plain: string, fallback: Argb): Span[] | null {
  if (s.highlightLoot) {
    const m = DROP.exec(plain);
    if (m) {
      const value = Number(m[2].replace(/,/g, ''));
      const tier = s.tiers.find(([min]) => value >= min);
      const start = m.index + m[0].indexOf(m[1]);
      return tier ? highlightRange(spans, plain, fallback, start, start + m[1].length, tier[1]) : spans;
    }
  }
  if (s.highlightCollectionLog) {
    const m = COLLECTION_LOG.exec(plain);
    if (m) {
      const start = m.index + m[0].indexOf(m[1]);
      return highlightRange(spans, plain, fallback, start, start + m[1].length, s.collectionLogColour);
    }
  }
  return spans;
}

/** A tab's state line as the recorded chatbox shows it ("On", "Filtered", "Off", "Friends", "Hide"), by tab label. */
export type TabStates = Readonly<Record<string, string>>;

/** ChatFadePlugin.isAllowedByChatFilter: what the game's chat tabs hide is hidden here too. */
export function allowedByTabs(type: number, tabs: TabStates): boolean {
  const off = (tab: string) => tabs[tab] === 'Off';
  switch (kindOf(type)) {
    case 'game':
      if (type === T.SPAM) return !(off('Game') || tabs.Game === 'Filtered');
      return !off('Game');
    case 'notice':
      return !off('Game');
    case 'public':
      // "Friends" keeps you and your friends; the tape doesn't say who they are, so they all show.
      return !(off('Public') || tabs.Public === 'Hide');
    case 'private':
      return !off('Private');
    case 'clan':
    case 'guest':
    case 'gim':
      return !off('Clan');
    case 'fc':
      return !off('Channel');
    case 'trade':
      return !off('Trade');
    default:
      return true;
  }
}

/** A chat line off the tape: [type, name, text]. */
export type TapeChat = readonly [number, string, string];

/**
 * ChatFadePlugin.onChatMessage for one recorded line at replay ms `now`: the list as it is after it
 * (the same list when the line is left out, a new one otherwise).
 */
export function ingest(lines: readonly FadeLine[], c: TapeChat, now: number, s: ChatFadeSettings, tabs: TabStates): readonly FadeLine[] {
  const [type, name, message] = c;
  const kind = kindOf(type);
  if (!s.show[kind] || !allowedByTabs(type, tabs)) return lines;
  // Player text is not markup: its @...@ stays as typed.
  const player = PLAYER_AUTHORED.has(type);
  const plainAll = displayText(message, !player);
  const lower = plainAll.toLowerCase();
  if (s.ignoredFragments.some((f) => lower.includes(f)) || s.ignoredRegex.some((r) => r.test(subject(lower, r)))) return lines;
  const senderIn = name ? name : null;
  const watched = filterActive(s.watch) && filterMatches(s.watch, senderIn, plainAll);
  if (s.allowOnlyMatching && filterActive(s.watch) && !watched) return lines;
  let result: FilterResult = { outcome: 'pass' };
  if (filterActive(s.filter)) {
    if (FILTERABLE_PLAYER_CHAT.has(type) && senderIn) result = applyFilter(s.filter, senderIn, plainAll);
    else if (FILTERABLE_GAME_CHAT.has(type) && s.filterGameChat) result = applyFilter(s.filter, null, plainAll);
  }
  if (result.outcome === 'block') return lines;

  let rawMessage = stripIngestPrefixes(message);
  let text = displayText(rawMessage, !player);
  let sender = senderIn;
  if (sender && s.showPmDirection) {
    if (type === T.PRIVATECHAT || type === T.MODPRIVATECHAT) sender = `From ${sender}`;
    else if (type === T.PRIVATECHATOUT) sender = `To ${sender}`;
  }
  // NPC speech comes as "Name|what they said": the name drawn like a sender's.
  if (isNpcSpeech(type)) {
    const i = text.indexOf('|');
    if (i >= 0) {
      sender = text.slice(0, i).trim();
      text = text.slice(i + 1).trim();
      const j = rawMessage.indexOf('|');
      if (j >= 0) rawMessage = rawMessage.slice(j + 1);
    }
  }
  const colour = s.colours[kind];
  let spans = colourSpans(rawMessage, colour, !player);
  if (!s.preserveInline) spans = null;
  spans = lootHighlight(s, spans, text, colour);
  if (result.outcome === 'censored') {
    text = result.text;
    spans = null;
  }

  const collapse = type === T.PUBLICCHAT || type === T.MODCHAT ? s.collapsePlayer : COLLAPSIBLE_GAME_CHAT.has(type) && s.collapseGame;
  if (collapse) {
    const life = s.displayMs + s.fadeMs;
    const watchedLife = (s.watchedMs > 0 ? s.watchedMs : s.displayMs) + s.fadeMs;
    for (let i = lines.length - 1; i >= 0; i--) {
      const e = lines[i];
      if (now - e.at > (e.watched ? watchedLife : life)) continue;
      if (e.type !== type || (e.sender || null) !== (sender || null) || e.text !== text) continue;
      // A repeat: counted, its fade restarted, and moved to the newest place.
      const next = lines.filter((_, k) => k !== i);
      next.push({ ...e, count: e.count + 1, at: now });
      return next;
    }
  }
  const next = [...lines, { at: now, type, sender: sender || null, text, colour, spans, count: 1, watched }];
  while (next.length > s.maxMessages) next.shift();
  return next;
}

/** How long a message holds at full opacity (a watched one its own time, when set). */
export const displayMsFor = (s: ChatFadeSettings, l: FadeLine) => (l.watched && s.watchedMs > 0 ? s.watchedMs : s.displayMs);

/** Its opacity `age` ms after it arrived: full, then down to nothing over the fade. */
export function fadeAlpha(s: ChatFadeSettings, l: FadeLine, age: number): number {
  const hold = displayMsFor(s, l);
  if (age < hold) return 1;
  return Math.max(0, 1 - (age - hold) / s.fadeMs);
}

/** Tick start times as the playback has them: by game cycle when every frame has one in order, else 600 ms a tick. */
export function tickTimes(frames: readonly TapeFrame[]): number[] {
  const cyc = frames.map((f) => (typeof f[6] === 'number' && Number.isSafeInteger(f[6]) && (f[6] as number) >= 0 ? (f[6] as number) : null));
  const byCycle = cyc.length > 0 && cyc.every((c, i) => c != null && (i === 0 || (c > cyc[i - 1]! && c - cyc[i - 1]! <= 3000)));
  return byCycle ? cyc.map((c) => (c! - cyc[0]!) * 20) : frames.map((_, i) => i * 600);
}

/** The recorded chatbox (w162 items): closed, nested interface, tab states, top of its message area. */
export function chatboxState(items: unknown): { away: boolean; dialog: boolean; tabs: Record<string, string>; chatTop: number | null } {
  const tabs: Record<string, string> = {};
  if (!Array.isArray(items)) return { away: false, dialog: false, tabs, chatTop: null };
  let bottom = -Infinity;
  let top = Infinity;
  let dialog = false;
  const labels: { x: number; text: string }[] = [];
  const states: { x: number; text: string }[] = [];
  for (const it of items) {
    if (!Array.isArray(it)) continue;
    if (it[0] === 6) {
      dialog = true;
      continue;
    }
    const [, x, y, , h] = it as number[];
    if (typeof y !== 'number' || typeof h !== 'number') continue;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + h);
    const t = it[it.length - 1];
    if (it[0] === 1 && typeof t === 'string') {
      if (t.startsWith('<br>')) states.push({ x, text: t.slice(4).replace(/<[^>]*>/g, '').trim() });
      else if (t.includes('<br>')) labels.push({ x, text: t.split('<br>')[0].replace(/<[^>]*>/g, '').trim() });
    }
  }
  for (const l of labels) {
    const st = states.find((s) => s.x === l.x);
    if (st) tabs[l.text] = st.text;
  }
  if (!Number.isFinite(top)) return { away: false, dialog, tabs, chatTop: null };
  // Closed: nothing above the tab buttons' row (23 high) but the row itself, and nothing nested in it.
  const away = !dialog && top >= bottom - 30;
  return { away, dialog, tabs, chatTop: away ? null : top };
}

/**
 * The plugin's list on every tick. A game message shows from the tick of the frame that carries it;
 * what players say (their chat, from the player update) shows a tick earlier, Reel writing it with the
 * frame after (both as the real client's captures show them). The first frame's lines are left out:
 * a tape cut from the middle starts with the chatbox's history there, not with new messages.
 */
export function chatFadeTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => ChatFadeSettings | null): ChatFadeTick[] {
  const times = tickTimes(frames);
  const out: ChatFadeTick[] = new Array(frames.length);
  let lines: readonly FadeLine[] = [];
  let box = chatboxState(null);
  let seen = false;
  const chatOf = (f: TapeFrame | undefined): TapeChat[] => {
    const ui = f?.[5] as { chat?: unknown } | null | undefined;
    if (!ui || typeof ui !== 'object' || !Array.isArray(ui.chat)) return [];
    return ui.chat.filter((l): l is TapeChat => Array.isArray(l) && typeof l[0] === 'number' && typeof l[2] === 'string').map((l) => [l[0], typeof l[1] === 'string' ? l[1] : '', l[2]] as const);
  };
  for (let i = 0; i < frames.length; i++) {
    const ui = frames[i][5] as Record<string, unknown> | null | undefined;
    if (ui && typeof ui === 'object' && 'w162' in ui) {
      box = chatboxState(ui.w162);
      seen = true;
    }
    const s = settingsAt(i);
    const now = times[i];
    if (!s) lines = [];
    else {
      const incoming = [...(i > 0 ? chatOf(frames[i]).filter((c) => !SAID.has(c[0])) : []), ...chatOf(frames[i + 1]).filter((c) => SAID.has(c[0]))];
      for (const c of incoming) lines = ingest(lines, c, now, s, box.tabs);
      const kept = lines.filter((l) => now - l.at <= displayMsFor(s, l) + s.fadeMs);
      if (kept.length !== lines.length) lines = kept;
    }
    out[i] = { lines, away: seen && box.away, dialog: box.dialog, chatTop: box.chatTop };
  }
  return out;
}

/** A piece of a laid-out line. */
export interface Piece {
  text: string;
  colour: Argb;
}

/** The pieces of a message's line: sender, then the body (its runs), then the repeat count. */
export function pieces(s: ChatFadeSettings, l: FadeLine): Piece[] {
  const out: Piece[] = [];
  if (l.sender) {
    const npc = isNpcSpeech(l.type);
    const colour = npc && s.colorizeNpcNames ? s.npcNameColour : !npc && s.colorizeUsernames ? s.usernameColour : l.colour;
    out.push({ text: `${l.sender}: `, colour });
  }
  if (l.spans?.length) out.push(...l.spans);
  else out.push({ text: l.text, colour: l.colour });
  if (l.count > 1) out.push({ text: ` (${l.count})`, colour: l.colour });
  return out;
}

/** The index past the next run of spaces and the word after them. */
function nextToken(text: string, from: number): number {
  let i = from;
  while (i < text.length && text[i] === ' ') i++;
  while (i < text.length && text[i] !== ' ') i++;
  return i === from ? from + 1 : i;
}

/**
 * Pieces broken into lines: the first `first` wide, the rest `cont` (narrower by the indent). Breaks at
 * spaces, the breaking space dropped; a word wider than a line is broken by character.
 */
export function wrapPieces(ps: readonly Piece[], measure: Measure, first: number, cont: number): Piece[][] {
  const lines: Piece[][] = [];
  let cur: Piece[] = [];
  let used = 0;
  let limit = first;
  const newLine = () => {
    lines.push(cur);
    cur = [];
    used = 0;
    limit = cont;
  };
  for (const p of ps) {
    let buf = '';
    let i = 0;
    while (i < p.text.length) {
      const end = nextToken(p.text, i);
      let token = p.text.slice(i, end);
      let tw = measure(token);
      if (used + tw > limit) {
        if (buf || cur.length) {
          if (buf) cur.push({ text: buf, colour: p.colour });
          buf = '';
          newLine();
          token = token.replace(/^ +/, '');
          tw = measure(token);
        }
        if (tw > limit) {
          for (const ch of token) {
            const cw = measure(ch);
            if (used + cw > limit && (buf || cur.length)) {
              if (buf) cur.push({ text: buf, colour: p.colour });
              buf = '';
              newLine();
            }
            buf += ch;
            used += cw;
          }
          i = end;
          continue;
        }
      }
      buf += token;
      used += tw;
      i = end;
    }
    if (buf) cur.push({ text: buf, colour: p.colour });
  }
  if (cur.length || !lines.length) lines.push(cur);
  return lines;
}

/** One message laid out: wrapped, or one line cut with "..." when wrapping is off. */
export function layoutLine(s: ChatFadeSettings, l: FadeLine, measure: Measure): Piece[][] {
  const indent = s.wrap ? s.wrapIndent : 0;
  const lines = wrapPieces(pieces(s, l), measure, s.maxWidth, s.maxWidth - indent);
  if (s.wrap || lines.length <= 1) return lines;
  const first = lines[0].map((p) => ({ ...p }));
  const ell = measure('...');
  let used = first.reduce((w, p) => w + measure(p.text), 0);
  while (used + ell > s.maxWidth && first.length) {
    const last = first[first.length - 1];
    const ch = last.text.slice(-1);
    used -= measure(ch);
    last.text = last.text.slice(0, -1);
    if (!last.text) first.pop();
  }
  first.push({ text: '...', colour: l.colour });
  return [first];
}

/** Lines placed: which messages fit the line budget (newest kept), each with its laid-out lines. */
export interface Stack {
  shown: { line: FadeLine; rows: Piece[][] }[];
  rows: number;
}

export function stackLines(s: ChatFadeSettings, lines: readonly FadeLine[], measure: Measure): Stack {
  const shown: Stack['shown'] = [];
  let rows = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const r = layoutLine(s, lines[i], measure);
    if (shown.length && rows + r.length > s.maxMessages) break;
    shown.unshift({ line: lines[i], rows: r });
    rows += r.length;
  }
  if (s.newestFirst) shown.reverse();
  return { shown, rows };
}

/** FontMetrics.getHeight of RuneLite's fonts, by the game font standing in. */
const FONT_HEIGHT: Record<number, number> = { 494: 12, 495: 16, 496: 16 };

/**
 * The stack drawn with its first baseline at `y0`: each run with a 1 px black shadow. The plugin sets
 * both an alpha composite and the colour's alpha, so a fading line shows at alpha squared.
 */
function drawStack(c: CanvasRenderingContext2D, x: HubxScene, s: ChatFadeSettings, st: Stack, x0: number, y0: number): void {
  const lh = (FONT_HEIGHT[s.font] ?? 16) + s.lineSpacing;
  let y = y0;
  for (const { line, rows } of st.shown) {
    const a = fadeAlpha(s, line, x.ms - line.at);
    if (a <= 0) {
      y += rows.length * lh;
      continue;
    }
    rows.forEach((row, r) => {
      let px = x0 + (r === 0 ? 0 : s.wrap ? s.wrapIndent : 0);
      for (const p of row) {
        px += drawRun(c, x, s.font, p.text, px, y, p.colour, a * a);
      }
      y += lh;
    });
  }
}

/** One run with its shadow; its advance. */
function drawRun(c: CanvasRenderingContext2D, x: HubxScene, font: number, text: string, px: number, y: number, colour: Argb, alpha: number): number {
  if (!text) return 0;
  const img = x.world.text?.(font, text, colour & 0xffffff);
  const shade = x.world.text?.(font, text, 0);
  c.save();
  c.globalAlpha *= alpha * ((colour >>> 24) / 255);
  let w: number;
  if (img && shade) {
    c.drawImage(shade.img, px + 1, y + 1 - shade.ascent);
    c.drawImage(img.img, px, y - img.ascent);
    w = img.width;
  } else {
    c.font = `${font === 494 ? 11 : 13}px Arial, sans-serif`;
    c.fillStyle = '#000';
    c.fillText(text, px + 1, y + 1);
    c.fillStyle = `rgb(${(colour >> 16) & 0xff},${(colour >> 8) & 0xff},${colour & 0xff})`;
    c.fillText(text, px, y);
    w = c.measureText(text).width;
  }
  c.restore();
  return w;
}

/** Whether the plugin draws now: the chatbox closed (unless set to always), nothing using the chat area if asked. */
function showing(s: ChatFadeSettings, t: ChatFadeTick | undefined, ms: number): t is ChatFadeTick {
  if (!t || !t.lines.length) return false;
  if (s.onlyWhenHidden && !t.away) return false;
  if (s.hideWhenDialogOpen && t.dialog) return false;
  return t.lines.some((l) => fadeAlpha(s, l, ms - l.at) > 0);
}

/** First baseline of a stack ending a line above `anchor` (firstMessageBaseline). */
export const firstBaseline = (anchor: number, lineHeight: number, spacing: number, rows: number) => anchor - (rows * (lineHeight + spacing) - spacing);

export const chatFade: HubxPlugin<ChatFadeSettings, ChatFadeTick> = {
  id: 'chatFade',
  label: 'Chat Fade',
  hubName: 'chat-fade',
  enableKey: 'chatfadeplugin',
  settings: chatFadeSettings,
  timeline: chatFadeTimeline,
  /** Its own place above the chatbox (DYNAMIC, under the interfaces by default): in the scene layer, which the HUD covers. */
  scene(x, s, t) {
    if (s.anchored || !showing(s, t, x.ms)) return;
    const measure = measureWith(x.world, s.font);
    const st = stackLines(s, t.lines, measure);
    if (!st.rows) return;
    const c = x.c;
    c.save();
    c.scale(x.scale, x.scale);
    c.imageSmoothingEnabled = false;
    const h = x.h / x.scale;
    // Above the collapsed chatbox's buttons, or above its open message area.
    const anchor = (t.away || t.chatTop == null ? h - 22 : t.chatTop) - s.bottomPadding;
    drawStack(c, x, s, st, 5 + s.xOffset, firstBaseline(anchor, FONT_HEIGHT[s.font] ?? 16, s.lineSpacing, st.rows) + s.yOffset);
    c.restore();
  },
  /** "Anchored / Draggable Overlay": a bottom-left box among RuneLite's others, as wide as its widest line. */
  panels(x, s, t): readonly HubxPanel[] {
    if (!s.anchored || !showing(s, t, x.ms)) return [];
    const measure = measureWith(x.world, s.font);
    const st = stackLines(s, t.lines, measure);
    if (!st.rows) return [];
    const lh = (FONT_HEIGHT[s.font] ?? 16) + s.lineSpacing;
    let w = 0;
    for (const { rows } of st.shown) rows.forEach((row, r) => (w = Math.max(w, (r && s.wrap ? s.wrapIndent : 0) + row.reduce((a, p) => a + measure(p.text), 0))));
    const ascent = x.world.text?.(s.font, 'A', 0xffffff)?.ascent ?? (s.font === 494 ? 9 : 12);
    return [
      {
        name: 'ChatFadeOverlay',
        position: 'BOTTOM_LEFT',
        priority: 0.75,
        w,
        h: st.rows * lh,
        draw: (c, px, py) => drawStack(c, x, s, st, px, py + ascent),
      },
    ];
  },
};
