// How a plugin upload is refused while the recording module is off for its person (lib/recordingSwitch):
// in the one way each kind makes Anvil Reel back off quietly, never with a retry storm or lost files.
//
//   - A backlog chunk (X-Replay-Backlog: 1, recorded earlier on the player's PC): 429 with "today" in the
//     error. Reel keeps the file and asks again in an hour (ReelPlugin.uploadNext); a 409 would make it
//     delete the recording.
//   - Anything else (a live batch, a session chunk, a clip's replay, an asset): 409 { error: 'recording_off' }.
//     Reel retries only 502 to 504, so it is dropped, and its next config read (recording: false) stops the
//     recorder that made it.

import { NextResponse } from 'next/server';

import { RECORDING_OFF } from '@/lib/recordingSwitchRules';

/** Reel asks again after this long (and an older plugin reads Retry-After). */
export const RECORDING_BACKLOG_RETRY_S = 3600;

export function recordingPluginRefusal(request: Request): NextResponse {
  if (request.headers.get('x-replay-backlog') === '1') {
    return NextResponse.json(
      { error: `${RECORDING_OFF}: recording isn't open on Anvil today`, recording: false },
      { status: 429, headers: { 'Retry-After': String(RECORDING_BACKLOG_RETRY_S), 'Cache-Control': 'no-store' } },
    );
  }
  return NextResponse.json({ error: RECORDING_OFF, recording: false }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
}
