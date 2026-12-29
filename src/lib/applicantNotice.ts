// Telling someone on their way into a clan (lib/joining): a notice on Anvil that opens their page for
// that clan, and a DM through the clan's bot when it can reach them.

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { userNotices, users } from '@/db/schema';
import { discordRest, getBotCredentials } from '@/lib/discord-roles';
import { siteBaseUrl } from '@/lib/eventLinks';
import { getSetting } from '@/lib/settings';
import { sendDm } from '@/lib/onboardingNudge';

/** user_notices kind; ref_id is the clan. Opens /clans/join/<slug> (lib/notices). */
export const JOINING_NOTICE_KIND = 'clan-joining';

export const joinPagePath = (slug: string) => `/clans/join/${slug}`;

/** Swappable so a test can see what would be sent, without Discord. */
export const applicantDeps = {
  dm: async (clanId: number, userId: number, content: string): Promise<boolean> => {
    const [u] = await db.select({ discordId: users.discordId }).from(users).where(eq(users.id, userId)).limit(1);
    if (!u?.discordId) return false;
    const creds = await getBotCredentials(clanId);
    if (!creds) return false;
    return sendDm(creds.botToken, u.discordId, { content: content.slice(0, 1900), allowed_mentions: { parse: [] } });
  },
  staff: async (clanId: number, content: string): Promise<boolean> => {
    const channel = (await getSetting(clanId, 'rank_staff_channel')) ?? (await getSetting(clanId, 'polls_staff_channel'));
    const creds = channel ? await getBotCredentials(clanId) : null;
    if (!channel || !creds) return false;
    const res = await discordRest(creds.botToken, `/channels/${channel}/messages`, { method: 'POST', body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) });
    return res.ok;
  },
};

export async function tellApplicant(clan: { id: number; slug: string }, userId: number | null, title: string, body: string): Promise<void> {
  if (userId == null) return;
  await db
    .insert(userNotices)
    .values({ userId, kind: JOINING_NOTICE_KIND, refId: clan.id, title, body, createdAt: new Date().toISOString() })
    .catch(() => null);
  const base = siteBaseUrl();
  void applicantDeps.dm(clan.id, userId, `**${title}**\n\n${body}${base ? `\n\n${base}${joinPagePath(clan.slug)}` : ''}`).catch(() => null);
}
