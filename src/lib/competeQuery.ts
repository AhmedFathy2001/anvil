/**
 * A competitive tile from a sentence ("fastest toa 500 4 man no deaths under 50m each"): the measure,
 * a score preset, gear and fight limits. The raid part ("toa 500 4 man no deaths") is the raid finder's
 * own (lib/raidQuery parseRaidQuery); this reads the rest. Pure.
 */
import type { CompeteMeasure } from '@/lib/competeRules';
import { PRESETS, type ScoreRule } from '@/lib/competeScore';
import type { GearRules } from '@/lib/gearRules';
import { parseGpInput } from '@/lib/adminEventsFormat';

export interface CompeteQuery {
  compete: CompeteMeasure | null;
  scoring: ScoreRule | null;
  gear: GearRules;
  /** What was understood, as chips ("Fastest", "No food", "Gear ≤ 50m each"). */
  chips: string[];
}

const SIZE_WORDS: Record<string, number> = { solo: 1, duo: 2, trio: 3 };

/** The sentence as the parser reads it: lower case, "<" and "≤" said as "under", padded with spaces. */
function normalise(text: string): string {
  return ` ${text.toLowerCase().replace(/[<≤]/g, ' under ').replace(/[^a-z0-9.' ]+/g, ' ').replace(/\s+/g, ' ')} `;
}

export function parseCompeteQuery(text: string): CompeteQuery {
  const t = normalise(text);
  const chips: string[] = [];
  const gear: GearRules = {};
  let compete: CompeteMeasure | null = null;
  let scoring: ScoreRule | null = null;

  if (/ (on a )?budget | speed on a budget /.test(t)) {
    compete = 'score';
    scoring = { ...PRESETS.budget.rule };
    chips.push('Speed on a budget');
  } else if (/ iron( style)? /.test(t)) {
    compete = 'score';
    scoring = { ...PRESETS.iron.rule };
    chips.push('Iron-style');
  } else if (/ (fastest|quickest|speed ?run|speedrun) /.test(t)) {
    compete = 'fastest';
    chips.push('Fastest');
  } else if (/ (fewest|least) food /.test(t)) {
    compete = 'food';
    chips.push('Least food');
  } else if (/ (fewest|least) (supplies|supply) /.test(t)) {
    compete = 'supplies';
    chips.push('Fewest supplies');
  } else if (/ (longest|survive|survived|survival) /.test(t)) {
    compete = 'longest';
    chips.push('Longest survived');
  } else if (/ cheapest (team|group) (gear )?/.test(t)) {
    compete = 'teamgear';
    chips.push('Cheapest team gear');
  } else if (/ cheapest /.test(t)) {
    compete = 'cheapest';
    chips.push('Cheapest gear');
  } else if (/ most /.test(t)) {
    compete = 'most';
    chips.push('Most');
  }

  if (/ no (healing|heals|brews?) /.test(t)) {
    gear.noHealing = true;
    chips.push('No healing');
  } else if (/ no (food|eating) /.test(t)) {
    gear.noFood = true;
    chips.push('No food');
  }
  if (/ no (pots|potions|prayer pots) /.test(t)) {
    gear.noPotions = true;
    chips.push('No potions');
  }
  if (/ no (raid )?supplies /.test(t)) {
    gear.noRaidSupplies = true;
    chips.push('No raid supplies');
  }
  const bites = / (?:max |at most |under )?(\d{1,3}) (?:bites|food) /.exec(t);
  if (bites && !/ (fewest|least) food /.test(t)) {
    gear.maxFood = Number(bites[1]) || undefined;
    if (gear.maxFood) chips.push(`At most ${gear.maxFood} bites`);
  }
  const doses = / (?:max |at most |under )?(\d{1,3}) (?:doses|sips|pots|potions) /.exec(t);
  if (doses) {
    gear.maxPotionDoses = Number(doses[1]) || undefined;
    if (gear.maxPotionDoses) chips.push(`At most ${gear.maxPotionDoses} doses`);
  }
  // "no shadow spells", "no ice or blood", "no ancients", "no magic".
  const fams: string[] = [];
  if (/ no (spells|magic|casting) /.test(t)) fams.push('any');
  else {
    const m = / no ((?:(?:shadow|ice|blood|smoke|ancients?|ancient magicks|standard|arceuus)(?: or | and |,? ))+)(?:spells? )?/.exec(t.replace(/ ,/g, ','));
    for (const [w, k] of [['shadow', 'shadow'], ['ice', 'ice'], ['blood', 'blood'], ['smoke', 'smoke'], ['ancient', 'ancient'], ['standard', 'standard'], ['arceuus', 'arceuus']]) if (m && m[1].includes(w)) fams.push(k);
  }
  if (fams.length) {
    gear.noSpells = fams;
    chips.push(fams[0] === 'any' ? 'No spells' : `No ${fams.map((f) => f[0].toUpperCase() + f.slice(1)).join(', ')} spells`);
  }
  if (/ no (spec|specs|special attacks?) /.test(t)) {
    gear.noSpec = true;
    chips.push('No special attacks');
  }
  if (/ untradeables?( only| gear)? /.test(t)) {
    gear.untradeable = true;
    chips.push('Untradeable gear only');
  }
  // "under 50m each" / "50m each" / "under 150m team" / "150m budget team".
  for (const m of t.matchAll(/(?<= )(?:under |below |max |at most )?(\d+(?:\.\d+)?[kmb])(?: (each|per (?:person|player)|team|total))?(?= )/g)) {
    const gp = parseGpInput(m[1]);
    if (!gp) continue;
    if (m[2] === 'team' || m[2] === 'total') {
      gear.maxTeamGp = gp;
      chips.push(`Team gear ≤ ${m[1]}`);
    } else {
      gear.maxGp = gp;
      chips.push(`Gear ≤ ${m[1]}${m[2] ? ' each' : ''}`);
    }
  }
  // A boss team size ("3 man nex", "duo royal titans"); a raid's party is the raid finder's.
  const man = / (\d{1,2}) ?(?:man|men|players?|people) /.exec(t);
  const word = Object.keys(SIZE_WORDS).find((w) => t.includes(` ${w} `));
  const n = man ? Number(man[1]) : word ? SIZE_WORDS[word] : null;
  if (n && n >= 1 && n <= 100) {
    gear.team = { op: 'eq', n };
    chips.push(n === 1 ? 'Solo' : `Exactly ${n}`);
  }
  const scaled = / (\d{1,2}) extra scale /.exec(t) ?? / scaled? (\d{1,2}) (?:above|over|extra) /.exec(t);
  if (scaled) {
    gear.minExtraScale = Number(scaled[1]);
    chips.push(`${scaled[1]}+ extra scale`);
  }
  return { compete, scoring, gear, chips };
}

