// Anvil Reel's push messages (push/server.ts → ViewHub.deliverReel). Shared by the site and the push
// server, so it imports nothing from '@/'.
//
// A Reel socket's ticket names the one character it records (PushScope.reel, an account id), and it
// hears only messages for that character:
//   {"t":"clips","clips":[{key,saveAt,token,label,replay,back}],"replays":[{key,saveAt,label,replay,back}]}
//     the same orders a moments reply carries: save OBS's buffer at saveAt and upload under token (null:
//     keep it in the OBS folder), and send the scene replay of the `back` ms up to saveAt
//   {"t":"me"} the person's settings moved: read GET /api/reel/config again
//   {"t":"liveChat","lines":[[name,text,at]]} a viewer's line in the streamer's live chat, for Reel to show
//     in the game's chat box (on this computer only, never recorded); `at` epoch ms
//   {"t":"endLive","by":"streamer"|"staff"} the stream was ended on the site (lib/liveMod endStream): stop
//     live and say so in the chat box

/** NOTIFY payloads cap at 8000 bytes; a push's orders are a few hundred. Past this they're dropped. */
export const REEL_NOTICE_MAX = 7_500;

interface Orders {
  clips: unknown[];
  replays: unknown[];
}

/** The NOTIFY payload for a character's Reel, or null when there is nothing to send (or it is too big). */
export function reelNotice(accountId: number, orders: Orders): string | null {
  if (!Number.isInteger(accountId) || (orders.clips.length === 0 && orders.replays.length === 0)) return null;
  const text = JSON.stringify({ k: 'reel', a: accountId, m: { t: 'clips', clips: orders.clips, replays: orders.replays } });
  return text.length <= REEL_NOTICE_MAX ? text : null;
}

/** A live chat line's body as sent to Reel: one line, no markup, at most this long. */
export const REEL_CHAT_MAX = 80;

/** No markup at all: tags out, then every lone `<` or `>` (an unclosed "<col=ff0000" would open one in the game's chat box). One line, capped. */
export function plainChat(s: string, max: number): string {
  return s.replace(/<[^>]*>/g, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** The NOTIFY payload for a viewer's live chat line, to the streamer's Reel; null when there is nothing to say. */
export function reelChatNotice(accountId: number, name: string, text: string, at: number): string | null {
  const body = plainChat(text, REEL_CHAT_MAX);
  const who = plainChat(name, 32);
  if (!Number.isInteger(accountId) || !body || !who) return null;
  return JSON.stringify({ k: 'reel', a: accountId, m: { t: 'liveChat', lines: [[who, body, at]] } });
}

/** The NOTIFY payload telling a character's Reel its live stream was ended on the site. */
export function reelEndNotice(accountId: number, by: 'streamer' | 'staff'): string | null {
  if (!Number.isInteger(accountId)) return null;
  return JSON.stringify({ k: 'reel', a: accountId, m: { t: 'endLive', by } });
}

const REEL_KINDS = ['clips', 'liveChat', 'endLive'];

/** {"k":"reel","a":accountId,"m":{...}} → who and what, or null. */
export function parseReel(payload: string): { accountId: number; m: Record<string, unknown> } | null {
  if (!payload.startsWith('{"k":"reel"')) return null;
  try {
    const p = JSON.parse(payload);
    if (p?.k !== 'reel' || !Number.isInteger(p.a) || !p.m || typeof p.m !== 'object' || !REEL_KINDS.includes(p.m.t)) return null;
    return { accountId: p.a, m: p.m };
  } catch {
    return null;
  }
}
