// Whether a board-job link may still be used, and the words for when it may not. Pure, so the page that
// opens it, the route that spends it and the tests read one answer.

/** How long a link stays good. */
export const STAFF_INVITE_DAYS = 7;

export function inviteState(
  invite: { usedAt: string | null; revokedAt: string | null; expiresAt: string } | null | undefined,
  now: number,
): { ok: true } | { ok: false; message: string } {
  if (!invite) return { ok: false, message: 'This link is not valid. Ask whoever sent it for a new one.' };
  if (invite.usedAt) return { ok: false, message: 'This link has been used. Each one is for one person, so ask for a new one.' };
  if (invite.revokedAt) return { ok: false, message: 'This link was turned off. Ask whoever sent it for a new one.' };
  if (Date.parse(invite.expiresAt) <= now) return { ok: false, message: `This link has run out: they last ${STAFF_INVITE_DAYS} days. Ask for a new one.` };
  return { ok: true };
}
