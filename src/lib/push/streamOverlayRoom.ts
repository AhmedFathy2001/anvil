// The streamer overlay's room on the push server (push/server.ts, ?streamOverlay=<key>): every OBS
// browser source of one streamer (lib/streamTools) listens in a room keyed by their user id, and a
// NOTIFY { k: 'stream-overlay', u } (lib/streamTools/db nudgeOverlay) sends each a nudge, on which it
// fetches its server-side summary. The socket carries no data: a stolen key learns only WHEN the
// streamer's overlay moved, which the overlay itself shows on their stream.
//
// Loaded by the push server under Node's type stripping: imports nothing, no enums.

export const STREAM_OVERLAY_NUDGE = '{"t":"nudge"}';

/** The user id a NOTIFY payload nudges, or null when it is not a stream-overlay notice. */
export function parseStreamOverlayNotice(payload: string): number | null {
  if (!payload.startsWith('{"k":"stream-overlay"')) return null;
  try {
    const u = (JSON.parse(payload) as { u?: unknown }).u;
    return Number.isInteger(u) && (u as number) > 0 ? (u as number) : null;
  } catch {
    return null;
  }
}

export class StreamOverlayRooms {
  readonly rooms = new Map<number, Set<(m: string) => void>>();

  /** Into this streamer's room; the function returned takes it out again. */
  join(userId: number, send: (m: string) => void): () => void {
    let room = this.rooms.get(userId);
    if (!room) this.rooms.set(userId, (room = new Set()));
    room.add(send);
    return () => {
      const r = this.rooms.get(userId);
      if (!r) return;
      r.delete(send);
      if (!r.size) this.rooms.delete(userId);
    };
  }

  /** Every overlay of this streamer: fetch again. Returns how many were told. */
  nudge(userId: number): number {
    const room = this.rooms.get(userId);
    if (!room) return 0;
    for (const send of room) send(STREAM_OVERLAY_NUDGE);
    return room.size;
  }

  get size(): number {
    let n = 0;
    for (const r of this.rooms.values()) n += r.size;
    return n;
  }
}
