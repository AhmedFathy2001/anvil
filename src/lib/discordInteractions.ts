// Discord Interactions — the INBOUND half of the bot.
//
// Everything else under lib/discord* talks TO Discord (post a message, make a channel, sync a role).
// This is the one path where Discord talks to US: a member types `/bingo board` in the clan's server
// and Discord POSTs the interaction to an endpoint we register on the application.
//
// Why HTTP interactions and not a gateway bot:
//   - A gateway bot is a persistent WebSocket process. Anvil runs one container PER CLAN, so a
//     gateway would mean N connections to Discord (or a new always-on daemon that then has to fan
//     back into every clan). An HTTP endpoint is just another route in the app that already exists.
//   - Reading `!bingo` out of ordinary chat needs the MESSAGE CONTENT privileged intent, which
//     Discord gates behind review once an app passes 100 servers — and "read every message" is the
//     exact pattern slash commands were introduced to replace. Slash commands need no intent at all.
//
// This module owns the PROTOCOL only — signature verification, payload types, response shapes.
// What the commands actually answer lives in lib/discordCommands.ts.
//
// SECURITY: Discord signs every request with Ed25519 over (timestamp + rawBody). An endpoint that
// skips verification is world-writable — anyone can POST a fake interaction claiming to be any user
// in any guild. Verification is NOT optional and must run against the RAW body bytes, before any
// JSON parsing. Discord also probes a newly-saved endpoint URL with deliberately-invalid signatures
// and refuses to accept the URL unless those get a 401.

import { stampEmbeds } from '@/lib/discordEmbeds';

/** Interaction payload types Discord sends (docs: Interaction Object → Interaction Type). */
export const INTERACTION_TYPE = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  AUTOCOMPLETE: 4,
  MODAL_SUBMIT: 5,
} as const;

/** Response types we use (docs: Interaction Response Object → Callback Type). */
export const CALLBACK_TYPE = {
  PONG: 1,
  CHANNEL_MESSAGE: 4,
  /** "Anvil is thinking…" — buys 15 minutes to PATCH the real answer in. */
  DEFERRED_CHANNEL_MESSAGE: 5,
  /** A component's answer that rewrites the message it sits on (a menu pick, a view button). */
  UPDATE_MESSAGE: 7,
  /** Suggestions for the option the member is typing (docs: Autocomplete). */
  AUTOCOMPLETE_RESULT: 8,
  /** Open the app's Activity for the person who pressed (lib/discordActivity). */
  LAUNCH_ACTIVITY: 12,
} as const;

/** Message flags. EPHEMERAL = only the person who ran the command sees it. */
export const MESSAGE_FLAGS = { EPHEMERAL: 1 << 6 } as const;

/** Component types (docs: Message Components). A button must sit inside an action row. */
export const COMPONENT_TYPE = { ACTION_ROW: 1, BUTTON: 2, STRING_SELECT: 3 } as const;

/** Button styles. SECONDARY is the grey one — a share button shouldn't shout. */
export const BUTTON_STYLE = { PRIMARY: 1, SECONDARY: 2, SUCCESS: 3 } as const;

/** Option types we declare (docs: Application Command Option Type). */
export const OPTION_TYPE = {
  SUB_COMMAND: 1,
  STRING: 3,
  INTEGER: 4,
  BOOLEAN: 5,
  USER: 6,
  /** A file the member uploads with the command (/split's screenshot). Its details arrive in data.resolved. */
  ATTACHMENT: 11,
} as const;

/** An uploaded file, as Discord resolves an ATTACHMENT option (docs: Resolved Data → attachments). */
export interface ResolvedAttachment {
  id: string;
  filename?: string;
  content_type?: string;
  size?: number;
  url?: string;
}

export interface InteractionOption {
  name: string;
  type: number;
  value?: string | number | boolean;
  options?: InteractionOption[];
  /** Set on the one option Discord is currently completing, in an AUTOCOMPLETE interaction. */
  focused?: boolean;
}

export interface InteractionUser {
  id: string;
  username?: string;
  global_name?: string | null;
}

