'use client';

import { useNextStream } from '@/components/live/useNextStream';

/** The offline page (/live/<name>): the streamer going live shows here by itself (useNextStream). Draws nothing. */
export default function NextStreamWatch({ name }: { name: string }) {
  useNextStream(name, null, true);
  return null;
}
