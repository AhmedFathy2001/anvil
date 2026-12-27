// Server-side milestone posts to a clan's levels channel (and the member's own webhooks).
//
// The plugin announces what it sees happen in the client (level-ups, total-level steps, maxing). XP
// steps are announced from HERE instead, off lib/statHistory's detection, so they fire for every
// tracked member — the sweep sees mobile play and members without the plugin too — and need no
// plugin release. So is combat level 126, which the plugin can't tell from a skill. Otherwise only total-XP ('totalxp') and per-skill XP ('xp') rows post, and only where the
// destination's rules ask for them (lib/levelRules): the clan's `totalXpStepM` / `skillXpM` after
// the member's own choice, and the member's personal rules for their own webhooks. Every other
// milestone stays a site-only record.

import { COMBAT_METRIC, isCombat, MAX_COMBAT_LEVEL } from '@/lib/combatLevel';
import { forwardPluginNotification } from '@/lib/discord';
import { EMBED_COLOR, type DiscordEmbed } from '@/lib/discordEmbeds';
import { clanTagsGuestEmissions, markGuestPost, personalWebhookTargets, socialEmissionClans } from '@/lib/emissionRouting';
import { effectiveClanRules, xpPostsFor, type XpMilestoneRow, type MilestoneRules } from '@/lib/levelRules';
import { getClanMilestoneRules, levelPrefsForAccount } from '@/lib/levelRulesStore';
import { getNotificationWebhooks } from '@/lib/pluginConfig';
import { skillIconUrl } from '@/lib/tileIcons';
import { apexOrigin, discordAssetUrl } from '@/lib/seo';
import { totalXpLabel } from '@/lib/totalXpMilestones';
import { supporterForUsers, withSupporterAuthor } from '@/lib/supporter';
import { boostedClanIdsForAccount, withBoosterAuthor } from '@/lib/clanBoosts';

/** The embed for a total-XP step. Exported for tests. */
export function totalXpEmbed(rsn: string, millions: number): DiscordEmbed {
  return {
    title: '📈 Total XP milestone',
    description: `**${rsn}** has reached **${totalXpLabel(millions)}** total XP!`,
    color: EMBED_COLOR.green,
    author: { name: rsn },
  };
}

/** The embed for a per-skill XP step (`xp` is RAW xp, as the 'xp' milestone rows store it). Exported for tests. */
export function skillXpEmbed(rsn: string, skill: string, xp: number): DiscordEmbed {
  const name = skill.charAt(0).toUpperCase() + skill.slice(1);
  const e: DiscordEmbed = {
    title: `📈 ${name} XP milestone`,
    description: `**${rsn}** has reached **${totalXpLabel(Math.round(xp / 1_000_000))}** ${name} XP!`,
    color: EMBED_COLOR.green,
    author: { name: rsn },
  };
  const icon = skillIconUrl(skill);
  if (icon) e.thumbnail = { url: discordAssetUrl(icon) };
  return e;
}

/** The embed for reaching combat level 126. Exported for tests. */
export function maxCombatEmbed(rsn: string): DiscordEmbed {
  const e: DiscordEmbed = {
    title: '⚔️ Max combat',
    description: `**${rsn}** has reached **combat level ${MAX_COMBAT_LEVEL}**, the highest there is!`,
    color: EMBED_COLOR.green,
    author: { name: rsn },
  };
  const icon = skillIconUrl(COMBAT_METRIC);
  if (icon) e.thumbnail = { url: discordAssetUrl(icon) };
  return e;
}

const isMaxCombat = (m: XpMilestoneRow) => m.kind === 'level' && isCombat(m.metric);

/** One destination's posts. Max combat follows its 99s switch. Exported for tests. */
export function embedsFor(rsn: string, rules: MilestoneRules | null, rows: XpMilestoneRow[]): DiscordEmbed[] {
  const { totalXpM, skills } = xpPostsFor(rules, rows);
  const out: DiscordEmbed[] = rules?.ninetyNines && rows.some(isMaxCombat) ? [maxCombatEmbed(rsn)] : [];
  if (totalXpM != null) out.push(totalXpEmbed(rsn, totalXpM));
  for (const s of skills) out.push(skillXpEmbed(rsn, s.skill, s.xp));
  return out;
}

/**
 * Post the newly inserted milestones that are worth a Discord post. The caller has already gated
 * them (lib/milestoneGate): only steps crossed since a recent previous sample reach here, never
 * history found across a long gap. Several steps crossed at once post only the highest per destination —
 * the rest are still recorded on the profile, but a channel doesn't need four posts about one login.
 */
export async function announceMilestones(accountId: number, milestones: XpMilestoneRow[]): Promise<void> {
  const rows = milestones.filter((m) => m.kind === 'totalxp' || m.kind === 'xp' || isMaxCombat(m));
  if (rows.length === 0) return;

  const { userId, rsn, prefs } = await levelPrefsForAccount(accountId);
  if (!rsn) return;
  const supporter = userId == null
    ? null
    : (await supporterForUsers([userId]).catch(() => new Map())).get(userId) ?? null;
  const boosted = await boostedClanIdsForAccount(accountId).catch(() => new Set<number>());
  const flaired = (embed: DiscordEmbed, clanId?: number) => {
    const raw = embed as unknown as Record<string, unknown>;
    return clanId != null && boosted.has(clanId)
      ? withBoosterAuthor(raw, apexOrigin())
      : withSupporterAuthor(raw, supporter?.tier.id ?? null, apexOrigin(), supporter?.style ?? null, supporter?.tenure.id ?? null);
  };

  // Same routing as the plugin's own posts (api/plugin/notify): the member's clans plus shared guest
  // seats, behind the same privacy gate, each to its levels channel under that clan's rules.
  const sent = new Set<string>();
  for (const ec of await socialEmissionClans(accountId)) {
    const url = (await getNotificationWebhooks(ec.clanId)).levels;
    if (!url || sent.has(url)) continue;
    const rules = effectiveClanRules(await getClanMilestoneRules(ec.clanId), prefs.clanChoice);
    const embeds = embedsFor(rsn, rules, rows);
    if (embeds.length === 0) continue;
    sent.add(url);
    const guest = ec.kind === 'guest' && (await clanTagsGuestEmissions(ec.clanId));
    for (const embed of embeds) {
      const raw = flaired(embed, ec.clanId);
      const post = guest ? markGuestPost(raw, null) : { embed: raw, content: null };
      await forwardPluginNotification(url, { embed: post.embed ?? null, content: post.content ?? undefined, clanId: ec.clanId });
    }
  }

  // The person's own webhooks that take level posts, under their own rules.
  if (userId == null) return;
  const personal = embedsFor(rsn, prefs.personal, rows);
  if (personal.length === 0) return;
  for (const t of await personalWebhookTargets(userId, 'levels')) {
    if (sent.has(t.url)) continue;
    sent.add(t.url);
    for (const embed of personal) {
      await forwardPluginNotification(t.url, { embed: flaired(embed), clanId: undefined });
    }
  }
}
