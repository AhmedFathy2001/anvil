import { discordIdOfUser, nickClansFor } from '@/lib/nickKeepDb';
import { SettingSwitch } from '../_client';
import { SettingsGroup, SettingsRow } from '../_ui';
import { settingsSession } from '@/app/settings/settingsSession';

/** Per clan whose bot sets nicknames: let it set yours to your character names, or keep your own. */
export async function DiscordNickGroups() {
  const session = await settingsSession();
  const discordId = session.playerId != null ? await discordIdOfUser(session.userId) : null;
  const clans = discordId && session.playerId != null ? await nickClansFor(session.playerId, discordId) : [];
  if (clans.length === 0) return null;
  return (
    <SettingsGroup title="Discord nickname" id="discord-nickname" note="Your main character always comes first.">
      {clans.map((c) => (
        <SettingsRow
          key={c.clanId}
          label={`Let ${c.name} set my nickname`}
          description={
            c.allowed
              ? 'Your nickname in their server becomes your character names. Off keeps a nickname of your own.'
              : 'This clan sets everyone’s nickname to their character names.'
          }
        >
          {c.allowed && (
            <SettingSwitch url="/api/profile/discord-nick" field="sync" extra={{ clanId: c.clanId }} checked={!c.keeping} label={`Let ${c.name} set my nickname`} />
          )}
        </SettingsRow>
      ))}
    </SettingsGroup>
  );
}
