// /thanks and /split, and the "Got my split" button (lib/clanPoints, lib/clanPointsDb, lib/clanSplitsDb).
// /split takes no picture, so every typed split also waits for a moderator (lib/splitDropCheck): its
// post carries staff-only Approve / Reject buttons.
//
// Both write, so both answer only in the clan's own server (never a foreign server answering for the
// invoker's clan), and only for someone whose Discord is linked to a character on this roster. A
// thanks and a split are posted in the channel, for everyone to see; refusals are private.

import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, clanSplits, users } from '@/db/schema';
import { normalizeRsn } from '@/lib/auth';
import { gpText, parseGp, shareOf } from '@/lib/clanPoints';
import { giveThanks, loadPointsConfig } from '@/lib/clanPointsDb';
import { confirmShare, decideSplit, recordManualSplit, type SplitRefusal, type StaffDecision } from '@/lib/clanSplitsDb';
import { clanGrant } from '@/lib/clanGrants';
import { holdsModeratorTier } from '@/lib/clanRoles';
import { staffLetsCount } from '@/lib/splitDropCheck';
import { getClanContext, resolveInvoker, type ClanContext } from '@/lib/discordContext';
import { BUTTON_STYLE, COMPONENT_TYPE, CALLBACK_TYPE, invokerId, textReply, type Interaction, type InteractionResponse } from '@/lib/discordInteractions';
import { rateLimitByKey } from '@/lib/rate-limit';
import { rosterClanSeat } from '@/lib/seatScope';

export const THANKS_COMMAND = 'thanks';
export const SPLIT_COMMAND = 'split';
export const SPLIT_WITH_OPTIONS = ['with', 'with2', 'with3', 'with4', 'with5'] as const;

const SPLIT_PREFIX = 'sp:';
const APPROVE_PREFIX = 'spok:';
const REJECT_PREFIX = 'spno:';

/** The button under a posted split. */
export function splitButtonId(splitId: number): string {
  return `${SPLIT_PREFIX}${splitId}`;
}

/** The staff-only buttons under a split with no screenshot. */
export function splitStaffButtonId(splitId: number, decision: StaffDecision): string {
  return `${decision === 'approved' ? APPROVE_PREFIX : REJECT_PREFIX}${splitId}`;
}

const idAfter = (id: string, prefix: string): number | null => {
  if (!id.startsWith(prefix)) return null;
  const n = Number(id.slice(prefix.length));
  return Number.isInteger(n) && n > 0 ? n : null;
};

export function parseSplitButtonId(id: string): number | null {
  return idAfter(id, SPLIT_PREFIX);
}

