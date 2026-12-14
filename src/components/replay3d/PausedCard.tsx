/**
 * What viewers see while the streamer is logged out or hopping worlds (Anvil Reel's pause ticks): the last
 * picture stays, dimmed under this card. The stream is still live and picks up here when they are back.
 * Nothing of the login screen or the account is ever sent (the tick carries only the marker).
 */
export default function PausedCard({ why }: { why: 'out' | 'hop' }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-brown-dark/75 text-center backdrop-blur-[2px]" role="status" aria-live="polite" data-testid="live-paused">
      <div className="h-5 w-1 bg-gold" aria-hidden />
      <p className="text-2xl font-bold tracking-wide text-gold">{why === 'hop' ? 'Hopping worlds' : 'Logged out, back soon'}</p>
      <p className="max-w-xs text-sm text-white/60">{why === 'hop' ? 'The game comes back here in a moment.' : 'The stream is still on. The game comes back here when they log in.'}</p>
    </div>
  );
}
