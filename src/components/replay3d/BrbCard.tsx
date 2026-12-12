/**
 * What viewers see while the streamer has hidden the stream (the plugin's hide hotkey, LIVE box > Hide,
 * or the panel's Hide screen): nothing of the game, only this card over the whole view.
 */
export default function BrbCard() {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-brown-dark text-center" role="status" aria-live="polite">
      <div className="h-5 w-1 bg-gold" aria-hidden />
      <p className="text-2xl font-bold tracking-wide text-gold">Be right back</p>
      <p className="max-w-xs text-sm text-white/60">The player hid their screen for a moment. The game comes back here when they return.</p>
    </div>
  );
}
