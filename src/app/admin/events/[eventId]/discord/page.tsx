import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { eventCohosts, teams } from '@/db/schema';
import EventDiscordServerPanel from '@/components/EventDiscordServerPanel';
import { requireEventForPage } from '@/lib/eventScope';
import EventWebhooksPanel from '../teams/EventWebhooksPanel';
import EventDiscordClient from './EventDiscordClient';
import EventDiscordInventory from './EventDiscordInventory';
import ClanLink from '@/components/ClanLink';
import { tabHref } from '@/lib/eventSettingsTabs';
import { requireClan } from '@/lib/clanContext';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

/**
 * Everything this event does in Discord, in one place: what Anvil made in the clan's server right now
 * (and the fixes for it), what posts where (on top of the clan's
 * defaults), the event's team channels and roles, an event server for co-hosted boards, and extra
 * channels that get a copy. The event chat and the in-game drops feed are on Settings › Chat.
 */
export default async function EventDiscordPage({ params }: { params: Promise<{ eventId: string }> }) {
  const id = idParam((await params).eventId);
  await requireEventForPage(id);
  const creator = isCreatorSpace(await requireClan());
  const [eventTeams, cohosts] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, id)),
    db.select({ id: eventCohosts.id }).from(eventCohosts).where(and(eq(eventCohosts.eventId, id), eq(eventCohosts.status, 'accepted'))),
  ]);

  // The page leads with the few answers most hosts need (EventDiscordClient); everything else Anvil
  // does in Discord for this event sits in its one Advanced fold, unchanged.
  const advanced = (
    <>
      {/* Ids are the settings search's anchors (lib/adminSettingsIndex); HashReveal opens the fold. */}
      <div id="event-discord-now" className="scroll-mt-24">
        <EventDiscordInventory eventId={id} />
      </div>
      {/* A creator space never co-hosts (lib/coHost coHostKindRefusal): no co-host posts, no joint server. */}
      {!creator && (
        <div id="event-discord-server" className="scroll-mt-24">
          <EventDiscordServerPanel eventId={id} />
        </div>
      )}
      <div id="event-discord-extra" className="scroll-mt-24">
        <EventWebhooksPanel eventId={id} teams={eventTeams} />
      </div>
    </>
  );

  return (
    <div className="space-y-8">
      <div id="event-discord-posts" className="scroll-mt-24">
        <EventDiscordClient eventId={id} hasCohosts={!creator && cohosts.length > 0} advanced={advanced} />
      </div>
      {/* The event chat and drops feed moved to Settings › Chat; old #event-chat links land here. */}
      <p id="event-chat" className="scroll-mt-24 text-sm text-text-muted">
        Chat settings moved to the{' '}
        <ClanLink href={tabHref(id, 'chat')} className="text-gold hover:underline">
          Chat tab in this event&rsquo;s settings
        </ClanLink>
        .
      </p>
    </div>
  );
}
