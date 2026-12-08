import { cookies, headers } from 'next/headers';
import { supporterWall, type SupporterWall } from '@/lib/supporterWall';
import { giftCheckoutConfigured, topGivers, type TopGiver } from '@/lib/supporterGiftCheckout';
import { SupporterStar } from '@/components/SupporterName';
import { TENURE_LADDER, tenureProgress } from '@/lib/supporterTiers';
import { REFERRAL_COOKIE } from '@/lib/referrals';
import { isReferralCode } from '@/lib/referralRules';
import { eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { db } from '@/db';
import { users } from '@/db/schema';
import { isApexHost } from '@/lib/clanContext';
import { FRIENDS_CAPS } from '@/lib/friendEventRules';
import { verifyUser } from '@/lib/auth';
import { track } from '@/lib/analytics';
import { isBotUserAgent } from '@/lib/analyticsPattern';
import { ensureSupporterRef, supporterCheckoutUrl, supporterForUser } from '@/lib/supporter';
import { buyWording, supporterBuy, type BuyWording } from '@/lib/buyOffer';
import { supporterPlanNotes } from '@/lib/supporterPlanNotes';
import { SECOND_MEMBERSHIP_WARNING } from '@/lib/supporterDuplicates';
import BuyButtons from '@/components/BuyButtons';
import EarlyBirdBadge from '@/components/EarlyBirdBadge';
import LaterPrice from '@/components/LaterPrice';
import SupporterPlanNotes from '@/components/SupporterPlanNotes';
import PersonalNote from '@/components/PersonalNote';
import { anvilServerMember } from '@/lib/anvilDiscord';
import { operatorDiscordId } from '@/lib/welcomeDm';
import { BOOST_SLOTS, boostSlotsFor } from '@/lib/clanBoosts';
import { SUPPORTER_TIERS, SUPPORTER_TIER_ORDER, type SupporterTierId } from '@/lib/supporterTiers';
import AnvilMark from '@/components/AnvilMark';
import { manageUrl } from '@/lib/gumroadLinks';
import { offerYearlySwitch, yearlySavingUsd } from '@/lib/yearlySwitch';
import { supporterSwitchState } from '@/lib/yearlySwitchDb';
import ClanLink from '@/components/ClanLink';
import SupporterName from '@/components/SupporterName';
import HoverHint from '@/components/HoverHint';
import ScrollStrip from '@/components/ScrollStrip';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Anvil Supporter',
  description: 'Support Anvil and stand out to your clan: name flair on boards, the plugin panel and Discord, from $1 a month.',
};

type Cell = string | { text: string; soon?: boolean };

/**
 * What each tier gets. A perk that isn't built yet says so: this page must never sell something a
 * buyer can't use today. Flip `soon` off as each phase ships.
 */
const ROWS: { label: string; hint?: string; cells: [Cell, Cell, Cell, Cell] }[] = [
  { label: 'Name flair on Anvil', cells: ['—', 'Gold name + star', 'One of our gradients, or one colour', 'Your own gradient of up to 4 colours, animated'] },
  { label: 'Flair in the plugin panel and on Discord', cells: ['—', 'Gold name + star', 'Gradient name + star', 'Gradient name + star'] },
  { label: 'Animated avatar and banner', cells: ['—', '—', 'Yes', 'Yes'] },
  { label: 'Display case of your best drops', cells: ['—', '4 slots', '8 slots', '12 slots'] },
  {
    label: 'Host friend events',
    hint: 'Run your own private bingo or race for friends, tracked by the plugin like a clan event. Friends join by your invite link. Shown as how many can be running at once, and how many players they can hold between them while they overlap.',
    cells: ['Join only', ...SUPPORTER_TIER_ORDER.map((id) => friendsCell(id))] as [Cell, Cell, Cell, Cell],
  },
  {
    label: 'Clan boosts',
    hint: 'Put a boost on a clan you are a member of. Enough boosts from its members give the clan a badge, a coloured name, a better spot in the Clan Hall and more. Looks only, never a rank or a score. Comes with paid membership, not with time earned through invites.',
    cells: ['—', ...SUPPORTER_TIER_ORDER.map((id) => (BOOST_SLOTS[id] ? `${BOOST_SLOTS[id]} slot${BOOST_SLOTS[id] === 1 ? '' : 's'}` : '—'))] as [Cell, Cell, Cell, Cell],
  },
  {
    label: 'Head-to-head challenges',
    hint: 'Challenge a friend one on one: first to a drop, or most kills or XP in a set time. Anvil tracks you both and calls the winner. Just for bragging rights, never for stakes.',
    cells: ['1 active', '5 active', 'Unlimited', 'Unlimited'] },
];

