/**
 * Spell Reminder (hub "thrall-helper", formerly Thrall Helper): a box above the chatbox once a spell
 * runs out, "You need to summon a thrall!" until the player casts it again. Each spell has a tracker
 * (thrall on by default; death charge, mark of darkness, ward of Arceuus, shadow veil, corruption,
 * charge, vengeance, vile vigour and magic imbue off) with its own text, colour and timeout.
 *
 * A tracker is started by the spell's varbit or chat message and stops when the spell ends; the tick
 * after it stops the plugin adds the tracker's box, which shows for the timeout (wall clock) or until
 * the spell is cast again. The box's preferred width is the text's width less 20 (long and custom
 * text) or plus 10 (short), so the long text wraps onto two lines. Flashing alternates the colour with
 * the flash colour every 20 game cycles.
 *
 * The tape has no varbits, so the casts are read off what it does have: the thrall's "You resurrect"
 * message (its 10 s cooldown varbit goes to 1 the same tick) and duration from the boosted Magic level
 * (doubled with the Master combat achievements, seen when a thrall outlives its level), death charge's
 * cast graphic (60 s cooldown), mark of darkness's and charge's messages, vengeance's cast animation and
 * "Taste vengeance!" (30 s cooldown). Ward of Arceuus, shadow veil, corruption, vile vigour and magic
 * imbue need their varbits (Reel); only their custom chat patterns work here.
 */
import type { Argb } from '../parse';
import { bool, colourOr, int, oneOf, reader, rgba } from './util';
import type { HubxPanel, HubxPlugin, TapeFrame } from './types';
import {
  addedPriority,
  animStarts,
  chatOn,
  chatOnTimed,
  deaths,
  GAMEMESSAGE,
  gameCycle,
  itemIds,
  levels,
  overheadSaid,
  reminderPanel,
  spellbooks,
  spotStarts,
  standardize,
  textWidth,
  tickTimes,
  uiOf,
  wholeMatch,
} from './reminderTape';

export const STYLES = ['LONG_TEXT', 'SHORT_TEXT', 'CUSTOM_TEXT', 'INFOBOX'] as const;
export type ReminderStyle = (typeof STYLES)[number];

/** Spellbook varbit values. */
const STANDARD = 0, LUNAR = 2, ARCEUUS = 3;

/** One tracker's fixed parts: its keys, texts and defaults. */
export interface TrackerDef {
  id: string;
  /** The overlay's class (where a moved place would be stored). */
  overlay: string;
  spellbook: number;
  removedOnDeath: boolean;
  longText: string;
  shortText: string;
  keys: { enabled: string; timeout: string; only: string; style: string; custom: string; flash: string; colour: string; flashColour: string; notify: string; remove: string; gameOnly: string };
  defaults: { enabled: boolean; timeout: number; custom: string; colour: Argb };
}

const GREY = rgba(70, 70, 70, 150);

const def = (id: string, overlay: string, spellbook: number, removedOnDeath: boolean, longText: string, shortText: string, onlyKey: string, enabled: boolean, timeout: number, custom: string, colour: Argb): TrackerDef => ({
  id,
  overlay,
  spellbook,
  removedOnDeath,
  longText,
  shortText,
  keys: {
    enabled: `${id}Enabled`,
    timeout: `${id}TimeoutSeconds`,
    only: onlyKey,
    style: `${id}ReminderStyle`,
    custom: `${id}CustomText`,
    flash: `${id}ShouldFlash`,
    colour: `${id}Color`,
    flashColour: `${id}FlashColor`,
    notify: `${id}NotifyRegex`,
    remove: `${id}RemoveRegex`,
    gameOnly: `${id}MatchGameMessagesOnly`,
  },
  defaults: { enabled, timeout, custom, colour },
});

