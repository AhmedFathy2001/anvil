// Battleship "Remind in Discord" (admin, before the start): one post in the event's channel that
// pings whoever places each fleet still not down, with a link to the board. Pure, so the tests read it;
// the send lives in the battleship route.

import type { DiscordEmbed } from '@/lib/discordEmbeds';

/** Staff can send one reminder per event every 10 minutes. */
export const REMIND_COOLDOWN_MS = 10 * 60_000;

/** How long until another reminder may go out (0 = now). */
export function remindWaitMs(lastAtMs: number | null, nowMs: number): number {
  if (lastAtMs == null || !Number.isFinite(lastAtMs)) return 0;
  return Math.max(0, lastAtMs + REMIND_COOLDOWN_MS - nowMs);
}

/** "4 minutes" for the cooldown message, rounded up so it never says 0. */
export function waitWords(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return m === 1 ? '1 minute' : `${m} minutes`;
}

export interface RemindTeam {
  name: string;
  /** The captain's Discord user id, when the team has a captain with a linked Discord. */
  captainDiscordId: string | null;
  /** The team's own role in the host's server (lib/discord-teams), for a team with no captain. */
  roleId: string | null;
}

const SNOWFLAKE = /^\d{5,25}$/;

/** Who a team's line pings: its captain, else its team role, else nobody (the name still shows). */
function mentionOf(t: RemindTeam): { text: string; user?: string; role?: string } {
  if (t.captainDiscordId && SNOWFLAKE.test(t.captainDiscordId)) return { text: `<@${t.captainDiscordId}>`, user: t.captainDiscordId };
  if (t.roleId && SNOWFLAKE.test(t.roleId)) return { text: `<@&${t.roleId}>`, role: t.roleId };
  return { text: '' };
}

/**
 * The reminder post. `content` carries the pings (Discord only notifies from content, never an
 * embed), and allowed_mentions names exactly those users and roles, nothing else.
 */
export function battleshipReminderPayload(args: {
  eventName: string;
  teams: RemindTeam[];
  boardUrl: string | null;
  startIso: string | null;
}): {
  content?: string;
  embeds: DiscordEmbed[];
  allowed_mentions: { parse: never[]; users: string[]; roles: string[] };
} {
  const users: string[] = [];
  const roles: string[] = [];
  const lines = args.teams.map((t) => {
    const m = mentionOf(t);
    if (m.user && !users.includes(m.user)) users.push(m.user);
    if (m.role && !roles.includes(m.role)) roles.push(m.role);
    return m.text ? `**${t.name}**: ${m.text}` : `**${t.name}**`;
  });
  const startMs = args.startIso ? Date.parse(args.startIso) : NaN;
  const when = Number.isFinite(startMs) ? `Fleets lock when the event starts, <t:${Math.floor(startMs / 1000)}:R>.` : 'Fleets lock when the event starts.';
  const n = args.teams.length;
  const description = [
    `${n === 1 ? 'This team has' : `These ${n} teams have`} not placed ${n === 1 ? 'its fleet' : 'their fleets'} yet:`,
    '',
    ...lines,
    '',
    `${when} Any fleet not placed by then goes down at random.`,
    ...(args.boardUrl ? ['', `[Place your fleet on the board](${args.boardUrl})`] : []),
  ].join('\n');
  const pings = [...users.map((u) => `<@${u}>`), ...roles.map((r) => `<@&${r}>`)];
  return {
    ...(pings.length ? { content: `${pings.join(' ')} your fleet is not placed yet.` } : {}),
    embeds: [{
      author: { name: args.eventName.slice(0, 250) },
      title: 'Place your fleet',
      description: description.slice(0, 3900),
      color: 0x3f8fc4,
      ...(args.boardUrl ? { url: args.boardUrl } : {}),
    }],
    allowed_mentions: { parse: [], users, roles },
  };
}
