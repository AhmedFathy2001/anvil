// "Create and post to Discord": the new event's announcement, with a Join link button. Pure, so the
// tests read it; the send is lib/discord announceNewEvent (post type 'eventAnnounced').

import { clamp, EMBED_COLOR, field, LIMIT, type DiscordEmbed, type DiscordEmbedField } from '@/lib/discordEmbeds';

/** Staff can post an event's announcement once every 10 minutes (a second press is a repost, not a typo). */
export const ANNOUNCE_COOLDOWN_MS = 10 * 60_000;

export interface AnnounceInput {
  eventName: string;
  /** The kind in words ("Battleship", "Classic bingo"). */
  kindLabel: string;
  /** The event's page (apex, lib/eventLinks): the title links there. */
  pageUrl: string | null;
  /** Where Join goes: the sign-up page while the start is ahead, else the event page. */
  joinUrl: string | null;
  startIso: string | null;
  endIso: string | null;
  /** True when Join opens a sign-up form rather than the board. */
  signup: boolean;
}

function unix(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** Where Join should go, from the event's start: the sign-up while it's ahead, the page once it isn't. */
export function joinTarget(args: { pageUrl: string | null; startIso: string | null; nowMs: number; streamed: boolean }): { url: string | null; signup: boolean } {
  if (!args.pageUrl) return { url: null, signup: false };
  const start = args.startIso ? Date.parse(args.startIso) : NaN;
  // A streamed space's viewers join from the event page itself (lib/eventEntry), never a sign-up form.
  const signup = !args.streamed && Number.isFinite(start) && start > args.nowMs;
  return { url: signup ? `${args.pageUrl}/signup` : args.pageUrl, signup };
}

export function eventAnnouncementPayload(a: AnnounceInput): {
  embeds: DiscordEmbed[];
  components?: { type: 1; components: { type: 2; style: 5; label: string; url: string }[] }[];
} {
  const start = unix(a.startIso);
  const end = unix(a.endIso);
  const fields: DiscordEmbedField[] = [field('Type', a.kindLabel)];
  fields.push(field('Starts', start != null ? `<t:${start}:F>\n<t:${start}:R>` : 'Start time to be announced'));
  if (end != null) fields.push(field('Ends', `<t:${end}:F>`));
  const how = a.signup ? 'Press Join to sign up. Teams are set before the start.' : 'Press Join to open the event and take your spot.';
  const link = a.joinUrl ? `\n\n[Join ${a.eventName}](${a.joinUrl})` : '';
  const embed: DiscordEmbed = {
    author: { name: clamp(a.eventName, LIMIT.author), ...(a.pageUrl ? { url: a.pageUrl } : {}) },
    title: clamp(`📣 New event: ${a.eventName}`, LIMIT.title),
    description: clamp(`${how}${link}`, LIMIT.description),
    color: EMBED_COLOR.gold,
    fields,
    ...(a.pageUrl ? { url: a.pageUrl } : {}),
  };
  return {
    embeds: [embed],
    ...(a.joinUrl ? { components: [{ type: 1 as const, components: [{ type: 2 as const, style: 5 as const, label: 'Join', url: a.joinUrl }] }] } : {}),
  };
}