/** The trackers in the plugin's order (the order its game tick goes through them). */
export const TRACKERS: readonly TrackerDef[] = [
  {
    id: 'thrall',
    overlay: 'ThrallOverlay',
    spellbook: ARCEUUS,
    removedOnDeath: false,
    longText: 'You need to summon a thrall!',
    shortText: 'Thrall',
    // The thrall's keys predate the others' naming; its colour is stored as "flashColor2", the flash colour as "flashColor1".
    keys: { enabled: 'thrallEnabled', timeout: 'thrallTimeoutSeconds', only: 'onlyArceuus', style: 'reminderStyle', custom: 'customText', flash: 'shouldFlash', colour: 'flashColor2', flashColour: 'flashColor1', notify: 'reminderRegex', remove: 'hiderRegex', gameOnly: 'matchGameMessagesOnly' },
    defaults: { enabled: true, timeout: 60, custom: 'You need to summon a thrall!', colour: rgba(255, 0, 0, 150) },
  },
  def('deathCharge', 'DeathChargeOverlay', ARCEUUS, false, 'You need to cast Death Charge!', 'Death Charge', 'deathChargeOnlyArceuus', false, 60, 'You need to cast Death Charge!', rgba(48, 200, 215, 150)),
  def('markOfDarkness', 'MarkOfDarknessOverlay', ARCEUUS, true, 'You need to cast Mark of Darkness!', 'Mark', 'markOfDarknessOnlyArceuus', false, 60, 'You need to cast Mark of Darkness!', rgba(85, 0, 205, 150)),
  def('wardOfArceuus', 'WardOfArceuusOverlay', ARCEUUS, true, 'You need to cast Ward of Arceuus!', 'Ward', 'wardOfArceuusOnlyArceuus', false, 60, 'You need to cast Ward of Arceuus!', rgba(0, 170, 128, 150)),
  def('shadowVeil', 'ShadowVeilOverlay', ARCEUUS, false, 'You need to cast Shadow Veil!', 'Veil', 'shadowVeilOnlyArceuus', false, 60, 'You need to cast Shadow Veil!', rgba(30, 30, 50, 150)),
  def('corruption', 'CorruptionOverlay', ARCEUUS, false, 'You need to cast Corruption!', 'Corruption', 'corruptionOnlyArceuus', false, 60, 'You need to cast a Corruption spell!', rgba(70, 3, 0, 150)),
  def('charge', 'ChargeOverlay', STANDARD, false, 'You need to cast Charge!', 'Charge', 'chargeOnlyStandard', false, 60, 'You need to cast Charge!', rgba(192, 188, 0, 150)),
  def('vengeance', 'VengeanceOverlay', LUNAR, false, 'You need to cast Vengeance!', 'Veng', 'vengeanceOnlyLunar', false, 60, 'You need to cast Vengeance!', rgba(175, 175, 200, 150)),
  def('vileVigour', 'VileVigourOverlay', ARCEUUS, false, 'You need to cast Vile Vigour!', 'Vile', 'vileVigourOnlyArceuus', false, 60, 'You need to cast Vile Vigour!', rgba(107, 219, 0, 150)),
  def('magicImbue', 'MagicImbueOverlay', LUNAR, false, 'You need to cast Magic Imbue!', 'Magic Imbue', 'magicImbueOnlyLunar', false, 3, 'You need to cast Magic Imbue!', rgba(29, 151, 205, 255)),
];

export interface TrackerSettings {
  enabled: boolean;
  timeout: number;
  onlySpellbook: boolean;
  style: ReminderStyle;
  customText: string;
  flash: boolean;
  colour: Argb;
  flashColour: Argb;
  notifyRegex: string;
  removeRegex: string;
  gameOnly: boolean;
}

export interface SpellReminderSettings {
  /** In TRACKERS' order. */
  trackers: readonly TrackerSettings[];
}

