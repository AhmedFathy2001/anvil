/**
 * A chat line's markup as the client draws it: the markers its scripts read and never draw, the game's
 * named colour tags, and RuneLite's highlight colour on its own notices.
 *
 * Markers: a combat achievement line arrives as "CA_ID:594|Congratulations, you've completed an easy
 * combat task: @ach_comp@Elemental Company</col> (1 point)." The chat box drops the "CA_ID:594|" (the id
 * only makes the line open the task when clicked). Other features tag their lines the same way
 * ("<NAME>_ID:<number>|" before the text), so any such marker is dropped.
 *
 * Named colour tags ("@mes_hl_mag@", "@ach_comp@", "@red@"): the game's clientscript 9790 fills the
 * client's tag table, the classic colours once and the message highlights twice, one set for the
 * parchment (opaque) chat box and one for the transparent one (script 9335: resizable and varbit 4608).
 * The tables below are read off that script in the cache; "@mes_normal@" and the "@clr...@" tags close.
 *
 * RuneLite's own notices (Notifier: "Spell Reminder: ...", "You have restored spec energy!") come as a
 * console line (type 99) named "RuneLite" whose text is all ChatColorType.HIGHLIGHT, the game message
 * highlight colour (ChatColorConfig: #EF1020 on both chat boxes). Older recordings carry the text before
 * RuneLite coloured it, so the colour is put back here.
 *
 * Only tag and colour parsing lives here, so the chat box's other rules (chatbox.ts) stay apart. Every
 * result is cached per line (lineText), so a frame never runs these over the whole chat.
 */
import type { HudChatLine } from './state';

/** "CA_ID:594|" and its like at the start of a message. */
const ID_MARKER = /^[A-Z][A-Z0-9_]{0,31}_ID:\d{1,9}\|/;

