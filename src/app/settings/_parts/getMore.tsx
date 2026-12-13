import ClanLink from '@/components/ClanLink';
import { verifyUser } from '@/lib/auth';
import { reelSeen } from '@/lib/discover';
import { recordingOn } from '@/lib/recordingSwitch';

import { Pill, SettingsBlock, SettingsGroup, SettingsRow } from '../_ui';
import DiscoverSwitch from './DiscoverSwitch';

const REEL_FEATURES: { label: string; body: string }[] = [
  { label: 'Replays', body: 'Records your sessions and raids as scene replays you watch on Anvil. Light on your connection, and no video files on your computer.' },
  { label: 'Live without OBS', body: 'Streams your game to Anvil for anyone, your clan only, or people with the link, with a delay if you want one.' },
  { label: 'OBS clips', body: 'Saves the last few seconds from OBS when a pet or a big drop lands, and posts it to Discord.' },
  { label: 'Moments', body: 'Your pets, drops and levels are marked in your replays, so you can jump straight to them and share them.' },
];

const STEPS = [
  'In RuneLite, open Configuration (the wrench), then Plugin Hub.',
  'Search Anvil Reel and press Install.',
  'Open the Anvil Reel panel and press Sign in with Discord.',
  'Pick what it records and clips here on Anvil, in Settings, Posts & alerts, Clips. Nothing to paste into the plugin.',
];

/**
 * "Get more from Anvil": Anvil Reel, Anvil's second RuneLite plugin, and how to install it; then the
 * Discover tips switch for the Anvil panel (lib/discover). Whether Reel is signed in is what the site
 * has seen (a Reel sign-in, a recording, a stream), never read from the Anvil plugin. The Reel group is
 * left out while recording is off for the person (lib/recordingSwitch); the tips switch stays.
 */
export async function GetMoreGroups() {
  const session = await verifyUser().catch(() => null);
  const recording = await recordingOn(session?.userId ?? null);
  const hasReel = recording && session?.userId ? await reelSeen(session.userId).catch(() => false) : false;
  return (
    <>
      {recording && (
      <SettingsGroup
        title="Anvil Reel"
        id="get-more-reel"
        note={
          <>
            More in the{' '}
            <ClanLink href="/guide/clips" className="text-gold hover:text-gold-light">
              clips guide
            </ClanLink>
            . Your recordings, clips and streams are on{' '}
            <ClanLink href="/replays" className="text-gold hover:text-gold-light">
              Your replays
            </ClanLink>
            , and who is streaming now is on{' '}
            <ClanLink href="/live" className="text-gold hover:text-gold-light">
              Live
            </ClanLink>
            .
          </>
        }
      >
        <SettingsRow
          label="Anvil Reel"
          description="A second RuneLite plugin from Anvil for replays, live streams and clips. It signs in to the same Anvil account."
        >
          {hasReel ? <Pill tone="green">Signed in</Pill> : <Pill>Not set up yet</Pill>}
        </SettingsRow>
        {REEL_FEATURES.map((f) => (
          <SettingsRow key={f.label} label={f.label} description={f.body} />
        ))}
        {!hasReel && (
          <SettingsBlock>
            <div className="text-[14px] font-medium">Install it</div>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-text-muted">
              {STEPS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </SettingsBlock>
        )}
      </SettingsGroup>
      )}

      <SettingsGroup title="Tips in the Anvil panel" id="get-more-tips">
        <DiscoverSwitch recording={recording} />
      </SettingsGroup>
    </>
  );
}
