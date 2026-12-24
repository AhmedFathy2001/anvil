/**
 * A mission added and never written: still called "Mission N", with nothing to do and nothing that
 * counts it. It is saved so the editor has something to open, but it is never announced.
 *
 * Pure, so the engine and the staff panel agree.
 */
export function isBlankMission(t: {
  label: string;
  mission?: number | boolean | null;
  description?: string | null;
  tileType?: string | null;
  trackedStat?: string | null;
}): boolean {
  return (
    !!t.mission &&
    /^Mission [0-9]+$/.test(t.label.trim()) &&
    (t.tileType ?? 'standard') === 'standard' &&
    t.trackedStat == null &&
    !t.description?.trim()
  );
}