/**
 * The subset of the interaction payload the commands read. Discord sends a great deal more; typing
 * only what we use keeps the handler honest about what it depends on.
 *
 * `member` is present for guild interactions and `user` for DMs — never both. The invoking Discord
 * user id is the whole authentication story for a command: Discord vouched for it, and
 * `users.discord_id` is already Anvil's identity column, so a member who has never opened the
 * website still resolves to their roster row.
 */
export interface Interaction {
  id: string;
  type: number;
  application_id: string;
  token: string;
  guild_id?: string;
  channel_id?: string;
  /** Where it was run: 0 a server, 1 a DM with the bot, 2 any other DM or group DM. */
  context?: number;
  /** `roles`: the member's role ids, as Discord sent them with this interaction. */
  member?: { user: InteractionUser; nick?: string | null; roles?: string[] };
  user?: InteractionUser;
  /** The invoking member's own client language, e.g. `da`, `pt-BR`. Absent on some payloads. */
  locale?: string;
  /** The server's configured language. What a message the whole channel reads should speak. */
  guild_locale?: string;
  data?: {
    id: string;
    name?: string;
    options?: InteractionOption[];
    /** Present on MESSAGE_COMPONENT: the id we put on the button when we sent it. */
    custom_id?: string;
    component_type?: number;
    /** Present on a STRING_SELECT pick: the chosen option values. */
    values?: string[];
    /** Files an ATTACHMENT option names, keyed by the id the option's value carries. */
    resolved?: { attachments?: Record<string, ResolvedAttachment> };
  };
}

/** The invoking Discord user id, wherever Discord put it. */
export function invokerId(interaction: Interaction): string | null {
  return interaction.member?.user?.id ?? interaction.user?.id ?? null;
}

/** Every name they go by in the server: nickname first, then their own. */
export function invokerNames(interaction: Interaction): string[] {
  const user = interaction.member?.user ?? interaction.user;
  return [interaction.member?.nick, user?.global_name, user?.username].filter((n): n is string => !!n);
}

/** Their best display name, for embed prose. */
export function invokerName(interaction: Interaction): string {
  const user = interaction.member?.user ?? interaction.user;
  return interaction.member?.nick || user?.global_name || user?.username || 'you';
}

/**
 * Flatten `/bingo team name:Reds` into { sub: 'team', options: { name: 'Reds' } }.
 *
 * Every Anvil command is one top-level command with subcommands, so the shape is always
 * data.options[0] = the subcommand, whose own options are the arguments.
 */
export function readSubcommand(interaction: Interaction): {
  sub: string | null;
  options: Record<string, string | number | boolean>;
} {
  const top = interaction.data?.options?.[0];
  if (!top || top.type !== OPTION_TYPE.SUB_COMMAND) {
    // A command declared with no subcommands — read its arguments directly.
    const options: Record<string, string | number | boolean> = {};
    for (const o of interaction.data?.options ?? []) if (o.value !== undefined) options[o.name] = o.value;
    return { sub: null, options };
  }
  const options: Record<string, string | number | boolean> = {};
  for (const o of top.options ?? []) if (o.value !== undefined) options[o.name] = o.value;
  return { sub: top.name, options };
}

/**
 * On an AUTOCOMPLETE interaction, the option Discord is completing (marked `focused`), the value the
 * member has typed so far, and the sibling options already filled in — so an `account` suggester can
 * read a `member` option, say. Recurses one subcommand level, the deepest Anvil goes.
 */
export function readFocusedOption(interaction: Interaction): {
  command: string;
  sub: string | null;
  name: string;
  value: string;
  siblings: Record<string, string | number | boolean>;
} | null {
  const top = interaction.data?.options ?? [];
  let opts = top;
  let sub: string | null = null;
  if (top[0]?.type === OPTION_TYPE.SUB_COMMAND) {
    sub = top[0].name;
    opts = top[0].options ?? [];
  }
  const focused = opts.find((o) => o.focused);
  if (!focused) return null;
  const siblings: Record<string, string | number | boolean> = {};
  for (const o of opts) if (!o.focused && o.value !== undefined) siblings[o.name] = o.value;
  return {
    command: interaction.data?.name ?? '',
    sub,
    name: focused.name,
    value: focused.value === undefined ? '' : String(focused.value),
    siblings,
  };
}

