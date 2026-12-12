/**
 * Vengeance Helper: a red "Cast Vengeance!" box above the chatbox whenever Vengeance can be cast and
 * isn't on the player: on either of its varbits changing (VENGEANCE_ACTIVE 2450, the vengeance to give
 * back; VENGEANCE_COOLDOWN 2451, the 30 s after a cast) to neither set. Any other change to them takes
 * the box away, as do the timeout (180 s, wall clock, checked each tick) and, with "Only on Lunar
 * spellbook" (on by default), any tick off the Lunar spellbook. The box is a plain panel at its
 * default width (129); flashing swaps the red for the overlay's preferred colour every 20 game cycles.
 *
 * The tape has no varbits: a cast is the recording player's Vengeance animation (both varbits set),
 * the cooldown ends 50 ticks later, and "Taste vengeance!" over the player is the vengeance spent. A
 * teammate's Vengeance Other on the player sets only the first and isn't seen (its graphic isn't on
 * the tape): the box then stays until the vengeance is spent, as if it had just been put on.
 */
import { bool, int, reader, rgba } from './util';
import { parseColour, type Argb } from '../parse';
import type { HubxPlugin, TapeFrame } from './types';
import { addedPriority, animStarts, gameCycle, overheadSaid, reminderPanel, spellbooks, tickTimes } from './reminderTape';

export interface VengeanceHelperSettings {
  flash: boolean;
  timeout: number;
  onlyLunar: boolean;
  /** The overlay's preferred colour (`runelite.VengeanceHelperOverlay_preferredColor`), the flash's other half; null: none. */
  preferredColour: Argb | null;
}

export function vengeanceHelperSettings(m: ReadonlyMap<string, string>): VengeanceHelperSettings {
  const g = reader(m, 'vengeancehelper');
  return {
    flash: bool(g('shouldFlash'), false),
    timeout: int(g('vengeanceTimeoutSeconds'), 180, 0, 1e6),
    onlyLunar: bool(g('onlyLunar'), true),
    preferredColour: parseColour(m.get('runelite.VengeanceHelperOverlay_preferredColor')),
  };
}

/** The box while it is added: since (replay ms, its timeout counts from there) and the tick it was added on. */
export interface VengeanceHelperTick {
  since: number | null;
  added: number;
}

const FOCUS = rgba(255, 0, 0, 150);
const LUNAR = 2;
const VENGEANCE_ANIM = 8316;
const COOLDOWN_TICKS = 50;

/**
 * Each tick's box: the varbit changes first (cast, cooldown over, vengeance spent), then the plugin's
 * game tick (off Lunar, timed out).
 */
export function vengeanceHelperTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => VengeanceHelperSettings | null): VengeanceHelperTick[] {
  const times = tickTimes(frames);
  const book = spellbooks(frames);
  const cast = animStarts(frames, VENGEANCE_ANIM);
  const spent = overheadSaid(frames, 'Taste vengeance!');
  const none: VengeanceHelperTick = { since: null, added: -1 };
  let cur = none;
  let active = false;
  let cooldownUntil = -1;
  const out: VengeanceHelperTick[] = [];
  for (let i = 0; i < frames.length; i++) {
    const s = settingsAt(i);
    // A change to either varbit: the box when neither is set (off Lunar it isn't put up), else none.
    const changed = () => {
      if (!s) return;
      if (!active && i >= cooldownUntil) {
        if (s.onlyLunar && book[i] !== LUNAR) return;
        cur = cur.since == null ? { since: times[i], added: i } : { since: times[i], added: cur.added };
      } else cur = none;
    };
    if (cast[i]) {
      active = true;
      cooldownUntil = i + COOLDOWN_TICKS;
      changed();
    } else if (i === cooldownUntil) changed();
    if (spent[i]) {
      active = false;
      changed();
    }
    if (!s) cur = none;
    else {
      if (s.onlyLunar && book[i] !== LUNAR) cur = none;
      if (cur.since != null && times[i] - cur.since >= s.timeout * 1000) cur = none;
    }
    out.push(cur);
  }
  return out;
}

export const vengeanceHelper: HubxPlugin<VengeanceHelperSettings, VengeanceHelperTick> = {
  id: 'vengeanceHelper',
  label: 'Vengeance Helper',
  hubName: 'vengeance-helper',
  enableKey: 'vengeancehelperplugin',
  settings: vengeanceHelperSettings,
  timeline: vengeanceHelperTimeline,
  panels(x, s, t) {
    if (t?.since == null) return [];
    const flashing = s.flash && gameCycle(x.frames, x.ms) % 40 >= 20;
    // PanelComponent's default width: the plugin never sets one.
    return [reminderPanel(x, 'VengeanceHelperOverlay', 'ABOVE_CHATBOX_RIGHT', addedPriority(t.added), 'Cast Vengeance!', 129, flashing ? s.preferredColour : FOCUS)];
  },
};
