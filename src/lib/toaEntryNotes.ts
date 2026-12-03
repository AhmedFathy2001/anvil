/**
 * The heads-up a player gets in chat about 5 seconds into Tombs of Amascut (the plugin's `toa` fact):
 * each tracked tile with an invocation rule, judged on the read the site will judge the run on
 * (lib/toaPartyReads), so a set that is the same level but the wrong invocations is said before the
 * raid is played, not after. It credits nothing and refuses nothing; the run is judged as usual.
 *
 * Pure: no database.
 */
import type { InvocationRead } from '@/lib/toaInvocations';
import { hasInvocationRule } from '@/lib/toaInvocations';
import { judgeToaRun, TOA_READS_DISAGREE_FLAG, type PartyVerdict } from '@/lib/toaPartyReads';
import type { TileConditions } from '@/lib/tileConditions';
import { boardLabel } from '@/lib/pluginBoardTiles';
import type { FactBoard } from '@/lib/pluginFacts/match';

interface Row {
  tileId?: number;
  label: string;
  completed?: boolean;
  conditions?: TileConditions | null;
  board?: FactBoard | null;
}

/** At most this many lines: a board rarely has more than a couple of invocation tiles. */
const MAX_NOTES = 4;

export function toaEntryNotes(tracked: Record<string, unknown>, own: InvocationRead, party: PartyVerdict | null): string[] {
  const done = new Set(((tracked.completedTiles as { tileId?: number }[] | null) ?? []).map((t) => t.tileId));
  const seen = new Set<number>();
  const out: string[] = [];
  for (const [k, v] of Object.entries(tracked)) {
    if (!k.startsWith('tracked') || !Array.isArray(v)) continue;
    for (const row of v as Row[]) {
      const c = row?.conditions;
      if (!c || !hasInvocationRule(c.toaInvos) || row.tileId == null || seen.has(row.tileId)) continue;
      seen.add(row.tileId);
      const label = boardLabel(row.label, row.board);
      if (row.completed || done.has(row.tileId)) continue;
      const toa = c.raids?.find((p) => p.raid === 'toa')?.toa;
      if (toa && (toa.op ?? 'gte') === 'gte' && own.l0 != null && own.l0 < toa.min) {
        out.push(`Heads up: ${label} won't count this raid: it started at level ${own.l0}, the tile needs ${toa.min}+.`);
        continue;
      }
      const v2 = judgeToaRun(c.toaInvos, own, party, own.l0 ?? null);
      if (!v2.ok) out.push(`Heads up: ${label} won't count this raid: ${v2.why}.`);
      else if (v2.flag === TOA_READS_DISAGREE_FLAG) out.push(`Heads up: ${label}: your party's invocation reads disagree. It can count, and staff will check it.`);
      else if (v2.flag) out.push(`Heads up: ${label}: invocations not confirmed. It can count, and staff will check it against your screenshots.`);
      else out.push(`${label}: invocations confirmed.`);
    }
  }
  return out.slice(0, MAX_NOTES);
}
