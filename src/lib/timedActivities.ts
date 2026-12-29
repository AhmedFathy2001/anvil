// The activities the plugin can time, in one place: the tile editor's timed-activity hints and the
// head-to-head "best run" picker (lib/h2hRules) both read it. Pure, so client components share it.

import { BOSSES, COUNTER_TARGETS, RAID_MODE_VARIANTS } from '@/lib/constants';
import { TRIAL_RANK_ACTIVITIES } from '@/lib/barracudaTrials';
import { ANY_RAID_IDS, RAID_OPTIONS } from '@/lib/tileCreatorConfig';

// The free-text field accepts any name the plugin can time: anything that prints a "duration:" /
// "completion time:" / "Time:" / "Subdued in" chat line works when the tile's activity text appears
// in the adjacent kill/completion-count message (or the plugin's alias table covers it). Nearly every
// boss has an in-game kill timer these days, so the list is derived from the boss-KC picker's BOSSES
// constant instead of hand-curated. A few labels need fixing up first: display shorthands ("Thermy")
// don't appear in the game's count line, "The …" names drop the article there, boss-name duplicates of
// a named activity (TzKal-Zuk vs Inferno) would just be noise, and a couple of activities end without
// any duration line the plugin can parse.
const TIMED_LABEL_FIXES: Record<string, string | null> = {
  'TzKal-Zuk': null,       // covered by 'Inferno'
  'TzTok-Jad': null,       // covered by 'Fight Caves'
  'Sol Heredit': null,     // covered by 'Fortis Colosseum'
  'Thermy': 'Thermonuclear Smoke Devil',
  // Raids (base + every mode) are appended from RAID_MODE_VARIANTS below — the single source of truth
  // for the exact game strings (CoX CM has NO colon; ToB/ToA modes DO). Drop them here so they aren't
  // listed twice, once here and once from that constant.
  'Chambers of Xeric': null,
  'Chambers of Xeric Challenge Mode': null,
  'Theatre of Blood': null,
  'Theatre of Blood: Hard Mode': null,
  'Tombs of Amascut': null,
  'Tombs of Amascut: Expert Mode': null,
  'The Fractured Archive': null,
  'The Leviathan': 'Leviathan',       // "Your Leviathan kill count is: N" — no article
  'The Whisperer': 'Whisperer',
  'The Hueycoatl': 'Hueycoatl',
  'The Royal Titans': 'Royal Titans',
  'Lunar Chests': null,    // Moons of Peril has no timer — a chest count line, no duration to pair
  'Wintertodt': null,      // no duration line
  'Zalcano': null,         // no in-game kill timer
};

/** Named activities first: the usual phrasing on timed tiles. */
const NAMED_TIMED = ['Inferno', 'Fight Caves', 'Fortis Colosseum', 'TzHaar-Ket-Rak', 'Hallowed Sepulchre'];

/** The awakened DT2 bosses: their own count lines and kill timers, apart from the normal fights. */
const AWAKENED_TIMED = COUNTER_TARGETS.filter((c) => c.name.endsWith(' (awakened)')).map((c) => c.name);

/** Bosses with an in-game kill timer, by the name their count line carries. */
const TIMED_BOSSES: string[] = BOSSES
  .map((b) => (b.label in TIMED_LABEL_FIXES ? TIMED_LABEL_FIXES[b.label] : b.label))
  .filter((s): s is string => !!s);

/**
 * The name a boss is timed under, for a timed tile ("Phosani's Nightmare", "TzKal-Zuk" → "Inferno"),
 * or null when the game gives it no kill timer.
 */
export function timedActivityForBoss(label: string): string | null {
  if (label === 'TzKal-Zuk') return 'Inferno';
  if (label === 'TzTok-Jad') return 'Fight Caves';
  if (label === 'Sol Heredit') return 'Fortis Colosseum';
  const name = label in TIMED_LABEL_FIXES ? TIMED_LABEL_FIXES[label] : label;
  return name && (TIMED_BOSSES.includes(name) || AWAKENED_TIMED.includes(name)) ? name : null;
}

/** The tile editor's timed-activity hints. */
export const TIMED_ACTIVITY_SUGGESTIONS: string[] = [
  ...new Set([
    ...NAMED_TIMED.slice(0, 4),
    // Sailing's Barracuda Trials: each course awards one of three ranks by time, and the ranks are
    // SEPARATE challenges — so tiles target an exact course + rank ("Gwenith Glide — Marlin"), gated
    // on the rank the game reports (not a time cap). The nine combos come from lib/barracudaTrials.
    ...TRIAL_RANK_ACTIVITIES,
    // Hallowed Sepulchre ("Overall time:" on the exit).
    'Hallowed Sepulchre',
    // Raids — base + every mode, from RAID_MODE_VARIANTS (the same strings the deathless/kill pickers
    // use), so the exact game spelling for each raid mode lives in exactly one place.
    ...RAID_MODE_VARIANTS.flatMap((r) => [r.base, ...r.modes]),
    ...TIMED_BOSSES,
    ...AWAKENED_TIMED,
  ]),
];

/** One thing a best-run head-to-head can be on. */
export interface RunActivity {
  /** Timed: the activity name the plugin's clear parser matches. Raid: the lower-cased clear-line key. */
  key: string;
  /** "Tombs of Amascut (Expert)", for the picker. */
  label: string;
  /** "ToA Expert", for sentences. */
  short: string;
  raid: boolean;
}

/**
 * What a best run can be on: the timed activities (not Barracuda ranks: those are a rank, not a time),
 * then every raid mode as its clear key, which the site judges from the plugin's `raid` fact.
 */
export const RUN_ACTIVITIES: RunActivity[] = [
  ...[...new Set([...NAMED_TIMED, ...TIMED_BOSSES, ...AWAKENED_TIMED])].map((name) => ({ key: name, label: name, short: name, raid: false })),
  // Raids only: a run's (lib/runKinds) time is per delve / wave, judged on its own tile.
  ...RAID_OPTIONS.filter((r) => ANY_RAID_IDS.includes(r.id)).flatMap((r) =>
    r.modes.map((m) => ({
      key: m.name.toLowerCase(),
      label: r.modes.length > 1 ? `${r.label} (${m.label})` : r.label,
      short: m.short,
      raid: true,
    })),
  ),
];

const BY_KEY = new Map(RUN_ACTIVITIES.map((a) => [a.key.toLowerCase(), a]));

/** A run activity by its key (any case), or null. */
export function runActivity(key: string | null | undefined): RunActivity | null {
  return key ? BY_KEY.get(key.trim().toLowerCase()) ?? null : null;
}

/**
 * Every clear key of the raid a key belongs to. The plugin reports the longest key the clear line
 * names, so a rule listing only "theatre of blood" would hear a Hard Mode clear as a Normal one; with
 * every mode listed it arrives under its own name and only the asked-for one counts.
 */
export function raidFamilyKeys(key: string): string[] {
  const k = key.toLowerCase();
  const raid = RAID_OPTIONS.find((r) => r.modes.some((m) => m.name.toLowerCase() === k));
  return raid ? raid.modes.map((m) => m.name.toLowerCase()) : [k];
}
