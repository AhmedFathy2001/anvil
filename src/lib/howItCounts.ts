import type { EventRules } from '@/lib/eventRules';

/**
 * The "How it counts" line above a board: two or three short sentences that answer what people ask
 * most, with the full rules one click away (EventRulesCard). Pure. Game modes explain themselves on
 * their own board, so they get nothing here.
 */
export function howItCounts({
  points,
  rules,
  solo = false,
}: {
  points: boolean;
  rules: Pick<EventRules, 'revealPolicy' | 'revealIntervalMinutes' | 'revealWindowSize' | 'lockout' | 'regionUnlocks' | 'battleship' | 'territory' | 'elimination' | 'snakes'>;
  solo?: boolean;
}): string[] {
  if (rules.battleship || rules.territory || rules.elimination || rules.snakes) return [];
  const who = solo ? 'player' : 'team';
  const out = [points ? 'Each tile is worth its own points. Most points wins.' : 'Every tile counts the same. Most tiles wins.'];
  if (rules.revealPolicy === 'bounty') out.push(`One tile at a time, and the first ${who} to finish it takes it.`);
  else if (rules.revealPolicy === 'scheduled') out.push('Tiles open at set times.');
  else if (rules.revealPolicy === 'interval') out.push(`New tiles open every ${everyWords(rules.revealIntervalMinutes)}.`);
  else if (rules.revealPolicy === 'rotating') out.push(rules.revealWindowSize === 1 ? 'One tile is open at a time.' : `${rules.revealWindowSize} tiles are open at a time.`);
  else if (rules.regionUnlocks) out.push('Tiles open region by region.');
  if (rules.lockout && rules.revealPolicy !== 'bounty') out.push(`The first ${who} to finish a tile takes it.`);
  out.push('The plugin sends your proof. Without it, open a tile and add a screenshot.');
  return out;
}

/** "30 minutes", "hour", "2 hours", "day": what follows "every". */
export function everyWords(minutes: number): string {
  const say = (n: number, unit: string) => (n === 1 ? unit : `${n} ${unit}s`);
  if (minutes > 0 && minutes % 1440 === 0) return say(minutes / 1440, 'day');
  if (minutes > 0 && minutes % 60 === 0) return say(minutes / 60, 'hour');
  return say(minutes, 'minute');
}