// What parseCompeteQuery reads, as phrases to take out of the sentence (same patterns, same order).
const MEASURE_WORDS = [
  / speed on a budget /, / (?:on a )?budget /, / iron(?: style)? /,
  / (?:fastest|quickest|speed ?run|speedrun)(?: time| kill| clear)? /, / (?:fewest|least) food /, / (?:fewest|least) (?:supplies|supply) /,
  / (?:longest|survive|survived|survival) /, / cheapest(?: (?:team|group))?(?: gear)? /, / most /,
];
const LIMIT_WORDS = [
  / no (?:healing|heals|brews?) /, / no (?:food|eating) /, / no (?:pots|potions|prayer pots) /, / no (?:raid )?supplies /,
  / (?:max |at most |under )?\d{1,3} (?:bites|food) /, / (?:max |at most |under )?\d{1,3} (?:doses|sips|pots|potions) /,
  / no (?:spells|magic|casting) /, / no (?:(?:shadow|ice|blood|smoke|ancients?|ancient magicks|standard|arceuus)(?: or | and |,? ))+(?:spells? )?/,
  / no (?:spec|specs|special attacks?) /, / untradeables?(?: only| gear)? /,
  / \d{1,2} extra scale /, / scaled? \d{1,2} (?:above|over|extra) /,
];
// A gp cap and the words around it: "with under 2m gear", "gear under 2m", "2m or less gear", "max 50m each".
const GP_WORDS = / (?:with )?(?:gear )?(?:(?:worth )?(?:under|below|max|at most|less than) )?\d+(?:\.\d+)?[kmb](?: or (?:less|under|below))?(?: (?:of )?gear)?(?: (?:each|per (?:person|player)|team|total))?(?: (?:of )?gear)? /;
const PARTY_WORDS = [/ \d{1,2} ?(?:man|men|players?|people) /, / (?:solo|duo|trio) /];

/**
 * The sentence with everything parseCompeteQuery read taken out: what is left names the content
 * ("fastest phosani no food" leaves "phosani"). `keepParty` leaves the team size in, for a raid's own
 * reading of its party (lib/raidQuery). Lower case. Pure.
 */
export function competeRest(text: string, keepParty = false): string {
  let t = normalise(text);
  // The padding spaces are looked at, not taken, so neighbouring phrases each still match.
  const cut = (re: RegExp) => {
    t = t.replace(new RegExp(re.source.replace(/^ /, '(?<= )').replace(/ $/, '(?= )'), 'g'), ' ');
  };
  const q = parseCompeteQuery(text);
  if (q.compete) for (const re of MEASURE_WORDS) cut(re);
  for (const re of LIMIT_WORDS) cut(re);
  if (q.gear.maxGp || q.gear.maxTeamGp) cut(GP_WORDS);
  if (!keepParty && q.gear.team) for (const re of PARTY_WORDS) cut(re);
  // Leftover joining words: "with", "and", "in", "using", a lone "gear".
  return t.replace(/ (?:with|and|in|using|while|wearing|gear|limit|limits|rules?)(?= )/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * True when the sentence asks for a competitive tile or hard limits in words that can't mean anything
 * else. A gp amount or a team size alone ("5m fishing xp", "solo zulrah") is not enough: those only
 * count beside a measure, another limit, or the word "gear" / "each" / "team".
 */
export function asksCompete(text: string, q: CompeteQuery = parseCompeteQuery(text)): boolean {
  const t = normalise(text);
  // "iron" is a preset only as "iron style": "100 iron ore" is an item.
  if (q.compete === 'score' && q.chips[0] === 'Iron-style' && !/ iron style /.test(t)) return false;
  if (q.compete) return true;
  const g = q.gear;
  if (g.noFood || g.noPotions || g.noHealing || g.noRaidSupplies || g.noSpells?.length || g.noSpec || g.untradeable || g.maxFood || g.maxPotionDoses || g.minExtraScale) return true;
  if ((g.maxGp || g.maxTeamGp) && (/ (?:gear|each|team|per person|per player) /.test(t) || /[<≤]\s*\d/.test(text))) return true;
  return false;
}
