import { inArray } from 'drizzle-orm';

import ClanLink from '@/components/ClanLink';
import { db } from '@/db';
import { users } from '@/db/schema';
import { staffToCancel } from '@/lib/cancelList';
import { gumroadCustomerUrl, type ToCancelKind } from '@/lib/cancelListRules';

const KIND: Record<ToCancelKind, string> = {
  clan_extra: 'Older clan membership',
  supporter_duplicate: 'Second Supporter membership',
  payer_stopped: 'Payer who stopped',
  fund_chip_in: 'Chip-in on a closing fund',
};

const day = (ms: number | null) => (ms == null ? 'unknown' : new Date(ms).toISOString().slice(0, 10));

/**
 * Every membership Anvil has marked to cancel (lib/cancelList), read-only. Gumroad's API cannot cancel,
 * so each line links to the sale in Gumroad's dashboard, where staff can cancel it by hand. The holder
 * has the same membership one click away in Settings, and a reminder before it charges.
 */
export default async function ToCancelList() {
  const items = await staffToCancel();
  if (items.length === 0) return null;
  const ids = [...new Set(items.flatMap((i) => i.holderUserIds))];
  // clan-scope: global -- staff page; the holders' display names only.
  const names = new Map(
    ids.length ? (await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.name]) : [],
  );
  return (
    <section className="mt-5 rounded-xl border border-orange-500/30 bg-orange-500/[0.06] p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-5 w-1 bg-gold" />
        <h2 className="text-lg font-semibold">Memberships to cancel</h2>
        <span className="text-xs text-gray-400">{items.length} open</span>
      </div>
      <p className="mb-3 text-xs text-gray-400">
        Each one still renews on Gumroad. A line closes by itself when Gumroad reports it cancelled or ended. Gumroad has no cancel call, so
        cancelling for someone is done in the Gumroad dashboard.
      </p>
      <ul className="space-y-2 text-sm">
        {items.map((i) => {
          const link = gumroadCustomerUrl(i.saleId);
          const waited = i.waited;
          return (
            <li key={i.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="text-xs uppercase tracking-wide text-gray-500">{KIND[i.kind]}</span>
              {i.clanId != null ? (
                <ClanLink href={`/staff/clans/${i.clanId}`} className="font-medium text-gold hover:underline">
                  {i.what}
                </ClanLink>
              ) : (
                <span className="font-medium text-gold">{i.what}</span>
              )}
              <span className="text-gray-300">held by {i.holderUserIds.map((u) => names.get(u) ?? `login ${u}`).join(', ') || 'unknown'}</span>
              <span className="text-gray-400">next charge {day(i.nextChargeAt)}</span>
              {waited && <span className="text-xs text-gray-500">waiting {waited}</span>}
              {link ? (
                <a href={link} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-400 hover:underline">
                  Open in Gumroad
                </a>
              ) : (
                <span className="text-xs text-gray-500">no sale on record, search Gumroad for {i.subscriptionId}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