/** True in a DM with the bot itself: only they and the bot are there, so nothing needs hiding or sharing. */
export function isBotDm(interaction: Interaction): boolean {
  return !interaction.guild_id && interaction.context !== 2;
}

/** Up to 25 type-ahead suggestions for the focused option. Names and values are capped at 100. */
export function autocompleteReply(choices: { name: string; value: string }[]): InteractionResponse {
  return {
    type: CALLBACK_TYPE.AUTOCOMPLETE_RESULT,
    data: { choices: choices.slice(0, 25).map((c) => ({ name: c.name.slice(0, 100), value: c.value.slice(0, 100) })) },
  };
}

// ── Signature verification ──────────────────────────────────────────────────────────────────────

const hexCache = new Map<string, CryptoKey>();

// Views are allocated over an explicit ArrayBuffer so they satisfy WebCrypto's BufferSource: a
// plain `new Uint8Array(n)` is typed over ArrayBufferLike, which TS won't accept there.
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** UTF-8 bytes over a plain ArrayBuffer — same BufferSource reason as above. */
function utf8(value: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(value);
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}

/**
 * Import (and cache) an application's `verify_key` — the hex Ed25519 public key from the Discord
 * developer portal, also returned by GET /applications/@me so no admin ever has to type it.
 */
async function importVerifyKey(publicKeyHex: string): Promise<CryptoKey | null> {
  const cached = hexCache.get(publicKeyHex);
  if (cached) return cached;
  const raw = hexToBytes(publicKeyHex.trim());
  if (!raw || raw.length !== 32) return null;
  try {
    const key = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
    hexCache.set(publicKeyHex, key);
    return key;
  } catch {
    return null;
  }
}

/**
 * Verify Discord's Ed25519 signature over (timestamp + rawBody).
 *
 * `rawBody` must be the exact bytes Discord sent — re-serializing the parsed JSON changes key order
 * and whitespace and will never verify. Returns false (never throws) on any malformed input, so a
 * caller can answer 401 uniformly.
 */
export async function verifyDiscordSignature(opts: {
  publicKeyHex: string;
  signature: string | null;
  timestamp: string | null;
  rawBody: string;
  /** Injected by tests; defaults to the clock. */
  nowMs?: number;
}): Promise<boolean> {
  const { publicKeyHex, signature, timestamp, rawBody } = opts;
  if (!signature || !timestamp) return false;
  // The signature covers the timestamp but nothing made the timestamp mean anything, so a captured
  // interaction verified forever and could be replayed at will. Five minutes either way absorbs clock
  // skew; Discord delivers within seconds.
  const sentSec = Number(timestamp);
  if (!Number.isFinite(sentSec)) return false;
  if (Math.abs((opts.nowMs ?? Date.now()) / 1000 - sentSec) > 300) return false;
  const sig = hexToBytes(signature.trim());
  if (!sig || sig.length !== 64) return false;
  const key = await importVerifyKey(publicKeyHex);
  if (!key) return false;
  try {
    return await crypto.subtle.verify('Ed25519', key, sig, utf8(timestamp + rawBody));
  } catch {
    return false;
  }
}

// ── Response builders ───────────────────────────────────────────────────────────────────────────

export interface ActionRow {
  type: number;
  components: {
    type: number;
    /** Buttons only. */
    style?: number;
    label?: string;
    custom_id: string;
    emoji?: { id?: string; name: string };
    /** STRING_SELECT only. */
    placeholder?: string;
    options?: { label: string; value: string; description?: string; default?: boolean; emoji?: { id?: string; name: string } }[];
    min_values?: number;
    max_values?: number;
  }[];
}

export interface InteractionResponse {
  type: number;
  data?: {
    content?: string;
    embeds?: unknown[];
    flags?: number;
    components?: ActionRow[];
    /** AUTOCOMPLETE_RESULT only: the suggestions shown as the member types. */
    choices?: { name: string; value: string }[];
    allowed_mentions?: { parse: string[] };
  };
}

