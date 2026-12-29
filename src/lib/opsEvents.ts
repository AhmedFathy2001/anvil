// The operator's alarm for the things that are not failures.
//
// `sendOpsWebhook` existed and had exactly one caller: the hourly error digest. So the operator
// channel answered "what broke?" and nothing else — which means the two moments that actually decide
// whether this is a business, somebody signing up and somebody standing up a clan, happened in
// total silence. A clan created on a Saturday night sat unverified until its owner gave up, and the
// first anyone knew was the absence of a clan.
//
// NOTIFICATION IS NOT THE SAME AS RECORDING. Every one of these facts was already in the database —
// `users.created_at`, `clan_audit_log.clan_created`, `clan_details.ingame_name_verified_at` — and could be
// read by anybody who thought to go and look. The point of a channel is that nobody has to think to.
//
// THREE RULES, and they are what stop an ops channel becoming noise nobody reads:
//
//   1. Fire-and-forget, always. A clan is created inside a transaction; a Discord outage must never
//      be able to fail it, or to slow it down while a webhook times out.
//   2. Every embed carries the way to ACT on it — the operator page, the owner's Discord profile,
//      their email. A notification that makes you go and find the person has moved the work rather
//      than done it.
//   3. Nothing fires when ANVIL_OPS_WEBHOOK_URL is unset, which is every self-hosted instance. A
//      self-hoster has no leads to lose and no channel to lose them in.

import { maskEmail } from '@/lib/maskEmail';
import { apexDomain } from '@/lib/apexHost';
import { EMBED_COLOR } from '@/lib/discordEmbeds';
import { log } from '@/lib/logger';
import { sendOpsWebhook, type OpsEmbed } from '@/lib/opsWebhook';
import { clanBasePath } from '@/lib/clanScopedPaths';

/** Whoever the notification is about, as much of them as we happen to know. */
export interface OpsPerson {
  displayName: string | null;
  discordId: string | null;
  discordUsername: string | null;
  email: string | null;
}

function apexUrl(path: string): string {
  return `https://${apexDomain()}${path}`;
}

/**
 * The person, written so the operator can reach them without a second lookup.
 *
 * The Discord PROFILE link is the useful half and the one that was nowhere: `discord.com/users/<id>`
 * opens a DM-able profile, and the id is the thing we always have (a username can be changed; the
 * snowflake cannot). Only a MASKED email rides alongside (lib/maskEmail): this channel is read by
 * several people, so it says whether the person has an inbox, not what it is. The full address is on
 * the staff clan page.
 */
function describePerson(p: OpsPerson): string {
  const lines: string[] = [];
  const name = p.displayName || p.discordUsername || 'Unknown';
  lines.push(p.discordId ? `[${name}](https://discord.com/users/${p.discordId})` : name);
  if (p.discordUsername && p.discordUsername !== name) lines.push(`\`@${p.discordUsername}\``);
  lines.push(p.email ? `\`${maskEmail(p.email)}\`` : '_no email on their Discord account_');
  return lines.join('\n');
}

/** Post without making the caller wait, and without letting a webhook failure reach them. */
function fire(embed: OpsEmbed, what: string): void {
  void sendOpsWebhook(embed).catch((err) => log.warn('ops-events.failed', { what }, err));
}

/**
 * Somebody made a clan.
 *
 * THE LEAD, and the one worth interrupting for. A brand-new clan is unverified by definition —
 * verification needs an in-game roster push from an owner-ranked account, which cannot have happened
 * in the seconds since — so this says so plainly rather than reporting it as a problem. What it is
 * for is the clock: the operator now knows to look, and the daily digest will keep asking until
 * somebody does.
 */
export function notifyClanCreated(input: {
  clanId: number;
  slug: string;
  name: string;
  inGameName: string | null;
  /** A creator space (lib/creatorSpaces): no in-game clan, so nothing to verify. */
  creator?: boolean;
  owner: OpsPerson;
}): void {
  fire(
    {
      title: `${input.creator ? 'New creator space' : 'New clan'}: ${input.name}`,
      description: `[Operator page](${apexUrl(`/staff/clans/${input.clanId}`)}) · [Their site](${apexUrl(clanBasePath({ slug: input.slug, kind: input.creator ? 'creator' : 'clan' }))})`,
      color: EMBED_COLOR.green,
      fields: [
        { name: 'Owner', value: describePerson(input.owner), inline: false },
        { name: 'In game', value: input.inGameName ? `\`${input.inGameName}\`` : '_not given_', inline: true },
        { name: 'Address', value: `\`${clanBasePath({ slug: input.slug, kind: input.creator ? 'creator' : 'clan' })}\``, inline: true },
      ],
      footer: { text: input.creator ? 'Creator space — no in-game clan to verify' : 'Unverified until somebody pushes a roster from in game' },
    },
    'clan-created',
  );
}

/**
 * WHY THERE IS NO notifyPersonSignedUp.
 *
 * There was one, briefly, and it was wrong. A first sign-in has nothing to act on — no character,
 * no clan, nothing to say — so an instant post asked somebody to look at a thing they could do
 * nothing about, and DMing a stranger who has just pressed a button reads as surveillance rather
 * than welcome. The volume is the other half: one post per sign-in buries the clan notifications
 * under any kind of launch, and the clan ones are the posts worth interrupting for.
 *
 * The number is still worth seeing, so it moved to where somebody already reads: the daily digest
 * leads with yesterday's sign-ups, clans and linked characters, and names the people who signed up
 * over a day ago and still hold no seat and no character — the ones who actually got stuck. See
 * lib/leadsDigest.
 */
