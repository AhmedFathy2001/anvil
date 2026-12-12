// What chat shows on a stream and in a recording, by kind (the person's "What chat shows on stream"
// switches on /settings). Pure: no database. Anvil Reel leaves out what is switched off before it
// uploads; the server applies the same switches again (lib/liveStream, lib/replaySession and the
// replay routes), so an older or altered plugin can't show more.

import type { LiveVisibility } from '@/lib/liveStreamRules';

export const CHAT_KINDS = ['public', 'clan', 'friends', 'gim', 'private', 'trade', 'game'] as const;
export type ChatKind = (typeof CHAT_KINDS)[number];
export type ChatShow = Record<ChatKind, boolean>;
/** What the person switched themselves; a kind left out follows the default for where it shows. */
export type ChatChoices = Partial<ChatShow>;

export const CHAT_KIND_LABELS: Record<ChatKind, string> = {
  public: 'Public chat',
  clan: 'Clan chat (guest clan too)',
  friends: 'Friends chat',
  gim: 'Group Ironman chat',
  private: 'Private messages',
  trade: 'Trade and duel requests',
  game: 'Game messages',
};

/**
 * A chat line's kind from its ChatMessageType number (RuneLite's ids). -1 is Group Ironman chat and
 * notices (and UNKNOWN, which RuneLite also numbers -1): counted as Group Ironman, so it follows the
 * stricter switch. Anything not listed is a game message.
 */
export function chatKindOf(type: unknown): ChatKind {
  switch (type) {
    case 1: // MODCHAT
    case 2: // PUBLICCHAT
    case 90: // AUTOTYPER
    case 91: // MODAUTOTYPER
      return 'public';
    case 41: // CLAN_CHAT
    case 43: // CLAN_MESSAGE
    case 44: // CLAN_GUEST_CHAT
    case 46: // CLAN_GUEST_MESSAGE
    case 109: // CLAN_CREATION_INVITATION
    case 110: // CHALREQ_CLANCHAT
      return 'clan';
    case 9: // FRIENDSCHAT
    case 11: // FRIENDSCHATNOTIFICATION
    case 104: // CHALREQ_FRIENDSCHAT
      return 'friends';
    case -1: // CLAN_GIM_CHAT, CLAN_GIM_MESSAGE
    case 111: // CLAN_GIM_FORM_GROUP
    case 112: // CLAN_GIM_GROUP_WITH
      return 'gim';
    case 3: // PRIVATECHAT
    case 5: // LOGINLOGOUTNOTIFICATION (a friend logging in or out)
    case 6: // PRIVATECHATOUT
    case 7: // MODPRIVATECHAT
      return 'private';
    case 101: // TRADEREQ
    case 102: // TRADE
    case 103: // CHALREQ_TRADE
      return 'trade';
    default:
      return 'game';
  }
}

/** Where chat shows: a live stream by who may watch it, or a recording (clips and sessions). */
export type ChatPlace = LiveVisibility | 'rec';

const all = (on: boolean): ChatShow => ({ public: on, clan: on, friends: on, gim: on, private: on, trade: on, game: on });

/**
 * The defaults. A public stream: public chat, trade requests and game messages. A clan or link stream:
 * clan chat too. A recording: everything but private messages. Private messages are off everywhere
 * until the person turns them on.
 */
export function chatDefaults(place: ChatPlace): ChatShow {
  if (place === 'rec') return { ...all(true), private: false };
  return { ...all(false), public: true, trade: true, game: true, clan: place !== 'public' };
}

/** The switches as they stand for a place: the person's own choice, else the default there. */
export function chatShown(choices: ChatChoices, place: ChatPlace): ChatShow {
  const d = chatDefaults(place);
  const out = { ...d };
  for (const k of CHAT_KINDS) if (typeof choices[k] === 'boolean') out[k] = choices[k] as boolean;
  return out;
}

/** The kinds switched on, as a list (what Reel is sent). */
export const shownKinds = (show: ChatShow): ChatKind[] => CHAT_KINDS.filter((k) => show[k]);

/** Anything stored or sent → only real kinds with true/false. */
export function normalizeChatChoices(raw: unknown): ChatChoices {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: ChatChoices = {};
  for (const k of CHAT_KINDS) if (typeof o[k] === 'boolean') out[k] = o[k] as boolean;
  return out;
}

/**
 * Frames' chat lines (each frame's HUD `chat`, and in-between changes' too) without the kinds switched
 * off, in place. Returns whether anything went.
 */
export function filterChatKinds(frames: unknown[], show: ChatShow): boolean {
  let changed = false;
  const strip = (u: Record<string, unknown>) => {
    if (!Array.isArray(u.chat)) return;
    const kept = (u.chat as unknown[]).filter((l) => !Array.isArray(l) || show[chatKindOf(l[0])]);
    if (kept.length !== u.chat.length) {
      u.chat = kept;
      changed = true;
    }
  };
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const u = f[5];
    if (!u || typeof u !== 'object' || Array.isArray(u)) continue;
    const d = u as Record<string, unknown>;
    strip(d);
    if (Array.isArray(d.wf))
      for (const e of d.wf as unknown[]) {
        const c = Array.isArray(e) ? e[1] : null;
        if (c && typeof c === 'object' && !Array.isArray(c)) strip(c as Record<string, unknown>);
      }
  }
  return changed;
}