/** The task name in a combat achievement line, when nothing marks its colour (older lines). */
const CA_TASK = /^(Congratulations, you've completed an? \w+ combat task: )(?!<col=|@)(.+?)( \(\d+ points?\)\.?)$/;

/** Tags that close what came before them (the client's "clr" tags and "mes_normal"). */
const CLOSING: Readonly<Record<string, string>> = {
  clr_col: '</col>',
  clr_u: '</u>',
  clr_str: '</str>',
  clr_shad: '</shad>',
  clr: '</col></u></str></shad>',
  mes_normal: '</col>',
};

/** The colour tags both chat boxes share (script 9790's first list). */
const COMMON: Readonly<Record<string, number>> = {
  red: 0xff0000,
  gre: 0x00ff00,
  blu: 0x0000ff,
  yel: 0xffff00,
  cya: 0x00ffff,
  mag: 0xff00ff,
  whi: 0xffffff,
  bla: 0x000000,
  dre: 0x800000,
  dbl: 0x000080,
  dma: 0x800080,
  lre: 0xff9040,
  or1: 0xffb000,
  or2: 0xff7000,
  or3: 0xff3000,
  or4: 0xff981f,
  gr1: 0xc0ff00,
  gr2: 0x80ff00,
  gr3: 0x40ff00,
  sailing_customisation_highlight: 0xff981f,
  qj_normal: 0x000080,
  qj_highlight: 0x800000,
  qj_done: 0xff0000,
};

/** The tags with a colour for each chat box: [opaque, transparent] (script 9790's two message lists). */
const BY_BOX: Readonly<Record<string, readonly [number, number]>> = {
  mes_hl_red: [0xe00a19, 0xff3045],
  mes_hl_gre: [0x06600c, 0x229628],
  mes_hl_pur: [0x6800bf, 0xa53fff],
  mes_hl_mag: [0xef0083, 0xff289d],
  mes_hl_blu: [0x0000b2, 0x3366ff],
  mes_hl_cya: [0x00ffff, 0x00e6e6],
  mes_hl_ora: [0xb25000, 0xff8e32],
  sail_txt: [0x005f7f, 0x0090bc],
  tblock_txt: [0x4f006f, 0xc356ef],
  tempoross_warn: [0xd30b0b, 0xff9e7a],
  tempoross_info: [0x182ce5, 0x98ffff],
  tempoross_win: [0x9100b5, 0xff9fff],
  tempoross_default: [0xd30b0b, 0xff9e7a],
  sw_mes_red: [0xb20000, 0xff3232],
  sw_mes_blu: [0x0000b2, 0x3366ff],
  sw_mes_pur: [0x7f007f, 0x3366ff],
  q_mes: [0x081190, 0x0ab0ff],
  ap_mes: [0x0000ff, 0x008cff],
  league_task_comp: [0x06600c, 0x0cc919],
  xmas_mes: [0x06600c, 0x0cc919],
  ach_comp: [0x06600c, 0x0cc919],
  hcm_wf: [0x7a5b00, 0xa67c00],
  // Tooltip and farming tags (script 9790 picks these by another test; the chat box's pair stands in).
  ttip_list: [0x7f7f7f, 0xadadad],
  ttip_emph_red: [0x7c0808, 0xef1020],
  ttip_emph_red2: [0x7c0808, 0xff981f],
  farm_dead: [0x7f0000, 0xef1020],
  farm_diseased: [0x003f00, 0xef1020],
};

/** A combat task's name colour on each chat box (the "@ach_comp@" tag's). */
export const CA_TASK_COLOUR = { opaque: BY_BOX.ach_comp[0], transparent: BY_BOX.ach_comp[1] } as const;

/** RuneLite's game message highlight (ChatColorConfig opaque and transparent: the same). */
export const RUNELITE_HIGHLIGHT = 0xef1020;

const hex = (c: number) => c.toString(16).padStart(6, '0');

/** A named tag's colour on the chat box (or its closing tags), or null for a tag the client doesn't know. */
export function colourTag(name: string, transparent: boolean): string | null {
  const close = CLOSING[name];
  if (close) return close;
  const both = BY_BOX[name];
  if (both) return `<col=${hex(both[transparent ? 1 : 0])}>`;
  const c = COMMON[name];
  return c === undefined ? null : `<col=${hex(c)}>`;
}

/** A named colour tag's colour, for text drawn outside the chat box (the opaque set), or undefined. */
export function colourTagValue(name: string, transparent = false): number | undefined {
  const both = BY_BOX[name];
  return both ? both[transparent ? 1 : 0] : COMMON[name];
}

/** "@mes_hl_mag@" and the like as <col=> tags (closing ones as </col>); unknown ones left for the font to drop. */
export function expandColourTags(text: string, transparent: boolean): string {
  if (!text.includes('@')) return text;
  return text.replace(/@([a-z][a-z0-9_]{1,40})@/g, (m, name: string) => colourTag(name, transparent) ?? m);
}

/** A game message as the chat box draws it: hidden markers gone, colour tags in the chat box's colours. */
export function gameMessageText(text: string, transparent = false): string {
  const m = ID_MARKER.exec(text);
  const rest = m ? text.slice(m[0].length) : text;
  if (m?.[0].startsWith('CA_ID:') && !rest.includes('@ach_comp@')) {
    const t = CA_TASK.exec(rest);
    if (t) return `${t[1]}<col=${hex(transparent ? CA_TASK_COLOUR.transparent : CA_TASK_COLOUR.opaque)}>${t[2]}</col>${t[3]}`;
  }
  return expandColourTags(rest, transparent);
}

/** Console lines RuneLite's Notifier writes ("Spell Reminder: ...") under its title. */
const NOTIFIER = 'RuneLite';
const CONSOLE = 99;

/**
 * A line's message as the chat box draws it (not the sender's name): a game message's markers and
 * colour tags (gameMessageText), RuneLite's notices in its highlight colour. What a player typed stays as
 * typed. `said`: the line carries a sender whose words these are (chatbox.ts NAMED). As drawn (`drawnText`) when a plugin painted it.
 */
export function messageText(l: Pick<HudChatLine, 'type' | 'name' | 'text' | 'drawnText'>, transparent: boolean, said: boolean): string {
  if (said) return l.drawnText ?? l.text;
  const t = gameMessageText(l.drawnText ?? l.text, transparent);
  if (l.type === CONSOLE && l.name.replace(/<[^>]*>/g, '') === NOTIFIER && !t.startsWith('<col=')) return `<col=${hex(RUNELITE_HIGHLIGHT)}>${t}`;
  return t;
}

/** Each line's drawn message, per chat box look: worked out the first time a line is drawn, then kept. */
const drawn = new WeakMap<HudChatLine, [string | undefined, string | undefined]>();

/** messageText, cached on the line (a line's text never changes once it is on the state). */
export function lineText(l: HudChatLine, transparent: boolean, said: boolean): string {
  let e = drawn.get(l);
  if (!e) drawn.set(l, (e = [undefined, undefined]));
  const k = transparent ? 1 : 0;
  return (e[k] ??= messageText(l, transparent, said));
}