export function parseSplitStaffButtonId(id: string): { splitId: number; decision: StaffDecision } | null {
  const ok = idAfter(id, APPROVE_PREFIX);
  if (ok != null) return { splitId: ok, decision: 'approved' };
  const no = idAfter(id, REJECT_PREFIX);
  return no != null ? { splitId: no, decision: 'rejected' } : null;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Mentions and markdown out of a line members typed, so a reason can't ping @everyone or break the post. */
function plain(s: string, max: number): string {
  return s.replace(/[@`*_~|>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

async function seatByRsn(clanId: number, rsn: string): Promise<{ id: number; rsn: string } | null> {
  const key = normalizeRsn(rsn);
  if (!key) return null;
  const [s] = await db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.rsnNormalized, key), rosterClanSeat()))
    .limit(1);
  return s ?? null;
}

/** Writes only in the clan's own server. */
async function ownServer(interaction: Interaction, clan: ClanContext): Promise<boolean> {
  const own = await getClanContext(interaction.guild_id ?? null);
  return own?.clanId === clan.clanId;
}

const THANKS_WHY: Record<string, string> = {
  off: 'This clan doesn’t use /thanks.',
  not_member: 'Only clan members can thank people. Guests can be thanked, though.',
  no_target: 'Nobody by that name is in the clan.',
  self: 'You can’t thank yourself or your own other characters.',
  used_up: 'You’ve used all your thanks this week. They come back on Monday.',
  same_person: 'You’ve already thanked them this week.',
};

const SPLIT_WHY: Record<SplitRefusal, string> = {
  gone: 'That drop is gone.',
  nobody: 'Name at least one person you split with.',
  too_many: 'That’s more people than a split can have.',
  self: 'You can’t split with your own other characters.',
  not_here: 'Everyone in a split has to be in the clan.',
  too_small: 'That’s under the smallest drop this clan counts as a split.',
  too_big: 'That’s more than any drop in the game is worth.',
};

/** /thanks who:<rsn> [reason] */
async function thanks(interaction: Interaction, clan: ClanContext, options: Record<string, unknown>): Promise<InteractionResponse> {
  const me = invokerId(interaction);
  const identity = me ? await resolveInvoker(me, clan.clanId) : null;
  if (!identity?.memberIds.length) return textReply('Link your Discord to your character on the Anvil site first, so Anvil knows who is saying thanks.');
  const target = await seatByRsn(clan.clanId, str(options.who));
  if (!target) return textReply(THANKS_WHY.no_target);
  const reason = plain(str(options.reason), 200) || null;
  const r = await giveThanks(clan.clanId, identity.memberIds, target.id, reason, identity.userId);
  if (!r.ok) return textReply(THANKS_WHY[r.why] ?? 'That didn’t work.');
  const giver = identity.rsn ?? 'Someone';
  const left = r.left > 0 ? `${r.left} thank${r.left === 1 ? '' : 's'} left this week` : 'no thanks left this week';
  return {
    type: CALLBACK_TYPE.CHANNEL_MESSAGE,
    data: {
      content: `**${giver}** thanked **${r.targetRsn}**${reason ? `: “${reason}”` : ''}. +${r.points} clan points.\n-# ${giver} has ${left}.`,
      allowed_mentions: { parse: [] },
    },
  };
}

/** /split item:<name> value:<gp> with:<rsn> [with2..with5] */
async function split(interaction: Interaction, clan: ClanContext, options: Record<string, unknown>): Promise<InteractionResponse> {
  const cfg = await loadPointsConfig(clan.clanId);
  if (!cfg.on || !cfg.splits.on) return textReply('This clan doesn’t track splits.');
  const me = invokerId(interaction);
  const identity = me ? await resolveInvoker(me, clan.clanId) : null;
  if (!identity?.memberIds.length) return textReply('Link your Discord to your character on the Anvil site first, so Anvil knows whose drop it was.');
  // A few a minute is plenty for real drops; more is someone farming.
  const limit = await rateLimitByKey('discord-split', me ?? 'x', { limit: 10, windowMs: 60 * 60_000 });
  if (!limit.ok) return textReply('That’s a lot of splits. Try again in a while.');
  const value = parseGp(options.value);
  if (value == null || value <= 0) return textReply('Give the value like 350m, 1.2b or 75k.');
  const item = plain(str(options.item), 80);
  if (!item) return textReply('Say what the drop was.');
  const names = [...new Set(SPLIT_WITH_OPTIONS.map((k) => str(options[k])).filter(Boolean))];
  const seats: { id: number; rsn: string }[] = [];
  for (const n of names) {
    const s = await seatByRsn(clan.clanId, n);
    if (!s) return textReply(`${plain(n, 40)} isn’t in the clan.`);
    seats.push(s);
  }
  // The drop is the invoker's main character here.
  const [dropper] = await db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clan.clanId), isNull(clanRoster.leftAt), rosterClanSeat(), eq(clanRoster.accountId, identity.primaryAccountId ?? -1)))
    .limit(1);
  const dropperSeat = dropper ?? { id: identity.memberIds[0], rsn: identity.rsn ?? 'Someone' };
  const r = await recordManualSplit(clan.clanId, dropperSeat.id, item, value, seats.map((s) => s.id), identity.memberIds);
  if (!r.ok) return textReply(SPLIT_WHY[r.why]);
  const each = shareOf(value, r.people);
  return {
    type: CALLBACK_TYPE.CHANNEL_MESSAGE,
    data: {
      content:
        `**${dropperSeat.rsn}** split **${item}** (${gpText(value)}) with ${seats.map((s) => `**${s.rsn}**`).join(', ')}: ${gpText(each)} each.\n` +
        `-# Got yours? Press the button so it counts. Waiting for staff (no screenshot): a moderator approves it too.`,
      allowed_mentions: { parse: [] },
      components: [
        {
          type: COMPONENT_TYPE.ACTION_ROW,
          components: [
            { type: COMPONENT_TYPE.BUTTON, style: BUTTON_STYLE.PRIMARY, label: 'Got my split', custom_id: splitButtonId(r.id) },
            { type: COMPONENT_TYPE.BUTTON, style: BUTTON_STYLE.SUCCESS, label: 'Approve (staff)', custom_id: splitStaffButtonId(r.id, 'approved') },
            { type: COMPONENT_TYPE.BUTTON, style: BUTTON_STYLE.SECONDARY, label: 'Reject (staff)', custom_id: splitStaffButtonId(r.id, 'rejected') },
          ],
        },
      ],
    },
  };
}

