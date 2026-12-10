import { requireClan } from '@/lib/clanContext';
import { getClanFeatures } from '@/lib/clanFeatures';
import { listBotChannels } from '@/lib/discord-broadcast';
import { configuredOrigin } from '@/lib/request-origin';
import GuideLink from '@/components/GuideLink';
import DiscordSettings from './DiscordSettings';
import ClanSettingsHeader from '../clan/ClanSettingsHeader';
import { rosterLinkCounts } from '@/lib/discord-roles';
import { isCreatorSpace } from '@/lib/creatorSpaces';

export const dynamic = 'force-dynamic';

export default async function AdminDiscordPage() {
  const clan = await requireClan();
  // Fetch the bot's channel list once, server-side, and pass it to every WebhookField so the channel
  // pickers don't each fire their own request. `botEnabled` is false with no bot token.
  const [{ enabled: botEnabled, channels }, features] = await Promise.all([
    listBotChannels(clan.id),
    getClanFeatures(clan.id),
  ]);
  const creator = isCreatorSpace(clan);
  // Members role sync cannot reach by Discord id, for the notice beside the nickname-matching switch.
  // Counts from the roster only (no Discord call). A creator space has no roster to sync.
  // `unconfirmed`: stored Discord links whose source nobody recorded, shown in the same notice.
  const linkCounts = creator ? { notLinked: 0, unconfirmed: 0 } : await rosterLinkCounts(clan.id);
  return (
    <div className="max-w-3xl">
      <ClanSettingsHeader />
      <p className="-mt-4 mb-6">
        <GuideLink href="/guide/discord">Discord guide</GuideLink>
      </p>
      <DiscordSettings
        channels={channels}
        botEnabled={botEnabled}
        funMessagesOn={features.on('funMessages')}
        clanHallOn={features.on('clanHall')}
        siteUrl={configuredOrigin() ?? ''}
        creator={creator}
        notLinkedForRoles={linkCounts.notLinked}
        unconfirmedLinks={linkCounts.unconfirmed}
      />
    </div>
  );
}
