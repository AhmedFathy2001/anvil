'use client';

import { useState, type ReactNode } from 'react';
import { useRevealTarget } from '@/components/HashReveal';
import SettingsCard from './SettingsCard';

/**
 * A setting most events leave alone, as one line: its name, what it is set to now, and Change. Change
 * (or a link to it: the settings search, #id) puts the full panel in its place, which then stays, so an
 * unsaved edit is never folded away. What it is set to is always readable without opening it.
 */
export default function OneLineSetting({ id, title, value, children }: { id: string; title: string; value: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useRevealTarget((target) => {
    if (target === id) setOpen(true);
  });
  return (
    <div id={id} className="scroll-mt-28 rounded-xl">
      {open ? (
        children
      ) : (
        <SettingsCard title={title} flush>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2">
            <span className="min-w-0 text-sm text-foreground/90" suppressHydrationWarning>
              {value}
            </span>
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label={`Change ${title.toLowerCase()}`}
              className="inline-flex min-h-10 items-center rounded-lg px-2 text-sm font-medium text-gold hover:underline sm:min-h-8"
            >
              Change
            </button>
          </div>
        </SettingsCard>
      )}
    </div>
  );
}