export function spellReminderSettings(m: ReadonlyMap<string, string>): SpellReminderSettings {
  const g = reader(m, 'thrallhelper');
  return {
    trackers: TRACKERS.map((t) => ({
      enabled: bool(g(t.keys.enabled), t.defaults.enabled),
      timeout: int(g(t.keys.timeout), t.defaults.timeout, 0, 1e6),
      onlySpellbook: bool(g(t.keys.only), false),
      style: oneOf(g(t.keys.style), STYLES, 'LONG_TEXT'),
      customText: g(t.keys.custom) ?? t.defaults.custom,
      flash: bool(g(t.keys.flash), false),
      colour: colourOr(g(t.keys.colour), t.defaults.colour),
      flashColour: colourOr(g(t.keys.flashColour), GREY),
      notifyRegex: g(t.keys.notify) ?? '',
      removeRegex: g(t.keys.remove) ?? '',
      gameOnly: bool(g(t.keys.gameOnly), false),
    })),
  };
}

/** A tracker's box in the overlay manager: added at `since` (replay ms; its timeout counts from there) on tick `added`. */
export interface ReminderBox {
  tracker: number;
  since: number;
  added: number;
}

export interface SpellReminderTick {
  boxes: readonly ReminderBox[];
}

/** A tracker's state (SpellTracker: active, expired, finalTick). */
interface TrackerState {
  active: boolean;
  expired: boolean;
  finalTick: number;
}

const NEVER = Number.MAX_SAFE_INTEGER;
/** Skill.MAGIC; ItemID.PURGING_STAFF. */
const MAGIC = 6;
const PURGING_STAFF = 29594;
/** The thrall cast's graphics (ghost, skeleton, zombie) and death charge's. */
const THRALL_CAST_SPOTS = [1873, 1874, 1875];
const DEATH_CHARGE_SPOT = 3288;
/** Vengeance: the cast's animation and its cooldown (30 s), death charge's cooldown (60 s). */
const VENGEANCE_ANIM = 8316;
const VENGEANCE_COOLDOWN = 50;
const DEATH_CHARGE_COOLDOWN = 100;
/** Thralls take 4 ticks from summon to become active (the plugin adds them to the duration). */
const THRALL_SUMMON = 4;

/** The tracker index by id. */
const T = Object.fromEntries(TRACKERS.map((t, i) => [t.id, i])) as Record<string, number>;

/**
 * Whether the player has the Master combat achievements (CA_TIER_STATUS_MASTER, doubling thralls):
 * seen when a thrall's "returns to the grave" comes later than its boosted Magic level would allow.
 */
export function masterCombatAchievements(frames: readonly TapeFrame[]): boolean {
  const lv = levels(frames);
  let cast: { tick: number; magic: number } | null = null;
  for (let i = 0; i < frames.length; i++) {
    for (const [, , text] of chatOn(frames, i)) {
      const s = standardize(text);
      if (s.startsWith('you resurrect a') && s.endsWith('thrall.')) cast = { tick: i, magic: lv[i]?.boosted[MAGIC] ?? 0 };
      else if (cast && s.endsWith('returns to the grave.')) {
        if (cast.magic > 0 && i - cast.tick > cast.magic + 10) return true;
        cast = null;
      }
    }
  }
  return false;
}

/** The game events each tracker gets on tick `i`, worked out once over the tape. */
interface TrackerEvents {
  /** Start with a duration in ticks (null: until stopped), only when not already active where the plugin checks. */
  start: Map<number, number | null>[];
  /** Stop (when active). */
  stop: Set<number>[];
}