/** /thanks or /split. Null for any other command. */
export async function handlePointsCommand(interaction: Interaction, clan: ClanContext, name: string, options: Record<string, unknown>): Promise<InteractionResponse | null> {
  if (name !== THANKS_COMMAND && name !== SPLIT_COMMAND) return null;
  if (!(await ownServer(interaction, clan))) return textReply('Use this in your clan’s own server.');
  return name === THANKS_COMMAND ? thanks(interaction, clan, options) : split(interaction, clan, options);
}

/** A moderator's Approve / Reject under a split with no screenshot (the same staff as the site's points page). */
async function handleStaffButton(interaction: Interaction, clan: ClanContext, splitId: number, decision: StaffDecision): Promise<InteractionResponse> {
  if (!(await ownServer(interaction, clan))) return textReply('Use this in your clan’s own server.');
  const me = invokerId(interaction);
  const identity = me ? await resolveInvoker(me, clan.clanId) : null;
  if (!identity?.userId) return textReply('Only clan moderators can approve splits. Sign in on the Anvil site first.');
  if (!holdsModeratorTier(await clanGrant(clan.clanId, identity.userId))) return textReply('Only clan moderators can approve splits.');
  const [u] = await db.select({ playerId: users.playerId }).from(users).where(eq(users.id, identity.userId)).limit(1);
  const r = await decideSplit(clan.clanId, splitId, decision, { userId: identity.userId, playerId: u?.playerId ?? null });
  if (!r.ok) return textReply(r.why === 'own' ? 'You’re in this split. Another moderator checks it.' : 'That split isn’t waiting for staff any more.');
  return textReply(decision === 'approved' ? 'Approved. It counts for everyone who confirms their share.' : 'Rejected. It won’t count.');
}

/** "Got my split", or a moderator's Approve / Reject. Null when the button isn't one. */
export async function handleSplitButton(interaction: Interaction, clan: ClanContext): Promise<InteractionResponse | null> {
  const customId = interaction.data?.custom_id ?? '';
  const staff = parseSplitStaffButtonId(customId);
  if (staff) return handleStaffButton(interaction, clan, staff.splitId, staff.decision);
  const splitId = parseSplitButtonId(customId);
  if (splitId == null) return null;
  if (!(await ownServer(interaction, clan))) return textReply('Use this in your clan’s own server.');
  const me = invokerId(interaction);
  const identity = me ? await resolveInvoker(me, clan.clanId) : null;
  if (!identity?.memberIds.length) return textReply('Link your Discord to your character on the Anvil site first.');
  const ok = await confirmShare(clan.clanId, splitId, identity.memberIds);
  if (!ok) return textReply('There’s no share of this split waiting for you. It may be confirmed already.');
  const [row] = await db.select({ staffCheck: clanSplits.staffCheck }).from(clanSplits).where(eq(clanSplits.id, splitId)).limit(1);
  return textReply(
    staffLetsCount(row?.staffCheck) ? 'Thanks, your share counts now.' : 'Thanks. Waiting for staff (no screenshot): it counts once a moderator approves it.',
  );
}