/**
 * The one-button row that turns a private answer into a channel post.
 *
 * Discord has no valueless command option — every option carries a value, which is why the old
 * `share: true` existed and why nobody used it. A button is the only shape where "share" is one
 * click, and it has the side benefit of being visible: people who never knew the option existed
 * can see the button.
 *
 * `customId` must round-trip enough to rebuild the answer (see lib/discordCommands) and Discord
 * caps it at 100 characters.
 */
export function shareRow(label: string, customId: string): ActionRow {
  return {
    type: COMPONENT_TYPE.ACTION_ROW,
    components: [
      {
        type: COMPONENT_TYPE.BUTTON,
        style: BUTTON_STYLE.SECONDARY,
        label,
        custom_id: customId.slice(0, 100),
        emoji: { name: '\u{1F4E2}' },
      },
    ],
  };
}

/** The mandatory reply to Discord's PING (both the endpoint-URL check and periodic health probes). */
export function pong(): InteractionResponse {
  return { type: CALLBACK_TYPE.PONG };
}

/**
 * An embed reply, and the choke point where the Anvil footer is stamped — same contract as
 * sendToWebhook / sendBotMessage in lib/discord, so a command's answer is branded like every other
 * Anvil post without any builder remembering to do it.
 *
 * Ephemeral by default: a `/bingo me` answer is for the person who asked, and a bot
 * that dumps a leaderboard into general every time someone is curious gets muted. Commands opt into
 * a public post explicitly.
 */
export function embedReply(
  embeds: unknown[],
  opts: { ephemeral?: boolean; components?: ActionRow[] } = {},
): InteractionResponse {
  return {
    type: CALLBACK_TYPE.CHANNEL_MESSAGE,
    data: {
      ...stampEmbeds({ embeds, flags: opts.ephemeral === false ? undefined : MESSAGE_FLAGS.EPHEMERAL }),
      ...(opts.components ? { components: opts.components } : {}),
    },
  };
}

/** A plain-text reply — used for errors, where an embed would be ceremony around one sentence. */
export function textReply(content: string, opts: { ephemeral?: boolean } = {}): InteractionResponse {
  return {
    type: CALLBACK_TYPE.CHANNEL_MESSAGE,
    data: { content, flags: opts.ephemeral === false ? undefined : MESSAGE_FLAGS.EPHEMERAL },
  };
}

/** "Anvil is thinking…" — the 3-second ack when the real answer needs longer. */
export function deferred(opts: { ephemeral?: boolean } = {}): InteractionResponse {
  return {
    type: CALLBACK_TYPE.DEFERRED_CHANNEL_MESSAGE,
    data: { flags: opts.ephemeral === false ? undefined : MESSAGE_FLAGS.EPHEMERAL },
  };
}

/**
 * Replace a deferred placeholder with the real answer. Valid for 15 minutes after the interaction
 * and needs no bot token — the interaction token IS the credential.
 */
export async function editDeferred(
  applicationId: string,
  interactionToken: string,
  body: Omit<NonNullable<InteractionResponse['data']>, 'flags' | 'choices'>,
): Promise<boolean> {
  const res = await fetch(
    `https://discord.com/api/v10/webhooks/${applicationId}/${interactionToken}/messages/@original`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    },
  ).catch(() => null);
  return !!res?.ok;
}

/** Discord drops an interaction unanswered after 3 seconds; this leaves room for the network. */
const ANSWER_WITHIN_MS = 1_800;

/**
 * Answer now when the answer is ready in time, else "thinking…" and the real answer edited in after.
 * `later` is Next's `after` in the app, so the work outlives the response.
 */
export async function answerInTime(
  interaction: Interaction,
  answer: Promise<InteractionResponse>,
  opts: { ephemeral: boolean; failed: string; later: (task: () => Promise<void>) => void; withinMs?: number },
): Promise<InteractionResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), opts.withinMs ?? ANSWER_WITHIN_MS);
  });
  const quick = await Promise.race([answer, slow]).finally(() => clearTimeout(timer));
  if (quick) return quick;
  opts.later(async () => {
    const res = await answer.catch((): InteractionResponse => textReply(opts.failed));
    const { flags: _flags, choices: _choices, ...body } = res.data ?? {};
    await editDeferred(interaction.application_id, interaction.token, body);
  });
  return deferred({ ephemeral: opts.ephemeral });
}
