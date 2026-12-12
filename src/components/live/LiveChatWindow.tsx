'use client';

import LiveRail from './LiveRail';

/** The pop-out chat window: the rail's chat alone, filling the window. */
export default function LiveChatWindow({ streamKey }: { streamKey: string }) {
  return (
    <div className="fixed inset-0 z-40 bg-brown-dark" data-testid="live-chat-window">
      <LiveRail streamKey={streamKey} moments={[]} newestMs={0} popout />
    </div>
  );
}
