'use client';

import { useEffect, useState } from 'react';
import { btn } from '@/components/boardGen/parts';
import { keepBoard } from '@/lib/boardGen/code';

/** The board waits a week, through a sign-up or a new clan. The New event form reads it, and clears it once used. */
export function KeepBoard({ code }: { code: string }) {
  useEffect(() => {
    keepBoard(code);
  }, [code]);
  return null;
}

export function CopyForStaff({ path }: { path: string }) {
  const [said, setSaid] = useState('Copy link');
  return (
    <button
      type="button"
      className={`${btn} shrink-0`}
      onClick={() => navigator.clipboard.writeText(window.location.origin + path).then(() => setSaid('Copied'), () => setSaid('Could not copy'))}
    >
      {said}
    </button>
  );
}
