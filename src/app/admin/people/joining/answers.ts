/** Send one answer: the route, its body, and what to say once it went through. */
export type Send = (url: string, body: unknown, done: string | ((d: Record<string, unknown>) => string)) => Promise<boolean>;

export function guestResult(d: Record<string, unknown>, decision: 'approve' | 'reject'): string {
  const done = Array.isArray(d.done) ? d.done.length : 0;
  const failed = Array.isArray(d.failed) ? d.failed.length : 0;
  const what = decision === 'approve' ? `${done} ${done === 1 ? 'guest' : 'guests'} let in.` : `${done} declined.`;
  return failed ? `${what} ${failed} could not be answered: someone may have got there first.` : what;
}
