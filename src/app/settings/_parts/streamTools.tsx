import { eq } from 'drizzle-orm';

import BetaTag from '@/components/BetaTag';
import CopyLinkButton from '@/components/CopyLinkButton';
import { db } from '@/db';
import { userTwitchLinks } from '@/db/schema';
import { kickConfigured } from '@/lib/kick';
import { kickChannelFor, streamToolsFor } from '@/lib/streamTools/db';
import { OVERLAY_LAYERS, OVERLAY_LAYER_HINTS, OVERLAY_LAYER_LABELS } from '@/lib/streamTools/rules';
import { twitchExtConfig } from '@/lib/streamTools/twitchExt';
import { twitchConfigured } from '@/lib/twitch';
import { settingsSession } from '@/app/settings/settingsSession';

import { ActionButton, SettingSwitch } from '../_client';
import { Pill, SettingsBlock, SettingsGroup, SettingsRow } from '../_ui';

const API = '/api/stream-tools';

/**
 * Your stream tools (canvas boards C2a to C2c), on Account under Streaming accounts: the OBS overlay
 * link and its layers, chat commands per platform, and the Twitch panel. Part of the recording module:
 * the page leaves this out while it is off for the person (app/settings/account).
 */
export async function StreamToolsGroups() {
  const session = await settingsSession();
  const [tools, twitch, kick] = await Promise.all([
    streamToolsFor(session.userId),
    db.query.userTwitchLinks.findFirst({ where: eq(userTwitchLinks.userId, session.userId), columns: { twitchLogin: true } }),
    kickChannelFor(session.userId),
  ]);
  const path = tools.overlayKey ? `/overlay/stream/${tools.overlayKey}` : null;
  const twitchReady = twitchConfigured();
  const extReady = twitchExtConfig() !== null;
  const kickReady = kickConfigured();
  const notConfigured = <Pill>Not configured</Pill>;
  const linkTwitchFirst = (
    <a href="#streaming" className="text-[13px] text-gold hover:text-gold-light">
      Link Twitch first →
    </a>
  );

  return (
    <>
      <SettingsGroup
        title="OBS overlay"
        id="stream-overlay"
        tag={<BetaTag />}
        note="In OBS: Sources, add a Browser source, paste the link, width 1920, height 1080. Add ?layers=board (or splits, ticker, drop) to a copy of the link to place one layer on its own."
      >
        {path ? (
          <SettingsBlock>
            <p className="text-[14px] font-medium">Your overlay link</p>
            <p className="mt-0.5 text-[12.5px] text-text-muted">
              Your own stats, as they happen: it is part of your video, so there is no delay. Anyone with the link sees what it shows, so keep it out of chat.
            </p>
            <code className="mt-3 block break-all rounded-lg border border-card-border bg-tile-bg px-3 py-2 font-mono text-[12.5px] text-text-muted">
              {path.replace(tools.overlayKey!, '•'.repeat(12))}
            </code>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <CopyLinkButton path={path} label="Copy link" />
              <ActionButton
                url={API}
                body={{ action: 'rotate' }}
                confirm={{ title: 'Make a new link?', body: 'The old link stops working at once. Paste the new one into OBS.', confirmLabel: 'New link' }}
              >
                New link
              </ActionButton>
              <ActionButton
                url={API}
                body={{ action: 'remove' }}
                tone="danger"
                confirm={{ title: 'Turn the overlay off?', body: 'The link stops working. You can make a new one any time.', confirmLabel: 'Turn off' }}
              >
                Turn off
              </ActionButton>
            </div>
          </SettingsBlock>
        ) : (
          <SettingsRow label="Overlay link" description="A transparent browser source for OBS that shows your board, kills, fight times and drops on any platform.">
            <ActionButton url={API} body={{ action: 'rotate' }}>
              Make a link
            </ActionButton>
          </SettingsRow>
        )}
        {OVERLAY_LAYERS.map((l) => (
          <SettingsRow key={l} label={OVERLAY_LAYER_LABELS[l]} description={OVERLAY_LAYER_HINTS[l]}>
            <SettingSwitch url={API} field="on" extra={{ layer: l }} checked={tools.layers[l]} label={`Show ${OVERLAY_LAYER_LABELS[l]} on the overlay`} />
          </SettingsRow>
        ))}
      </SettingsGroup>

      <SettingsGroup
        title="Chat commands"
        id="stream-commands"
        tag={<BetaTag />}
        note="Anvil answers !stats, !board, !pb and !anvil in your own chat, once per command every 15 seconds at most, and nothing else. Stats in chat wait for your Anvil stream delay."
      >
        <SettingsRow
          label="Twitch"
          description={
            !twitchReady
              ? 'Twitch isn’t set up on this server.'
              : twitch
                ? (
                    <>
                      The Anvil bot answers in <b className="text-foreground">twitch.tv/{twitch.twitchLogin}</b>.
                    </>
                  )
                : 'Link your Twitch account under Streaming accounts, so Anvil knows the channel is yours.'
          }
        >
          {!twitchReady ? notConfigured : twitch ? <SettingSwitch url={API} field="twitchBot" checked={tools.twitchBot} label="Answer chat commands on Twitch" /> : linkTwitchFirst}
        </SettingsRow>
        <SettingsRow
          label="Kick"
          description={
            !kickReady
              ? 'Kick isn’t set up on this server.'
              : kick
                ? (
                    <>
                      Answers in <b className="text-foreground">kick.com/{kick.slug}</b>, through the connection on your streaming space.
                    </>
                  )
                : 'Connect your Kick channel to your streaming space first (your space’s Admin, Space settings, Kick channel).'
          }
        >
          {!kickReady ? notConfigured : kick ? <SettingSwitch url={API} field="kickBot" checked={tools.kickBot} label="Answer chat commands on Kick" /> : <Pill>Not connected</Pill>}
        </SettingsRow>
        <SettingsRow label="YouTube" description="Not planned: YouTube needs app verification. Your OBS overlay works on YouTube, since it is part of your video.">
          <Pill>Not available</Pill>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title="Twitch panel"
        id="stream-panel"
        tag={<BetaTag />}
        note="Add the Anvil extension from your Twitch dashboard (Extensions) and put it in a panel slot under your video."
      >
        <SettingsRow
          label="Show my stats in the Anvil panel"
          description={
            !extReady
              ? 'The Anvil Twitch extension isn’t set up on this server.'
              : twitch
                ? 'Your stats and board under your Twitch video, held to your Anvil stream delay.'
                : 'Link your Twitch account under Streaming accounts first.'
          }
        >
          {!extReady ? notConfigured : twitch ? <SettingSwitch url={API} field="twitchPanel" checked={tools.twitchPanel} label="Show my stats in the Twitch panel" /> : linkTwitchFirst}
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
