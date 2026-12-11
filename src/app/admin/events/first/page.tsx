import { clanHref } from '@/lib/clanPath';
import { notPractice } from '@/lib/practiceScope';
import GuidedFlow from '@/components/GuidedFlow';
import { newEventFlow } from '@/lib/guidedFlows/runEvent';
import { and, count, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';

import { db } from '@/db';
import { events } from '@/db/schema';
import { requireClan } from '@/lib/clanContext';
import { track } from '@/lib/analytics';
import { suggestEventName } from '@/lib/eventPresets';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { FRIENDS_CAPS, isFriendsHost } from '@/lib/friendEventRules';
import { tierOfFriendsHost } from '@/lib/friendEvents';
import { SUPPORTER_TIERS } from '@/lib/supporterTiers';
import FirstEventClient from './FirstEventClient';
import { getClanFeatures } from '@/lib/clanFeatures';
import { FORMAT_CARDS } from '@/lib/formatCatalog';
import { bingoChannelReady } from '@/lib/discord';

export const dynamic = 'force-dynamic';

/**
 * The quick event screen, for a friends host only (a clan or creator space is sent to the picker). A name, the dates and
 * one of three big format cards; everything else stays on its default, and the full wizard is one
 * "More options" link away. Works in any clan, but is written for somebody who has never used Anvil.
 */
export default async function FirstEventPage() {
  const clan = await requireClan();
  track('flow.first.opened', { clanId: clan.id });
  // clan-scope: this clan's own events, for the suggested name's number.
  const [ec] = await db.select({ c: count() }).from(events).where(and(eq(events.clanId, clan.id), notPractice()));
  // A friends host: the owner's tier sets the size (lib/friendEventRules). Lapsed → no tier: send
  // them to /host/friends, which says why and how to come back.
  const friendsTier = isFriendsHost(clan) ? await tierOfFriendsHost(clan.id) : null;
  if (isFriendsHost(clan) && !friendsTier) redirect('/host/friends'); // clan-prefix: platform -- the friends host's home is on the apex
  // ONE PICKER. A clan or a creator space starts every event from the full picker (/admin/events/new),
  // which has every format, competition and mode; this one-screen form offered three. Only a friends
  // host keeps it: its player cap comes from the owner's tier, and the picker does not ask for that.
  if (!isFriendsHost(clan)) redirect(await clanHref('/admin/events/new'));
  // The kinds behind a switched-off feature (Admin, Features) aren't offered, as on the full picker.
  const features = await getClanFeatures(clan.id);
  const offered = FORMAT_CARDS.filter((f) => !f.feature || features.on(f.feature)).map((f) => f.key);
  const friends = friendsTier ? { playersCap: FRIENDS_CAPS[friendsTier].playersPerEvent, tierName: SUPPORTER_TIERS[friendsTier].name } : null;
  // A friends event is private and never posts; everyone else is offered "Create and post to Discord".
  const discordReady = friendsTier ? false : await bingoChannelReady(clan.id).catch(() => false);
  return (
    <>
      {/* The same guide strip the event's own pages carry, with its first step open. A friends host
          runs a smaller job (no sign-ups, no prizes), so it gets no strip. */}
      {!friends && <GuidedFlow view={newEventFlow({ quick: true })} />}
      <FirstEventClient
        suggestedName={suggestEventName(clan.name, ec?.c ?? 0)}
        first={(ec?.c ?? 0) === 0}
        creator={isCreatorSpace(clan)}
        friends={friends}
        offered={offered}
        discordReady={discordReady}
      />
    </>
  );
}
