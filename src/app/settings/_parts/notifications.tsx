import BetaTag from '@/components/BetaTag';
import { eq } from 'drizzle-orm';

import PersonalNote from '@/components/PersonalNote';
import { db } from '@/db';
import { users } from '@/db/schema';
import { anvilServerMember } from '@/lib/anvilDiscord';
import { operatorDiscordId } from '@/lib/welcomeDm';
import { SettingSwitch } from '../_client';
import { SettingsGroup, SettingsRow } from '../_ui';
import { settingsSession } from '@/app/settings/settingsSession';
import { recordingOn } from '@/lib/recordingSwitch';

// How Anvil itself reaches this person (lib/notices, lib/welcomeDm): the site bell's sound and DMs from
// Anvil's bot. Clan announcements are beside it (Posts & alerts → Discord posts); this is Anvil, not a clan.
export async function NotificationGroups() {
  const session = await settingsSession();
  // Go-live alerts are the recording module's (lib/recordingSwitch): left out while it is off for them.
  const recording = await recordingOn(session.userId);
  const me = await db.query.users.findFirst({
    where: eq(users.id, session.userId),
    columns: { noticeSound: true, anvilDms: true, discordId: true, liveAlerts: true },
  });
  const [inServer, contactId] = await Promise.all([anvilServerMember(me?.discordId).catch(() => null), operatorDiscordId().catch(() => null)]);

  return (
    <>
      <SettingsGroup title="On the site" id="notice-sound">
        <SettingsRow label="Play a sound" description="A short chime when a new notice arrives while Anvil is open in a tab.">
          <SettingSwitch url="/api/notices" method="POST" field="sound" extra={{ action: 'prefs' }} checked={!!me?.noticeSound} label="Play a sound for new notices" />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title="Discord"
        id="anvil-dms"
        note="Only important updates, never marketing. Every DM has a Stop button too. Discord only lets the bot DM you while you share a server with it."
      >
        <SettingsRow label="DM me important updates" description={me?.anvilDms === 'yes' ? 'On' : 'Off'}>
          <SettingSwitch url="/api/notices" method="POST" field="dms" extra={{ action: 'prefs' }} checked={me?.anvilDms === 'yes'} label="DM me important updates" />
        </SettingsRow>
      </SettingsGroup>

      {recording && (
      <SettingsGroup title="Live streams" id="live-alerts" tag={<BetaTag />} note="Follow someone from their stream on Anvil. Each stream's page has a bell to turn one person's alerts off.">
        <SettingsRow label="Tell me when people I follow go live" description="A notice here on Anvil, and a DM from Anvil's bot when it can reach you. At most once every 6 hours per person.">
          <SettingSwitch url="/api/live/alerts" method="POST" field="on" checked={me?.liveAlerts !== false} label="Tell me when people I follow go live" />
        </SettingsRow>
      </SettingsGroup>
      )}

      <PersonalNote contactId={contactId} joinBack={inServer ? null : '/settings/posts#notifications'} className="mt-6">
        Stuck on something, or want to tell me what&rsquo;s missing? Discord is the quickest way to reach me.
      </PersonalNote>
    </>
  );
}
