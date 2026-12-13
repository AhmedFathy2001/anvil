import { notFound } from 'next/navigation';

import { requirePlatformPage } from '@/lib/platformAccess';
import { recordingSwitch } from '@/lib/recordingSwitch';
import { RECORDING_SWITCH_LABEL } from '@/lib/recordingSwitchRules';
import RecordingSwitchForm from './RecordingSwitchForm';

export const dynamic = 'force-dynamic';

/**
 * The recording module's switch (lib/recordingSwitch): replays, the studio, replay clips, live streams
 * and their voice, Anvil Reel's routes and the OBS setup page, all at once. Read by every operator,
 * changed by root only; each change is in the operator log.
 */
export default async function StaffRecordingPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const state = await recordingSwitch(true);
  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gold">
        <span className="h-6 w-1 rounded-full bg-gold" />
        {RECORDING_SWITCH_LABEL}
      </h1>
      <p className="mb-6 text-sm text-text-muted">
        Replays and recordings, the studio, replay clips, live streams with their voice, Anvil Reel and the OBS setup page. Off, players
        don&rsquo;t see any of it: the pages are gone or say it&rsquo;s coming soon, the menus leave it out, and Anvil Reel says recording
        isn&rsquo;t open yet and stops uploading. Platform staff and the people listed below keep all of it, to test it here.
      </p>
      <RecordingSwitchForm initial={state} canWrite={actor.role === 'root'} />
    </div>
  );
}
