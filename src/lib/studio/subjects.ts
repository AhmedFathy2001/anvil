/**
 * Who a segment's camera shots follow: you by default, or the one a clip is about. Pure.
 */
import type { ReplayEvent } from './events';

export interface SubjectChoice {
  value: string;
  label: string;
}

/** The name in a death or kill's words ("Teammate Zezima died", "Great Olm went down"). */
function nameOf(e: ReplayEvent): string | null {
  const m = e.label.match(/^(?:Teammate |Clanmate )?(.+?) (?:died|went down)$/);
  return m && m[1] !== 'A player' && m[1] !== 'An NPC' ? m[1] : null;
}

/** You, then everyone who died or went down in the replay (by their name), each once. */
export function subjectChoices(events: readonly ReplayEvent[]): SubjectChoice[] {
  const out: SubjectChoice[] = [{ value: 'me', label: 'You' }];
  for (const e of events) {
    if ((e.kind !== 'death' && e.kind !== 'kill') || !e.actor || e.actor === 'me' || out.some((c) => c.value === e.actor)) continue;
    const name = nameOf(e);
    if (name) out.push({ value: e.actor, label: name });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Who a segment is about when no one was picked: another player who dies in it (a teammate going
 * down) when you don't; else you (a boss you fight is kept in frame by the shots themselves).
 */
export function defaultSubject(events: readonly ReplayEvent[], inMs: number, outMs: number): string {
  const inside = events.filter((e) => e.at >= inMs && e.at <= outMs);
  if (inside.some((e) => e.kind === 'death' && (!e.actor || e.actor === 'me'))) return 'me';
  const other = inside.find((e) => e.kind === 'death' && e.actor && e.actor !== 'me' && e.actor[0] === 'p');
  return other?.actor ?? 'me';
}