function trackerEvents(frames: readonly TapeFrame[]): TrackerEvents {
  const n = frames.length;
  const start: Map<number, number | null>[] = Array.from({ length: n }, () => new Map());
  const stop: Set<number>[] = Array.from({ length: n }, () => new Set());
  const lv = levels(frames);
  const master = masterCombatAchievements(frames);
  const spots = spotStarts(frames);
  const veng = animStarts(frames, VENGEANCE_ANIM);
  const taste = overheadSaid(frames, 'Taste vengeance!');
  let eq: number[] = [];
  let thrallAt = -10;
  // Vengeance's two varbits: rebound (a vengeance to give back) and its cooldown, as far as the tape shows them.
  let rebound = false;
  let vengUntil = -1;
  for (let i = 0; i < n; i++) {
    const ui = uiOf(frames[i]);
    const e = ui ? itemIds(ui.eq) : undefined;
    if (e) eq = e;
    const magic = lv[i]?.boosted[MAGIC] ?? 0;
    // `before`: a cast that came before the first frame (a live viewer's buffer cut at a teleport keeps its
    // lines in the first frame's chat, with their time): what is left of it, from tick 0.
    const thrall = (before = 0) => {
      // Casts before the first frame come oldest first: the newest of them stands.
      if (i - thrallAt <= 2 && !before) return;
      const left = magic * (master ? 2 : 1) + THRALL_SUMMON - before;
      if (left <= 0) return;
      thrallAt = i;
      start[i].set(T.thrall, left);
    };
    for (const [, , text, before] of chatOnTimed(frames, i)) {
      const s = standardize(text);
      if (s.startsWith('you resurrect a') && s.endsWith('thrall.')) thrall(before);
      if (s.endsWith('you have placed a mark of darkness upon yourself.')) start[i].set(T.markOfDarkness, (lv[i]?.real[MAGIC] ?? 0) * 3 * (eq.includes(PURGING_STAFF) ? 5 : 1));
      else if (s.endsWith('your mark of darkness has faded away.')) stop[i].add(T.markOfDarkness);
      if (s === 'you feel charged with magic power.') start[i].set(T.charge, null);
      else if (s === 'your magical charge fades away.') stop[i].add(T.charge);
    }
    // A cast seen by its graphic when its message is missing.
    if (THRALL_CAST_SPOTS.some((g) => spots[i].has(g)) && !start[i].has(T.thrall)) thrall();
    if (spots[i].has(DEATH_CHARGE_SPOT)) {
      start[i].set(T.deathCharge, null);
      if (i + DEATH_CHARGE_COOLDOWN < n) stop[i + DEATH_CHARGE_COOLDOWN].add(T.deathCharge);
    }
    if (veng[i]) {
      rebound = true;
      vengUntil = i + VENGEANCE_COOLDOWN;
      start[i].set(T.vengeance, null);
    } else if (i === vengUntil && !rebound) stop[i].add(T.vengeance);
    if (taste[i]) {
      rebound = false;
      if (i >= vengUntil) stop[i].add(T.vengeance);
    }
  }
  return { start, stop };
}

/**
 * The boxes on each tick, as SpellReminderPlugin and its trackers keep them: events first, then the
 * plugin's game tick (adding the box of a tracker that stopped last tick, unless it is tied to a
 * spellbook the player isn't on: the plugin then returns and skips the trackers after it that tick;
 * dropping it when its spell is going), then each tracker's own (stopping at its final tick, resetting
 * the tick after).
 */
