import type { Metadata } from 'next';

import ClanFundProgress from '@/components/ClanFundProgress';
import CancelOnGumroad from '@/components/CancelOnGumroad';
import ClanLink from '@/components/ClanLink';
import { verifyUser } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { ensureFundRef, fundConfigured, fundView } from '@/lib/clanFund';
import { hasClanPresence } from '@/lib/clanGrants';
import { fundCheckoutUrl } from '@/lib/clanFundRules';
import { creatorPublicAway } from '@/lib/creatorGuard';
import { db } from '@/db';
import { clanFundPledges, clans } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { ensureSupporterRef } from '@/lib/supporter';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Clan fund' };

/**
 * The clan fund, for members (lib/clanFund): the plan the owner is funding, how far chip-ins have
 * come, and one button to chip in. A chip-in is a yearly Gumroad membership from $6 that renews until
 * they cancel. Nothing here says who gave what.
 */
export default async function FundPage() {
  const clan = await requireClan();
  await creatorPublicAway('/fund', clan);
  const row = await db.query.clans.findFirst({ where: eq(clans.id, clan.id), columns: { id: true, name: true, plan: true, fundPlan: true, fundFunded: true, fundShortSince: true, fundClosingAt: true } });
  const view = row ? await fundView(row) : null;
  const session = await verifyUser();
  const configured = fundConfigured();
  // The chip-in link carries the fund's own token, and only signed-in members of the clan get it.
  const member = !!session && (await hasClanPresence(clan.id, session.userId));
  // The viewer's own chip-ins that would still renew while the fund closes: theirs to cancel, one click each.
  const mineRenewing =
    view?.closingUntil != null && session
      ? await db
          .select({ sub: clanFundPledges.gumroadSubscriptionId })
          .from(clanFundPledges)
          .where(and(eq(clanFundPledges.clanId, clan.id), eq(clanFundPledges.userId, session.userId), eq(clanFundPledges.status, 'active')))
      : [];
  const chipUrl =
    view && configured && !view.totals.funded && view.closingUntil == null && member && session
      ? fundCheckoutUrl(process.env.GUMROAD_URL_CLAN_FUND, await ensureFundRef(clan.id), await ensureSupporterRef(session.userId))
      : null;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <p className="text-[13px] text-text-muted">{clan.name} · clan fund</p>
      {!view ? (
        <>
          <h1 className="mt-1 text-3xl font-semibold">No fund running</h1>
          <p className="mt-3 text-[14px] leading-relaxed text-text-muted">This clan isn&rsquo;t collecting for a plan right now.</p>
        </>
      ) : (
        <>
          <h1 className="mt-1 text-3xl font-semibold text-gold">Keep the clan on {view.planName}</h1>
          <section className="mt-6 flex flex-col gap-4 rounded-xl border border-gold/45 bg-card-bg p-5">
            <p className="text-[14px] leading-relaxed text-text-muted">
              {view.planName} lets the clan keep more members on Anvil. If you&rsquo;d like to help pay for it, chip in once a year. It&rsquo;s
              optional, and nothing in the clan depends on it.
            </p>
            <ClanFundProgress planName={view.planName} totals={view.totals} graceEndsAt={view.granted && !view.totals.funded && view.closingUntil == null ? view.graceEndsAt : null} />
            {view.closingUntil != null ? (
              <p className="rounded-lg border border-orange-400/30 bg-orange-400/10 px-3 py-2 text-[13.5px] leading-relaxed text-orange-100">
                The fund is closing. The clan keeps {view.planName} until{' '}
                {new Date(view.closingUntil).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}, then
                moves to the free plan. Chip-ins are closed, and nobody is charged again.
                {mineRenewing.some((m) => m.sub) && (
                  <span className="mt-2 block">
                    Your chip-in is still set to renew, and a renewal would not count toward anything. Cancel it on Gumroad:
                    {mineRenewing.filter((m) => m.sub).map((m) => (
                      <span key={m.sub} className="mt-2 block">
                        <CancelOnGumroad subscriptionId={m.sub!} label="Cancel my chip-in on Gumroad" />
                      </span>
                    ))}
                  </span>
                )}
              </p>
            ) : view.totals.funded ? (
              <p className="rounded-lg border border-accent-green/30 bg-accent-green/10 px-3 py-2 text-[13.5px] text-accent-green-light">Fully funded. Thank you to everyone who chipped in.</p>
            ) : chipUrl ? (
              <>
                <a
                  href={chipUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-11 items-center justify-center rounded-lg bg-gold px-5 text-[15px] font-semibold text-brown-dark transition-colors hover:bg-gold-light"
                >
                  Chip in on Gumroad (from $6)
                </a>
                <p className="text-[12.5px] leading-relaxed text-text-muted">
                  A yearly membership on Gumroad: you pick the amount, it renews once a year until you cancel, and you can cancel any time
                  from Gumroad.
                </p>
              </>
            ) : !configured ? (
              <p className="text-[13px] text-text-muted">Chipping in isn&rsquo;t open yet.</p>
            ) : !session ? (
              <p className="text-[13px] text-text-muted">
                <ClanLink href="/login?return=/fund" className="text-gold hover:text-gold-light">
                  Sign in
                </ClanLink>{' '}
                to chip in. It&rsquo;s for the clan&rsquo;s members.
              </p>
            ) : (
              <p className="text-[13px] text-text-muted">Chipping in is for the clan&rsquo;s members.</p>
            )}
          </section>
          <p className="mt-4 text-[12.5px] text-text-muted">The clan never sees how much anyone gave.</p>
        </>
      )}
    </div>
  );
}
