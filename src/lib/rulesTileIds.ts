// Tile ids kept inside an event's rules (a territory war's regions and pools), carried to another board.
//
// A copy or a template of a war gets new tiles, so ids stored in its rules would point at the old
// board's: every region would read as having no tile. Pure: the callers know how old maps to new.

/** Stored rules with each territory tile id passed through `to`; an id with no match is dropped. */
export function mapRuleTileIds(raw: string | null | undefined, to: (id: number) => number | undefined): string | null {
  if (!raw) return null;
  let rules: Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return raw;
    rules = v as Record<string, unknown>;
  } catch {
    return raw;
  }
  const war = rules.territory;
  if (!war || typeof war !== 'object' || Array.isArray(war)) return raw;
  const { regions, pools, ...rest } = war as { regions?: Record<string, number>; pools?: Record<string, number[]> };
  const keep = <T>(rows: [string, T | undefined][]) => Object.fromEntries(rows.filter((r): r is [string, T] => r[1] !== undefined));
  return JSON.stringify({
    ...rules,
    territory: {
      ...rest,
      ...(regions ? { regions: keep(Object.entries(regions).map(([k, id]) => [k, to(id)])) } : {}),
      ...(pools
        ? {
            pools: keep(
              Object.entries(pools).map(([k, ids]) => {
                const next = ids.map(to).filter((id): id is number => id !== undefined);
                return [k, next.length ? next : undefined];
              }),
            ),
          }
        : {}),
    },
  });
}
