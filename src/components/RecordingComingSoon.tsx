import ClanLink from '@/components/ClanLink';

/**
 * What /live and /replays show while the recording module is off (lib/recordingSwitch): it is coming,
 * not broken. Every other page of the module is a plain 404 meanwhile.
 */
export default function RecordingComingSoon({ title }: { title: string }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-16 text-center" data-testid="recording-coming-soon">
      <h1 className="display display-lg text-[clamp(1.7rem,4vw,2.2rem)] font-semibold">{title}</h1>
      <p className="mx-auto mt-3 max-w-[52ch] text-text-muted">
        Replays and live streams are coming soon to Anvil. We&rsquo;re testing them now and will open them up shortly.
      </p>
      <ClanLink href="/" className="mt-6 inline-block text-sm text-gold hover:underline">
        Back to Anvil
      </ClanLink>
    </div>
  );
}
