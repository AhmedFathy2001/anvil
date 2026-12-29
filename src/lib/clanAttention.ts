// What on one clan needs a member of Anvil staff, worst first, each with the thing to do about it
// (/staff/clans/[id], Overview). Pure: the page gathers the facts.

import type { ClanHealth } from '@/lib/clanHealth';

export type ClanTab = 'overview' | 'people' | 'plan' | 'events' | 'settings' | 'history';

export type AttentionAction = { kind: 'message'; why: string } | { kind: 'owner' } | { kind: 'tab'; tab: ClanTab; label: string };

export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  action: AttentionAction;
}

/** An owner nobody has seen for this long may not be coming back. */
export const OWNER_AWAY_DAYS = 30;

export interface AttentionFacts {
  status: string;
  creator: boolean;
  verified: boolean;
  inGameName: string | null;
  ageDays: number;
  /** Null: the clan has no owner. `awayDays` null: never seen, or nothing to tell from. */
  owner: { name: string; awayDays: number | null } | null;
  /** Other staff seen within OWNER_AWAY_DAYS. */
  activeAdmins: number;
  pendingTransfer: boolean;
  /** Days since the last roster push, when it has gone quiet (lib/clanBilling liveness). */
  quietSyncDays: number | null;
  members: number;
  memberCap: number | null;
  billing: { state: string; label: string };
  trial: { name: string; daysLeft: number } | null;
  openErrors: number;
  health: ClanHealth;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export function clanAttention(f: AttentionFacts): AttentionItem[] {
  const out: AttentionItem[] = [];
  const add = (key: string, title: string, detail: string, action: AttentionAction) => out.push({ key, title, detail, action });
  // With no owner there is nobody to message.
  const message = (why: string): AttentionAction => (f.owner ? { kind: 'message', why } : { kind: 'owner' });

  if (f.status !== 'active') add('status', `This clan is ${f.status}`, 'It is off public lists and out of the plugin until someone makes it active.', { kind: 'tab', tab: 'settings', label: 'Open settings' });
  if (!f.owner) add('no-owner', 'Nobody owns this clan', 'Its own handover needs an owner to start it, so it cannot fix this itself.', { kind: 'owner' });
  if (f.pendingTransfer) add('transfer', 'An ownership handover is waiting', 'It goes through by itself after 3 days unless it is stopped.', { kind: 'tab', tab: 'settings', label: 'Look at it' });
  if (f.billing.state === 'lapsed') add('lapsed', 'Its payment did not go through', f.billing.label, { kind: 'tab', tab: 'plan', label: 'Open plan' });
  if (f.owner?.awayDays != null && f.owner.awayDays >= OWNER_AWAY_DAYS) {
    add(
      'owner-away',
      `The owner has been away ${days(f.owner.awayDays)}`,
      f.activeAdmins > 0 ? `${f.owner.name} has not been seen. ${f.activeAdmins} other staff still active.` : `${f.owner.name} has not been seen, and neither has any other staff.`,
      { kind: 'owner' },
    );
  }
  if (f.quietSyncDays != null) add('sync', `No roster sync for ${days(f.quietSyncDays)}`, 'Nobody with a high enough rank has run the plugin, so its roster is out of date.', message(`Your roster has not synced for ${days(f.quietSyncDays)}`));
  if (!f.creator && !f.verified && f.ageDays >= 3) {
    add('unverified', 'Its in-game name is not verified', f.inGameName ? `It says it is “${f.inGameName}”. Until that is proved it cannot sync a roster.` : 'It has not given an in-game clan name, so it cannot sync a roster.', { kind: 'tab', tab: 'settings', label: 'Open settings' });
  }
  if (f.trial && f.trial.daysLeft <= 7) add('trial', `Its ${f.trial.name} trial ends ${f.trial.daysLeft <= 0 ? 'today' : `in ${days(f.trial.daysLeft)}`}`, 'After that it is back on the plan it pays for.', { kind: 'tab', tab: 'plan', label: 'Open plan' });
  if (f.memberCap != null && f.members > f.memberCap) add('over', `${f.members} members on a plan for ${f.memberCap}`, 'Move it up a plan, or give it a higher member cap.', { kind: 'tab', tab: 'plan', label: 'Open plan' });
  if (f.openErrors > 0) add('errors', `${f.openErrors} open ${f.openErrors === 1 ? 'error' : 'errors'}`, 'Something failed for this clan and nobody has marked it resolved.', { kind: 'tab', tab: 'events', label: 'Look at them' });
  // The clans list's own verdict. Its payment case is already above; a quiet roster says the same as "sync".
  if ((f.health.key === 'broken' && f.billing.state !== 'lapsed') || f.health.key === 'stuck' || (f.health.key === 'quiet' && f.quietSyncDays == null)) {
    add('health', f.health.label === 'Broken' ? 'Something is not set up right' : f.health.label === 'Stuck' ? 'It has not got going' : 'It is going quiet', `${f.health.reason}.`, message(f.health.reason));
  }
  return out;
}
