// Staff asking the owner to let them pay for the plan: the pure half (lib/planPayRequests does the reads
// and writes; tests/plan-pay-request-rules.test.ts).
//
// An admin, treasurer or moderator who can't pay used to see one small line ("The owner, or someone they
// choose, pays for the plan") and nothing to do about it. Now they can ask. The ask is kept in the clan's
// audit log, no table of its own: 'plan_pay_request' opens it, and the owner letting them pay
// ('plan_payer_granted') or dismissing it ('plan_pay_request_dismissed') closes it. One ask per person
// per week: the owner is told each time, so it can't be used to nag.

export const PAY_REQUEST_EVENT = 'plan_pay_request';
export const PAY_REQUEST_DISMISSED_EVENT = 'plan_pay_request_dismissed';
export const PAYER_GRANTED_EVENT = 'plan_payer_granted';
/** How long before the same person can ask again. */
export const REASK_MS = 7 * 24 * 60 * 60_000;

export interface PayRequestRow {
  eventType: string;
  /** The person the entry is about: the asker on a request, the subject on a grant or dismissal. */
  userId: number | null;
  atMs: number;
}

export interface PayRequestState {
  askedAtMs: number;
  open: boolean;
}

/** Each person's latest ask and whether it is still open, from the log in any order. */
export function payRequestStates(rows: PayRequestRow[]): Map<number, PayRequestState> {
  const out = new Map<number, PayRequestState>();
  for (const r of [...rows].sort((a, b) => a.atMs - b.atMs)) {
    if (r.userId == null || !Number.isFinite(r.atMs)) continue;
    if (r.eventType === PAY_REQUEST_EVENT) out.set(r.userId, { askedAtMs: r.atMs, open: true });
    else if (r.eventType === PAY_REQUEST_DISMISSED_EVENT || r.eventType === PAYER_GRANTED_EVENT) {
      const s = out.get(r.userId);
      if (s) out.set(r.userId, { ...s, open: false });
    }
  }
  return out;
}

/** May this person ask (again) now? Never asked, or their last ask is a week old. */
export function canAskToPay(state: PayRequestState | undefined, nowMs: number): boolean {
  return !state || nowMs - state.askedAtMs >= REASK_MS;
}

const ROLE_WORD: Record<string, string> = { admin: 'admin', treasurer: 'treasurer', moderator: 'mod' };

/** What the owner is told. */
export function payRequestOwnerText(a: { name: string; role: string; clanName: string }): { title: string; body: string } {
  return {
    title: `${a.name} (${ROLE_WORD[a.role] ?? a.role}) asked to pay for ${a.clanName}'s plan`,
    body: `They'd pay with a membership on their own Gumroad account. Let them pay, or dismiss it, under "Who can pay for the plan" on the plan page.`,
  };
}

/** What the asker is told once the owner lets them pay. */
export function payGrantedText(clanName: string): { title: string; body: string } {
  return {
    title: `You can now pay for ${clanName}'s plan`,
    body: `The owner let you pay. Subscribe from the plan page: the membership is yours, on your own Gumroad account.`,
  };
}
