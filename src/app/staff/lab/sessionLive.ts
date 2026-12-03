/** Whether a lab session is still running (or yet to start) — the same rule lib/lab applies on the server. */
export function sessionLive(s: { endDate: string | null; forceEndedAt: string | null }): boolean {
  return !s.forceEndedAt && (!s.endDate || Date.parse(s.endDate) > Date.now());
}

/** A not-ended session whose start is still ahead. */
export function sessionUpcoming(s: { startDate: string | null; endDate: string | null; forceEndedAt: string | null }): boolean {
  const start = Date.parse(s.startDate ?? '');
  return sessionLive(s) && Number.isFinite(start) && start > Date.now();
}
