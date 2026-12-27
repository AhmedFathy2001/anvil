'use client';

import { useState, type ReactNode } from 'react';

/** A picture that may be gone from storage by now: `fallback` once it fails, never a broken image. */
export default function OrInitial({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{fallback}</>;
  return (
    <span
      className="contents"
      onErrorCapture={() => setFailed(true)}
      // It can fail before React is listening, so ask the element once too.
      ref={(el) => {
        const img = el?.querySelector('img');
        if (img?.complete && img.currentSrc && img.naturalWidth === 0) setFailed(true);
      }}
    >
      {children}
    </span>
  );
}