export function spellReminderTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => SpellReminderSettings | null): SpellReminderTick[] {
  const n = frames.length;
  const times = tickTimes(frames);
  const book = spellbooks(frames);
  const died = deaths(frames);
  const ev = trackerEvents(frames);
  const fresh = (): TrackerState => ({ active: false, expired: false, finalTick: NEVER });
  let st = TRACKERS.map(fresh);
  let boxes: ReminderBox[] = [];
  const out: SpellReminderTick[] = [];
  let last: SpellReminderTick = { boxes };
  const add = (k: number, i: number) => {
    const at = boxes.findIndex((b) => b.tracker === k);
    // OverlayManager keeps an overlay already added where it was; its timer starts again.
    boxes = at >= 0 ? boxes.map((b, j) => (j === at ? { ...b, since: times[i] } : b)) : [...boxes, { tracker: k, since: times[i], added: i }];
  };
  const remove = (k: number) => {
    if (boxes.some((b) => b.tracker === k)) boxes = boxes.filter((b) => b.tracker !== k);
  };
  for (let i = 0; i < n; i++) {
    const s = settingsAt(i);
    if (!s) {
      st = TRACKERS.map(fresh);
      boxes = [];
      out.push(last.boxes.length ? (last = { boxes }) : last);
      continue;
    }
    const before = boxes;
    const tracked = (k: number) => s.trackers[k]?.enabled ?? false;
    const overlayStyle = (k: number) => s.trackers[k].style !== 'INFOBOX';
    // Varbit and chat events (the trackers' handlers).
    for (let k = 0; k < TRACKERS.length; k++) {
      const t = st[k];
      if (ev.start[i].has(k)) {
        const d = ev.start[i].get(k)!;
        // Thrall and mark of darkness start again on every cast; the others only when not running.
        if (d != null || !t.active) Object.assign(t, { active: true, expired: false, finalTick: d == null ? NEVER : i + d });
      }
      if (ev.stop[i].has(k) && t.active) Object.assign(t, { active: false, expired: true });
      if (died[i] && TRACKERS[k].removedOnDeath && t.active) Object.assign(t, { active: false, expired: true });
    }
    // The plugin's own chat patterns.
    for (const [type, , text] of chatOn(frames, i)) {
      if (!text) continue;
      for (let k = 0; k < TRACKERS.length; k++) {
        const c = s.trackers[k];
        if (!c.enabled || (c.gameOnly && type !== GAMEMESSAGE)) continue;
        if (wholeMatch(c.notifyRegex)(text) && overlayStyle(k)) add(k, i);
        if (wholeMatch(c.removeRegex)(text)) remove(k);
      }
    }
    // The plugin's game tick.
    for (let k = 0; k < TRACKERS.length; k++) {
      if (!tracked(k)) continue;
      const t = st[k];
      if (t.expired) {
        if (s.trackers[k].onlySpellbook && book[i] !== TRACKERS[k].spellbook) break;
        if (overlayStyle(k)) add(k, i);
      }
      if (t.active) remove(k);
    }
    // Each tracker's game tick, after the plugin's.
    for (const t of st) {
      if (t.active && i === t.finalTick) Object.assign(t, { active: false, expired: true });
      else if (t.expired || i > t.finalTick) Object.assign(t, fresh());
    }
    if (boxes !== before) last = { boxes };
    out.push(last);
  }
  return out;
}

/** The box's text and preferred width (SpellReminderOverlay.render): the text's width less 20, or plus 10 for the short text. */
export function reminderText(k: number, c: TrackerSettings): { text: string; pad: number } | null {
  const t = TRACKERS[k];
  switch (c.style) {
    case 'LONG_TEXT':
      return { text: t.longText, pad: -20 };
    case 'SHORT_TEXT':
      return { text: t.shortText, pad: 10 };
    case 'CUSTOM_TEXT':
      return { text: c.customText, pad: -20 };
    default:
      return null;
  }
}

/** The colour at game cycle `cycle`: the flash colour in the second half of every 40 cycles when flashing. */
export const flashColour = (c: Pick<TrackerSettings, 'flash' | 'colour' | 'flashColour'>, cycle: number) => (c.flash && ((cycle % 40) + 40) % 40 >= 20 ? c.flashColour : c.colour);

export const spellReminder: HubxPlugin<SpellReminderSettings, SpellReminderTick> = {
  id: 'spellReminder',
  label: 'Spell Reminder',
  hubName: 'thrall-helper',
  enableKey: 'thrallhelperplugin',
  settings: spellReminderSettings,
  timeline: spellReminderTimeline,
  panels(x, s, t) {
    const out: HubxPanel[] = [];
    const cycle = gameCycle(x.frames, x.ms);
    for (const b of t?.boxes ?? []) {
      const c = s.trackers[b.tracker];
      // The box draws nothing once its timeout has passed (it stays added, taking no room).
      if (!c || x.ms - b.since > c.timeout * 1000) continue;
      const r = reminderText(b.tracker, c);
      if (!r) continue;
      const width = textWidth(x, x.look.interfaceFont, r.text) + r.pad;
      out.push(reminderPanel(x, TRACKERS[b.tracker].overlay, 'ABOVE_CHATBOX_RIGHT', addedPriority(b.added), r.text, width, flashColour(c, cycle)));
    }
    return out;
  },
};
