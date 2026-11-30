import CancelOnGumroad from '@/components/CancelOnGumroad';
import { toCancelFor } from '@/lib/cancelList';
import { settingsSession } from '@/app/settings/settingsSession';

const dayMonthYear = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Every membership this person holds that should be cancelled (lib/cancelList), each one click from
 * its Gumroad page. The reminders link here. Nothing renders when there is none.
 */
export async function CancelGroups() {
  const session = await settingsSession();
  const items = await toCancelFor(session.userId).catch(() => []);
  if (items.length === 0) return null;
  return (
    <div id="cancel" className="mb-6 scroll-mt-24 flex flex-col gap-3">
      {items.map((i) => (
        <div key={i.key} role="status" className="rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-3 text-[13.5px] leading-relaxed text-orange-200">
          <p className="font-semibold">{i.what} should be cancelled</p>
          <p className="mt-1">
            {i.why}
            {i.nextChargeAt != null && ` It charges again on ${dayMonthYear(i.nextChargeAt)}.`}
          </p>
          <div className="mt-2">
            <CancelOnGumroad subscriptionId={i.subscriptionId} />
          </div>
        </div>
      ))}
    </div>
  );
}