/** "1 at a time · 10 players", from the one table the gates read (lib/friendEventRules). */
function friendsCell(id: SupporterTierId): Cell {
  const c = FRIENDS_CAPS[id];
  return `${c.liveEvents} at a time · ${c.playersPerEvent} players`;
}

export default async function SupporterPage({ searchParams }: { searchParams: Promise<{ soon?: string }> }) {
  if (!isApexHost((await headers()).get('host'))) notFound();

  const session = await verifyUser();
  const current = session ? await supporterForUser(session.userId) : null;
  // Monthly → yearly near a renewal (lib/yearlySwitch): on Gumroad's own page, where Supporter's term is picked.
  const sw = current && session ? await supporterSwitchState(session.userId).catch(() => null) : null;
  const switchTo = sw && current && offerYearlySwitch(sw.state, Date.now()) ? { url: manageUrl(sw.subscriptionId), tier: SUPPORTER_TIERS[current.tier.id as SupporterTierId] } : null;
  // Paid slots only (invite time has none), for the one line that says they can boost.
  const boostSlots = current && session ? (await boostSlotsFor(session.userId).catch(() => ({ slots: 0 }))).slots : 0;
  const viaCookie = (await cookies()).get(REFERRAL_COOKIE)?.value ?? null;
  const via = isReferralCode(viaCookie) ? viaCookie : null;
  // Pressing a buy button goes through /api/supporter/checkout, which records the step and then hands
  // off to the hosted checkout — the click is counted where it happens, on the server.
  const checkout = session && supporterCheckoutUrl(await ensureSupporterRef(session.userId), via) ? '/api/supporter/checkout' : null;
  // Crawlers and link previews load this page too; count people only.
  if (!isBotUserAgent((await headers()).get('user-agent'))) track('supporter.viewed', { userId: session?.userId ?? null, clanId: null });
  // The name people see on their card, for the preview (the session's username is a login handle).
  const me = session
    ? (await db.query.users.findFirst({ where: eq(users.id, session.userId), columns: { displayName: true } }))?.displayName ?? null
    : null;
  const configured = !!process.env.GUMROAD_URL_SUPPORTER;
  // Which buttons this person gets (lib/buyOffer): "Start free trial" beside "Skip trial, pay now" only
  // for someone who has never had a trial and only while Gumroad's is on; otherwise one "Subscribe".
  const notes = session ? await supporterPlanNotes(session.userId) : null;
  const buttons = notes?.buttons ?? supporterBuy(false);
  const cameBackSoon = (await searchParams).soon === '1';
  // Decoration: a failed read is a page without the wall.
  const wall = await supporterWall().catch(() => ({ total: 0, entries: [] }));
  // "This season" = this calendar quarter, so the row resets and someone new can top it.
  const now = new Date();
  const seasonStart = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1)).toISOString();
  const givers = await topGivers(seasonStart).catch(() => []);
  const gifts = giftCheckoutConfigured();
  // For a supporter: a note from Ahmed, and "Join the Anvil Discord" when they aren't in it yet.
  const [contactId, inAnvilServer] = current && session
    ? await Promise.all([
        operatorDiscordId().catch(() => null),
        db.query.users
          .findFirst({ where: eq(users.id, session.userId), columns: { discordId: true } })
          .then((u) => anvilServerMember(u?.discordId))
          .catch(() => null),
      ])
    : [null, null];

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:py-16">
      <header className="relative mb-10 overflow-hidden text-center">
        <AnvilMark
          size={200}
          className="pointer-events-none absolute -top-12 left-1/2 hidden -translate-x-1/2 text-gold/[0.04] sm:block"
        />
        <p className="relative font-mono text-[10.5px] uppercase tracking-[0.22em] text-gold/85">Anvil Supporter</p>
        <h1 className="display display-lg relative mt-2 text-[clamp(1.8rem,4vw,2.4rem)] font-semibold [text-wrap:balance]">
          Support Anvil. Stand out to your clan.
        </h1>
        <p className="relative mx-auto mt-3 max-w-[56ch] text-[15.5px] leading-relaxed text-text-muted">
          Anvil is an indie project, and every clan event, drop and leaderboard runs on servers that cost
          money each month. Supporters are what keep it running and free for every clan. In return you
          get flair your clanmates can see and more room to host.
        </p>
        <p className="relative mx-auto mt-2 max-w-[56ch] text-[13.5px] text-text-dim">
          Tracking, events, scoring and your own stats stay free for everyone. No in-game items, no
          advantage, nothing random.
        </p>
        {current && (
          // One flex row: the flair is an inline-flex box (star + name), which sits on its own bottom
          // edge instead of the text baseline, so the words around it have to be flex items too.
          <p className="relative mx-auto mt-4 flex w-fit items-center gap-1 rounded-full border border-gold/40 bg-gold/10 px-3 py-1 text-[13px] leading-5">
            <span>You&rsquo;re an</span>
            <SupporterName name={`Anvil ${current.tier.name}`} tier={current.tier.id} style={current.style} className="font-semibold" plain />
            <span className="-ml-1">. Thank you.</span>
          </p>
        )}
        {switchTo && (
          <div className="relative mx-auto mt-4 max-w-md rounded-lg border border-gold/40 bg-gold/[0.06] p-3 text-left">
            <p className="text-[14px] font-semibold">
              Switch to yearly: ${switchTo.tier.yearlyUsd} a year, <span className="text-gold">two months free</span>
            </p>
            <LaterPrice amount={switchTo.tier.yearlyUsd} per=" a year" whole own />
            <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">
              That saves ${yearlySavingUsd(switchTo.tier.monthlyUsd, switchTo.tier.yearlyUsd)} over paying monthly. Your month renews soon, so it&rsquo;s a
              good time: change your billing to yearly on Gumroad, and it takes over from your next renewal.
            </p>
            <a href={switchTo.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-[13px] font-semibold text-gold hover:text-gold-light">
              Switch on Gumroad →
            </a>
          </div>
        )}
        {current && (() => {
          const tp = tenureProgress(current.tenureMonths, current.tenure, current.nextTenure);
          return (
            <div className="relative mx-auto mt-3 w-full max-w-sm">
              <p className="text-[13px] text-text-muted">{tp.line}</p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-brown-dark" role="img" aria-label={tp.line}>
                <div className="h-full rounded-full bg-gold" style={{ width: `${tp.pct}%` }} />
              </div>
            </div>
          );
        })()}
        {current && (
          <p className="relative mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1 text-[13.5px]">
            <ClanLink href="/host/friends" className="text-gold hover:text-gold-light">
              Host an event for your friends →
            </ClanLink>
            {boostSlots > 0 && (
              <ClanLink href="/settings/profile#boosts" className="text-gold hover:text-gold-light">
                You have {boostSlots} boost{boostSlots === 1 ? '' : 's'}. Boost any clan you&rsquo;re a member of →
              </ClanLink>
            )}
          </p>
        )}
        {current && (
          <PersonalNote contactId={contactId} joinBack={inAnvilServer ? null : '/supporter'} className="relative mx-auto mt-6 max-w-xl">
            Thank you, really. I&rsquo;m Ahmed, I build Anvil, and you&rsquo;re a big part of why it keeps going.
            If anything&rsquo;s off with your perks, or you&rsquo;ve got an idea, tell me.
          </PersonalNote>
        )}
      </header>

      {notes && <SupporterPlanNotes notes={notes} earlyBird={false} />}
      {cameBackSoon && buttons.kind === 'soon' && (
        <p role="status" className="mb-4 rounded-xl border border-gold/30 bg-gold/10 px-4 py-3 text-center text-[13.5px] text-gold-light">
          Subscribing opens soon. You have had your free trial, so a membership is charged from the first day, and that
          checkout is not open yet. Nothing was charged.
        </p>
      )}
      <EarlyBirdBadge center className="mb-4" />
      <div className="grid gap-4 pt-3 sm:grid-cols-3">
        {SUPPORTER_TIER_ORDER.map((id) => (
          <TierCard
            key={id}
            id={id}
            current={current?.tier.id === id}
            signedIn={!!session}
            me={me}
            wording={configured && checkout ? buyWording(buttons, { tierName: SUPPORTER_TIERS[id].name, charge: `$${SUPPORTER_TIERS[id].monthlyUsd} a month or $${SUPPORTER_TIERS[id].yearlyUsd} a year`, verb: `Choose ${SUPPORTER_TIERS[id].name}`, chargedToday: `You'll be charged today: $${SUPPORTER_TIERS[id].monthlyUsd} for a month or $${SUPPORTER_TIERS[id].yearlyUsd} for a year, whichever you pick at checkout, then the same each month or year.` }) : null}
            warning={notes?.paying ? SECOND_MEMBERSHIP_WARNING : null}
          />
        ))}
      </div>

      <ScrollStrip as="div" className="mt-10 overflow-x-auto overflow-y-hidden rounded-xl border border-card-border">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-card-bg">
            <tr>
              <th className="px-4 py-3 font-semibold text-text-muted">What you get</th>
              <th className="px-4 py-3 font-semibold">Free</th>
              {SUPPORTER_TIER_ORDER.map((id) => (
                <th key={id} className="px-4 py-3 font-semibold text-gold-light">
                  {SUPPORTER_TIERS[id].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.label} className="border-t border-card-border">
                <th scope="row" className="px-4 py-3 font-medium">
                  {row.hint ? <HoverHint label={row.label} hint={row.hint} /> : row.label}
                </th>
                {row.cells.map((c, i) => {
                  const cell = typeof c === 'string' ? { text: c } : c;
                  return (
                    <td key={i} className={`px-4 py-3 ${cell.text === '—' ? 'text-text-dim' : 'text-text-muted'}`}>
                      {cell.text}
                      {cell.soon && (
                        <span className="ml-1.5 rounded-full border border-card-border px-1.5 py-px text-[10px] uppercase tracking-wider text-text-dim">
                          Soon
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollStrip>

      {gifts && (
        <p className="mt-6 text-center text-[14px]">
          <ClanLink href="/supporter/gift" className="font-medium text-[#ff9cc8] hover:text-[#ffc2de]">
            Gift Supporter to a clanmate. You pay once, it never renews →
          </ClanLink>
        </p>
      )}

      {givers.length > 0 && <TopGivers givers={givers} />}

      {wall.entries.length > 0 && <Wall wall={wall} />}

      <p className="mt-6 text-center text-[13px] text-text-dim">
        Billed through Gumroad, monthly or yearly: you pick at checkout. Cancel any time and your perks last to the
        end of the term you paid for. Yearly is two months free.
      </p>
    </div>
  );
}

function TierCard({
  id,
  current,
  signedIn,
  me,
  wording,
  warning,
}: {
  id: SupporterTierId;
  current: boolean;
  signedIn: boolean;
  /** The viewer's own name, previewed in this tier's flair. */
  me: string | null;
  /** The buy buttons and what they do to the card (lib/buyOffer); null when checkout is not configured. */
  wording: BuyWording | null;
  /** For someone already paying: buying another tier is a second membership. */
  warning: string | null;
}) {
  const t = SUPPORTER_TIERS[id];
  // Patron is the one we point people at: every perk, and the most help keeping Anvil running.
  const pick = id === 'patron';
  return (
    <div
      className={`relative flex flex-col gap-3 rounded-xl border p-5 ${
        current
          ? 'border-gold/60 bg-gold/[0.06]'
          : pick
            ? 'border-gold bg-gold/[0.07] shadow-[0_0_0_4px_rgba(212,175,55,0.12)] sm:-my-2 sm:py-7'
            : 'border-card-border bg-card-bg'
      }`}
    >
      {pick && !current && (
        <span className="absolute -top-3 left-5 rounded-full bg-gold px-2.5 py-0.5 text-[12px] font-bold text-brown-dark">
          Recommended
        </span>
      )}
      <SupporterName name={t.name} tier={id} className="text-lg font-bold" plain />
      {pick && <p className="-mt-1.5 text-[13px] text-gold-light">Every perk, and the most help keeping Anvil running.</p>}
      <div>
        <span className="font-mono text-3xl font-bold tabular-nums">${t.yearlyUsd}</span>
        <span className="ml-1 text-sm text-text-muted">a year</span>
        <p className="mt-0.5 text-[13px] text-text-dim">or ${t.monthlyUsd} a month</p>
        <LaterPrice amount={t.yearlyUsd} per=" a year" whole className="mt-1" />
        <LaterPrice amount={t.monthlyUsd} per=" a month" whole className="block" />
      </div>
      {me && (
        <div className="rounded-lg border border-card-border bg-background/40 px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-text-dim">On your card</p>
          <SupporterName name={me} tier={id} className="mt-1 max-w-full font-semibold" plain />
        </div>
      )}
      {current ? (
        <span className="mt-auto rounded-lg border border-gold/40 px-3 py-2 text-center text-sm font-medium text-gold">
          Your tier
        </span>
      ) : !signedIn ? (
        <ClanLink
          href={`/login?return=${encodeURIComponent('/supporter')}`}
          className={
            pick
              ? 'mt-auto rounded-lg bg-gold px-3 py-2 text-center text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light'
              : 'mt-auto rounded-lg border border-card-border px-3 py-2 text-center text-sm font-semibold transition-colors hover:border-gold/45'
          }
        >
          Sign in to support
        </ClanLink>
      ) : wording ? (
        <div className="mt-auto flex flex-col gap-2">
          <BuyButtons wording={wording} />
          {warning && <p className="text-[12px] leading-relaxed text-text-dim">{warning}</p>}
        </div>
      ) : (
        <span className="mt-auto rounded-lg border border-card-border px-3 py-2 text-center text-sm text-text-dim">
          Opening soon
        </span>
      )}
    </div>
  );
}

/** The supporters wall: every named Supporter, grouped by how long they've supported without a break. */
function Wall({ wall }: { wall: SupporterWall }) {
  const groups = [...TENURE_LADDER]
    .reverse()
    .map((step) => ({ step, names: wall.entries.filter((e) => e.tenure?.id === step.id) }))
    .filter((g) => g.names.length > 0);
  return (
    <section className="mt-12" aria-labelledby="supporters-wall">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="h-5 w-1 self-center rounded bg-gold" aria-hidden />
        <h2 id="supporters-wall" className="text-lg font-semibold">
          Kept running by {wall.total.toLocaleString('en-US')} supporter{wall.total === 1 ? '' : 's'}
        </h2>
        <span className="text-[13px] text-text-muted">longest-standing first</span>
      </div>
      <div className="mt-4 rounded-xl border border-card-border bg-card-bg">
        {groups.map(({ step, names }) => (
          <div key={step.id} className="grid gap-3 border-t border-card-border px-4 py-3 first:border-t-0 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <div className="flex items-center gap-2">
              <SupporterStar size={16} tenure={step.id} decorative />
              <span className="font-semibold text-gold-light">{step.name}</span>
              <span className="text-[12px] text-text-dim">{step.months === 0 ? 'new' : step.months < 12 ? `${step.months}+ mo` : `${step.months / 12}+ yr`}</span>
            </div>
            <ul className="flex flex-wrap gap-2">
              {names.map((e) => (
                <li key={e.name} className="rounded-full border border-card-border bg-background/40 px-3 py-1 text-[13px]">
                  <SupporterName name={e.name} tier={e.tier} style={e.style} tenure={e.tenure} star={false} plain />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-text-dim">
        Supporters show under one of their verified characters. Anyone can leave the wall in Settings → Profile &amp; look.
      </p>
    </section>
  );
}

/** This season's biggest givers: months bought for other people, never money. */
function TopGivers({ givers }: { givers: TopGiver[] }) {
  return (
    <section className="mt-12" aria-labelledby="top-givers">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="h-5 w-1 self-center rounded bg-[#ff7ab8]" aria-hidden />
        <h2 id="top-givers" className="text-lg font-semibold">
          Top givers this season
        </h2>
        <span className="text-[13px] text-text-muted">months gifted to other players</span>
      </div>
      <ol className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {givers.map((g, i) => (
          <li key={g.name} className={`rounded-xl border bg-card-bg p-4 ${i === 0 ? 'border-[#ff7ab8]/60' : 'border-card-border'}`}>
            <p className="text-[12px] text-text-muted">
              #{i + 1}
              {g.rank ? ` · ${g.rank.name}` : ''}
            </p>
            <p className="mt-1 truncate font-semibold">{g.name}</p>
            <p className="mt-1 text-[13px]">
              <span className="font-bold text-[#ff7ab8]">{g.months}</span> month{g.months === 1 ? '' : 's'} to {g.people} player{g.people === 1 ? '' : 's'}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
