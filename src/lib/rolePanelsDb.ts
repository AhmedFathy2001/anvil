// Role panels, the parts that touch the database and Discord (pure half: lib/rolePanels).

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { channelInGuild } from '@/lib/discord-broadcast';
import { anvilManagedRoleIds, discordRest, fetchGuildRoles, getBotCredentials, type DiscordRole } from '@/lib/discord-roles';
import { resolveInvoker } from '@/lib/discordContext';
import { invokerId, textReply, type Interaction, type InteractionResponse } from '@/lib/discordInteractions';
import { isSafeAutomatedRole } from '@/lib/discordRoleSafety';
import { log } from '@/lib/logger';
import {
  clickReply,
  panelMessage,
  parsePanelCustomId,
  parseRolePanels,
  planClick,
  ROLE_PANELS_KEY,
  type RolePanel,
} from '@/lib/rolePanels';
import { getSetting, setSetting } from '@/lib/settings';
import { stampEmbeds } from '@/lib/discordEmbeds';

export async function loadPanels(clanId: number): Promise<RolePanel[]> {
  return parseRolePanels(await getSetting(clanId, ROLE_PANELS_KEY));
}

export async function savePanels(clanId: number, panels: RolePanel[]): Promise<void> {
  await setSetting(clanId, ROLE_PANELS_KEY, JSON.stringify(panels));
}

/**
 * Why a set of panels can't be saved, or null. Every role must be one the bot may hand out safely
 * (no admin or moderator powers, not another bot's) and must not be one role sync already manages,
 * or a sync would take back what a member picked.
 */
export async function panelRoleProblem(clanId: number, panels: RolePanel[], guildRoles?: DiscordRole[]): Promise<string | null> {
  const picked = new Set(panels.flatMap((p) => p.items.map((i) => i.roleId)));
  if (picked.size === 0) return null;
  const roles = guildRoles ?? (await fetchGuildRoles(clanId));
  if (roles.length === 0) return 'Anvil can’t see your server’s roles. Check the bot is connected.';
  const byId = new Map(roles.map((r) => [r.id, r]));
  const managed = (await anvilManagedRoleIds(clanId, roles).catch(() => null)) ?? new Set<string>();
  for (const id of picked) {
    const role = byId.get(id);
    if (!role) return 'One of the roles no longer exists in your server. Pick it again.';
    if (role.name === '@everyone' || !isSafeAutomatedRole(role, '')) {
      return `${role.name} has powerful permissions, so Anvil won’t let members take it. Pick another.`;
    }
    if (managed.has(id)) {
      return `${role.name} is already given out by role sync (ranks, members or teams). A panel can’t hand it out too, or the two would undo each other.`;
    }
  }
  return null;
}

/**
 * Post the panel, or edit its message in place when it was posted before to the same channel.
 * Moving it to another channel deletes the old message. Returns the panel as saved, or a reason.
 */
export async function publishPanel(clanId: number, panel: RolePanel, channelId: string): Promise<{ ok: true; panel: RolePanel } | { ok: false; reason: string }> {
  const creds = await getBotCredentials(clanId);
  if (!creds) return { ok: false, reason: 'Connect the Anvil bot to your server first.' };
  if (!(await channelInGuild(creds.botToken, creds.guildId, channelId))) return { ok: false, reason: 'That channel is not in your server.' };
  if (panel.items.length === 0) return { ok: false, reason: 'Add at least one choice before posting.' };

  const body = JSON.stringify(stampEmbeds(panelMessage(panel)));
  const sameChannel = panel.messageId && panel.channelId === channelId;
  let res = sameChannel
    ? await discordRest(creds.botToken, `/channels/${channelId}/messages/${panel.messageId}`, { method: 'PATCH', body })
    : null;
  // The old post was deleted by hand: post a fresh one.
  if (!res || res.status === 404) {
    res = await discordRest(creds.botToken, `/channels/${channelId}/messages`, { method: 'POST', body });
  }
  if (!res.ok) {
    const status = res.status;
    log.warn('role-panels.publish-fail', { clanId, status });
    return {
      ok: false,
      reason: status === 403 ? 'The bot can’t post in that channel. Give it View Channel and Send Messages there.' : `Discord said no (${status}).`,
    };
  }
  const sent = (await res.json().catch(() => ({}))) as { id?: string };
  if (!sameChannel && panel.messageId && panel.channelId) {
    await discordRest(creds.botToken, `/channels/${panel.channelId}/messages/${panel.messageId}`, { method: 'DELETE' }).catch(() => null);
  }
  return { ok: true, panel: { ...panel, channelId, messageId: sent.id ?? panel.messageId, postedAt: new Date().toISOString() } };
}

