// The staff Today page's one list: every queue with something in it, disputed names, and the clans
// that need a decision, worst first (rules in lib/staffDecisions). The rail's Today count is this
// list's length, so the two cannot disagree.

import { billingStatus } from '@/lib/clanBilling';
import { clansWithHealth } from '@/lib/clanHealthDb';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { nameCollisions } from '@/lib/platformView';
import { pluginUsersNow } from '@/lib/pluginUsersRead';
import { applyDismissed, buildDecisions, disputeDecisions, isNote, queueDecisions, sortDecisions, type Decision } from '@/lib/staffDecisions';
import { readDismissed } from '@/lib/staffDismissed';
import { staffPending } from '@/lib/staffPending';

export interface StaffToday {
  /** Waiting on a person. */
  needs: Decision[];
  /** Worth knowing, nothing to do. */
  notes: Decision[];
  hidden: number;
  activeClans: number;
  activeThisWeek: number;
  paying: number;
  plugin: Awaited<ReturnType<typeof pluginUsersNow>> | null;
}

export async function staffToday(now: number = Date.now()): Promise<StaffToday> {
  const [{ clans, health, servers }, pending, plugin, collisions, dismissed] = await Promise.all([
    clansWithHealth(now),
    staffPending(),
    pluginUsersNow(now).catch(() => null),
    nameCollisions(),
    readDismissed(),
  ]);
  const active = clans.filter((c) => c.status === 'active');
  const botMissing = new Set(servers.missing.map((m) => m.id));
  const all = sortDecisions([
    ...queueDecisions({
      feedback: pending.feedback,
      reports: pending.reports + pending.promoReports,
      ownership: pending.ownershipTransfers + pending.sharedWebhooks,
      library: pending.guideProposals + pending.libraryProposals,
      spaceClaims: pending.handoverClaims,
    }),
    ...disputeDecisions(collisions),
    ...buildDecisions({
      clans: active.map((c) => {
        const h = health[c.id];
        return {
          id: c.id,
          name: c.name,
          hasOwner: !!c.owner,
          verified: c.verified,
          // A creator space has no in-game clan to prove, so it can never verify.
          creator: isCreatorSpace(c),
          healthKey: h?.key ?? 'steady',
          healthReason: h?.reason ?? '',
          flags: h?.flags ?? [],
          billing: h?.billing ?? '',
          billingLabel: billingStatus(c, now).label,
          botMissing: botMissing.has(c.id),
          engaged: c.events > 0 && (h?.plugin7d ?? 0) > 0,
          ageDays: c.createdAt && !Number.isNaN(Date.parse(c.createdAt.slice(0, 10))) ? Math.max(0, Math.floor((now - Date.parse(c.createdAt.slice(0, 10))) / 86_400_000)) : null,
        };
      }),
      errors: pending.errors,
      versions: plugin?.versions ?? [],
    }),
  ]);
  const { open, hidden } = applyDismissed(all, dismissed);
  return {
    needs: open.filter((d) => !isNote(d)),
    notes: open.filter(isNote),
    hidden,
    activeClans: active.length,
    activeThisWeek: active.filter((c) => (health[c.id]?.plugin7d ?? 0) > 0).length,
    paying: active.filter((c) => ['active', 'cancelling'].includes(health[c.id]?.billing ?? '')).length,
    plugin,
  };
}

// Every page an operator opens asks for the count; the list behind it reads every clan's health.
const TTL_MS = 20_000;
let memo: { at: number; value: Promise<number> } | null = null;

/** How many lines are waiting on a person, for the rail. */
export function todayCount(): Promise<number> {
  if (memo && Date.now() - memo.at < TTL_MS) return memo.value;
  const value = staffToday().then((t) => t.needs.length);
  memo = { at: Date.now(), value };
  value.catch(() => {
    memo = null;
  });
  return value;
}
