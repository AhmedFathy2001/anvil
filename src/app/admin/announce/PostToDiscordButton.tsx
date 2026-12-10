'use client';

import { useEffect, useState } from 'react';

import DialogFrame from '@/components/DialogFrame';
import AnnounceClient from './AnnounceClient';

/**
 * "Post to Discord" as a button (it was a page of its own): the bot's message form in a dialog.
 * `startOpen` opens it on arrival, which is where the old /admin/announce address now lands.
 */
export default function PostToDiscordButton({ startOpen = false }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- open once on arrival from the old page's address
    if (startOpen) setOpen(true);
  }, [startOpen]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-card-border bg-card-bg px-3 py-2 text-sm font-semibold text-foreground hover:border-gold/50 hover:text-gold"
      >
        Post to Discord
      </button>
      {open && (
        <DialogFrame
          dirty={false}
          onClose={() => setOpen(false)}
          ariaLabel="Post to Discord"
          overlayClassName="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm"
          panelClassName="my-8 w-full max-w-3xl rounded-xl border border-card-border bg-card-bg p-5"
        >
          {(close) => (
            <>
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold">Post to Discord</h2>
                  <p className="mt-1 text-sm text-text-muted">
                    A message to any channel, as the bot. Long messages like rules are split for you, and it can go as an
                    embed and ping a role.
                  </p>
                </div>
                <button type="button" onClick={close} aria-label="Close" className="text-text-muted hover:text-foreground">
                  ✕
                </button>
              </div>
              <AnnounceClient />
            </>
          )}
        </DialogFrame>
      )}
    </>
  );
}