/** Delete a panel's message from Discord. A message already gone counts as deleted. */
export async function unpublishPanel(clanId: number, panel: RolePanel): Promise<void> {
  if (!panel.channelId || !panel.messageId) return;
  const creds = await getBotCredentials(clanId);
  if (!creds) return;
  await discordRest(creds.botToken, `/channels/${panel.channelId}/messages/${panel.messageId}`, { method: 'DELETE' }).catch(() => null);
}

/** Does this Discord user hold a MEMBER seat (not a guest one) on the clan's roster? */
async function isClanMember(discordId: string, clanId: number): Promise<boolean> {
  const who = await resolveInvoker(discordId, clanId);
  if (who.memberIds.length === 0) return false;
  const rows = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), inArray(clanRoster.id, who.memberIds), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt)))
    .limit(1);
  return rows.length > 0;
}

/** A private answer. Role mentions in it name the roles without pinging anyone. */
function ephemeral(content: string): InteractionResponse {
  const reply = textReply(content, { ephemeral: true });
  return { ...reply, data: { ...reply.data, allowed_mentions: { parse: [] } } };
}

/**
 * A click on a panel's button or dropdown. Null when the custom_id isn't a panel's, so the caller
 * moves on to its other handlers. Answers privately, always: a panel is shared by the whole server.
 */
export async function handleRolePanelComponent(interaction: Interaction, clanId: number): Promise<InteractionResponse | null> {
  const parsed = parsePanelCustomId(interaction.data?.custom_id ?? '');
  if (!parsed) return null;
  const userId = invokerId(interaction);
  if (!userId || !interaction.guild_id) return ephemeral('Use this in the server.');

  const panel = (await loadPanels(clanId)).find((p) => p.id === parsed.panelId);
  if (!panel) return ephemeral('This panel was removed. Ask an admin to post it again.');

  const creds = await getBotCredentials(clanId);
  // The panel belongs to the clan whose server this is; a forwarded click from elsewhere stops here.
  if (!creds || creds.guildId !== interaction.guild_id) return ephemeral('This panel isn’t set up for this server.');

  const memberRoles = interaction.member?.roles ?? [];
  const needsMember = panel.items.some((i) => i.membersOnly);
  const member = needsMember ? await isClanMember(userId, clanId) : false;
  const allowed = new Set(panel.items.filter((i) => !i.membersOnly || member).map((i) => i.id));

  const plan = planClick(panel, { itemId: parsed.itemId, values: interaction.data?.values }, memberRoles, allowed);

  // Asked for but not allowed: a guest clicking a members-only choice.
  const askedIds = parsed.itemId ? [parsed.itemId] : (interaction.data?.values ?? []);
  const blocked = panel.items
    .filter((i) => askedIds.includes(i.id) && !allowed.has(i.id) && !memberRoles.includes(i.roleId))
    .map((i) => i.label);

  if (plan.add.length) {
    // Checked again on every click: the role may have gained powers, or role sync (ranks, earned
    // roles, teams) may have started managing it since the panel was saved. If that can't be read,
    // nothing is added; removing a role is always fine.
    const roles = await fetchGuildRoles(clanId).catch(() => []);
    const managed = roles.length ? await anvilManagedRoleIds(clanId, roles).catch(() => undefined) : undefined;
    const safe = new Set(roles.filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, '')).map((r) => r.id));
    plan.add = managed === undefined ? [] : plan.add.filter((id) => safe.has(id) && !managed?.has(id));
  }

  const failed: string[] = [];
  const base = `/guilds/${creds.guildId}/members/${userId}/roles`;
  const headers = { 'X-Audit-Log-Reason': `Role panel: ${panel.title}`.slice(0, 120) };
  for (const roleId of plan.remove) {
    const res = await discordRest(creds.botToken, `${base}/${roleId}`, { method: 'DELETE', headers });
    if (!res.ok && res.status !== 404) failed.push(roleId);
  }
  for (const roleId of plan.add) {
    const res = await discordRest(creds.botToken, `${base}/${roleId}`, { method: 'PUT', headers });
    if (!res.ok) failed.push(roleId);
  }
  if (failed.length) {
    log.warn('role-panels.click-fail', { clanId, panel: panel.id, failed: failed.length });
    return ephemeral('Discord wouldn’t change that role. The Anvil bot’s own role must sit above the roles on this panel in Server Settings › Roles.');
  }
  return ephemeral(clickReply(panel, plan, memberRoles, blocked));
}
