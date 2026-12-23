/** Where a team lives now that it has no page outside its event. `tile` opens that tile on the board. */
export function teamPath(eventId: number, teamId: number, opts: { board?: boolean; tile?: number | null } = {}): string {
  if (!opts.board && opts.tile == null) return `/events/${eventId}/teams/${teamId}`;
  return `/events/${eventId}?team=${teamId}${opts.tile != null ? `&tile=${opts.tile}` : ''}`;
}
