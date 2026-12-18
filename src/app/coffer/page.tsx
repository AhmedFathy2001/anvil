import { and, asc, eq, isNull } from 'drizzle-orm';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { cofferName, donorBoard } from '@/lib/cofferView';
import { getClanFeatures } from '@/lib/clanFeatures';
import { redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';

import { clanRoster } from '@/db/schema';
import { rosterClanSeat } from '@/lib/seatScope';
import { verifyFeeCollector, verifyUser } from '@/lib/auth';
import FeesSection from '@/app/admin/fees/FeesSection';
import { requireClan } from '@/lib/clanContext';
import { creatorPublicAway } from '@/lib/creatorGuard';
import { getCofferBalance, getCofferMoneyOut, listCofferEntries, topDonors } from '@/lib/coffer';
import { getPhysicalCofferState } from '@/lib/cofferSync';
import { cofferInsights, monthLabel } from '@/lib/cofferInsights';
import { loadFeeBoards } from '@/lib/feeBoards';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { parseStamp } from '@/lib/dbTime';
import { db } from '@/db';
import { findRosterSeats, seatsOwnedBy } from '@/lib/roster';
import CofferBoard, { type LedgerItem, type StaffPart } from './CofferBoard';
import { getSetting } from '@/lib/settings';
import { HCW_COFFER_SETTING_KEY, type PrizeCurrency } from '@/lib/competitionGame';

export const dynamic = 'force-dynamic';

/**
 * The clan coffer, for the people who fill it.
 *
 * Public on purpose. A pot that pays out mission prizes is a promise the clan is making to itself,
 * and a promise nobody can check is worth less — so the balance, the recent movements and who has
 * put the most in are all readable, while filing a donation needs a seat.
 *
 * ONE SCREEN FOR THE MONEY (CofferBoard). Treasurers and admins (verifyFeeCollector) also run it
 * from here: one "Needs you" list (donations to confirm, prizes to send, boards and competitions
 * holding entry fees), the ledger, and record / correct / settings in a side panel. /admin/money,
 * /admin/coffer and /admin/fees forward here.
 */
export default async function CofferPage({ searchParams }: { searchParams: Promise<{ pot?: string }> }) {
  const clan = await requireClan();
  await creatorPublicAway('/coffer', clan);
  const [features, collector] = await Promise.all([getClanFeatures(clan.id), verifyFeeCollector()]);
  const cofferOn = features.on('coffer');
  const feesOn = features.on('fees');
  // Coffer off: nothing public to show. A treasurer with fees on still runs those from here.
  if (!cofferOn && !(collector && feesOn)) redirect(await clanHref('/'));
  const { pot: potParam } = await searchParams;
  const manage = !!collector && (cofferOn || feesOn);
  if (!cofferOn) {
    return (
      <div className="space-y-12">
        <MoneyHeading />
        <section id="fees" className="scroll-mt-24">
          <FeesSection />
        </section>
      </div>
    );
  }
  const user = await verifyUser();
  // The Hardcore Worlds pot only while the clan keeps one; a stale ?pot=hcw shows the main pot.
  const hcwCoffer = (await getSetting(clan.id, HCW_COFFER_SETTING_KEY)) === '1';
  const pot: PrizeCurrency = hcwCoffer && potParam === 'hcw' ? 'hcw' : 'gp';
  // Treasurers and admins run the pot from here; it is the clan's money, and rank alone never moved it.
  const staffOn = manage && !isCreatorSpace(clan);

  // Amounts are public; names are for people inside the clan (lib/cofferView).
  const insider = await viewerIsClanInsider(clan.id);
  const [balance, allDonors, rows] = await Promise.all([
    getCofferBalance(clan.id, pot),
    topDonors(clan.id, 8, pot).then((r) => donorBoard(r, insider)),
    // Every row of this pot, once: the ledger, the queues and the insights all fold over it. A clan's
    // coffer is a few hundred rows.
    listCofferEntries({ clanId: clan.id, all: true, currency: pot }),
  ]);

  const now = new Date().getTime();
  const insights = cofferInsights(
    rows.map((r) => ({ ...r, who: r.memberName ?? r.rsn })),
    balance.available,
    now,
  );
  const item = (r: (typeof rows)[number]): LedgerItem => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    amount: r.amount,
    at: parseStamp(r.createdAt),
    who: staffOn ? (r.memberName ?? r.rsn) : cofferName(r.memberName ?? r.rsn, insider),
    note: staffOn ? r.note : null,
    place: r.place,
    itemId: r.itemId,
    proofBlobUrl: staffOn ? r.proofBlobUrl : null,
  });
  // Everyone else reads settled money and prizes; claims and cancelled rows are staff business.
  const PUBLIC = new Set(['approved', 'reserved', 'paid', 'unfunded']);
  const ledger = rows.filter((r) => staffOn || PUBLIC.has(r.status)).slice(0, 500).map(item);

  // Their characters on this roster: the picker on the donate form, and the check that they hold a
  // seat here at all.
  const seats = user
    ? await findRosterSeats(
        // An event player's seat is not clan membership: no coffer.
        and(eq(clanRoster.clanId, clan.id), isNull(clanRoster.leftAt), rosterClanSeat(), await seatsOwnedBy(clan.id, user.userId)),
      )
    : [];
  const mySeatIds = new Set(seats.map((s) => s.id));
  const myNames = new Set(seats.map((s) => s.rsn));
  const myTotal = rows
    .filter((r) => r.kind === 'donation' && r.status === 'approved' && r.clanMemberId != null && mySeatIds.has(r.clanMemberId))
    .reduce((n, r) => n + r.amount, 0);
  const myRank = insights.donorsMonth.findIndex((d) => myNames.has(d.name));

  let staff: StaffPart | null = null;
  if (staffOn && collector) {
    const WAITING = new Set(['pending', 'reserved', 'planned']);
    const [moneyOut, roster, physicalState, fees] = await Promise.all([
      getCofferMoneyOut(clan.id, pot),
      // Who a donation can be credited to. Guests included: somebody not on the roster proper can
      // still have paid into the pot. An event player's seat is not clan membership.
      db
        .select({ id: clanRoster.id, rsn: clanRoster.rsn, kind: clanRoster.kind })
        .from(clanRoster)
        .where(and(eq(clanRoster.clanId, clan.id), isNull(clanRoster.leftAt), rosterClanSeat()))
        .orderBy(asc(clanRoster.rsn)),
      // The in-game Clan Coffer is the main game's alone: Hardcore Worlds has none to read.
      pot === 'gp' ? getPhysicalCofferState(clan.id) : Promise.resolve(null),
      feesOn ? loadFeeBoards(clan.id) : Promise.resolve(null),
    ]);
    staff = {
      viewerRole: collector.role,
      // In full, however old: the queues are read from every row, not the newest few.
      waiting: rows.filter((r) => WAITING.has(r.status)).map(item),
      roster,
      moneyOut,
      physical: physicalState ? { balance: Number(physicalState.balance), observedAt: physicalState.observedAt.toISOString() } : null,
      fees,
    };
  }

  return (
    <CofferBoard
      pot={pot}
      hcwCoffer={hcwCoffer}
      available={balance.available}
      confirmed={balance.confirmed}
      // donorsMonth holds real names: it goes out below, masked for readers outside the clan.
      insights={{ ...insights, donorsMonth: [] }}
      ledger={ledger}
      donorsAll={allDonors.map((d) => ({ name: d.rsn, total: d.total }))}
      donorsMonth={insights.donorsMonth.slice(0, 8).map((d) => ({ name: cofferName(d.name, insider), total: d.total }))}
      staff={staff}
      thisMonth={monthLabel(now)}
      me={{ signedIn: !!user, seats: seats.map((s) => ({ id: s.id, rsn: s.rsn })), total: myTotal, monthRank: myRank >= 0 ? myRank + 1 : null }}
    />
  );
}

function MoneyHeading() {
  return (
    <header>
      <h1 className="text-2xl font-bold mb-1 flex items-center gap-2">
        <span className="w-1 h-6 bg-gold rounded-full" />
        Coffer
      </h1>
      <p className="text-sm text-text-muted">Every board still holding entry fees.</p>
    </header>
  );
}
