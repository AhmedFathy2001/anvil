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
import { eventStage } from '@/lib/eventStage';
import FinalHourButton from '@/components/FinalHourButton';
import { Section } from './EventDiscordClient';

export const dynamic = 'force-dynamic';

/**
 * Everything this event does in Discord, in one place: what Anvil made in the clan's server right now
 * (and the fixes for it), what posts where (on top of the clan's
 * defaults), the event's team channels and roles, an event server for co-hosted boards, and extra
 * channels that get a copy. The event chat and the in-game drops feed are on Settings › Chat.
 */
export default async function EventDiscordPage({ params }: { params: Promise<{ eventId: string }> }) {
  const id = idParam((await params).eventId);
  const event = await requireEventForPage(id);
  const creator = isCreatorSpace(await requireClan());
  const [eventTeams, cohosts] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, id)),
    db.select({ id: eventCohosts.id }).from(eventCohosts).where(and(eq(eventCohosts.eventId, id), eq(eventCohosts.status, 'accepted'))),
  ]);

  const cohosted = !creator && cohosts.length > 0;
  // Where the teams of a co-hosted event talk leads its page; any other event has it (and only once it
  // was ever set up) in the fold. A creator space never co-hosts (lib/coHost coHostKindRefusal).
  const server = (
    <div id="event-discord-server" className="scroll-mt-24">
      <EventDiscordServerPanel eventId={id} />
    </div>
  );

  // The page leads with the few answers most hosts need (EventDiscordClient); everything else Anvil
  // does in Discord for this event sits in its one Advanced fold, unchanged.
  const advanced = (
    <>
      {/* Ids are the settings search's anchors (lib/adminSettingsIndex); HashReveal opens the fold. */}
      <div id="event-discord-now" className="scroll-mt-24">
        <EventDiscordInventory eventId={id} />
      </div>
      {!creator && !cohosted && server}
      <div id="event-discord-extra" className="scroll-mt-24">
        <EventWebhooksPanel eventId={id} teams={eventTeams} />
      </div>
    </>
  );

  return (
    <div className="space-y-8">
      {cohosted && server}
      <div id="event-discord-posts" className="scroll-mt-24">
        <EventDiscordClient eventId={id} hasCohosts={cohosted} advanced={advanced} />
      </div>
      {/* The countdown post belongs with the rest of what this event says in Discord. Home keeps it as
          a shortcut once the board is ready; here it is always reachable until the start. */}
      {eventStage(event) === 'build' && !!event.startDate && (
        <Section title="Before the start">
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 min-w-[16rem] text-sm text-text-muted">
              A live countdown to the start in each clan&rsquo;s bingo channel, and a ping for every team in its own channel. Send it once, close to the start.
            </p>
            <FinalHourButton eventId={id} />
          </div>
        </Section>
      )}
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
