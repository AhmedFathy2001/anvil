import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clanStaff, clans, userNotices, type weeklyCompetitions } from '@/db/schema';
import { discordRest, getBotCredentials } from '@/lib/discord-roles';
import { clanPageUrl } from '@/lib/eventLinks';
import { getSetting } from '@/lib/settings';
import { QUIET_RUNS, REPEAT_STOPPED_NOTICE_KIND } from '@/lib/weeklyRepeatPlan';

/**
 * Tell staff a competition stopped repeating by itself: in the staff channel the clan set for rank
 * reviews or polls, else as a notice on the site to its owner and admins.
 */
export async function tellRepeatStopped(comp: Pick<typeof weeklyCompetitions.$inferSelect, 'id' | 'clanId' | 'title'>): Promise<void> {
  const [clan] = await db.select({ slug: clans.slug, name: clans.name, kind: clans.kind }).from(clans).where(eq(clans.id, comp.clanId)).limit(1);
  if (!clan) return;
  const title = `${comp.title} stopped repeating`;
  const body = `Nobody scored in the last ${QUIET_RUNS} runs, so no new one was started. Turn it back on from its page if you still want it.`;

  const channel = (await getSetting(comp.clanId, 'rank_staff_channel')) ?? (await getSetting(comp.clanId, 'polls_staff_channel'));
  const creds = channel ? await getBotCredentials(comp.clanId) : null;
  if (channel && creds) {
    const link = clanPageUrl(clan, `/weekly/${comp.id}`);
    const res = await discordRest(creds.botToken, `/channels/${channel}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: [`${title}. ${body}`, link].filter(Boolean).join('\n'), allowed_mentions: { parse: [] } }),
    }).catch(() => null);
    if (res?.ok) return;
  }
  const staff = await db
    .select({ userId: clanStaff.userId })
    .from(clanStaff)
    .where(and(eq(clanStaff.clanId, comp.clanId), inArray(clanStaff.role, ['owner', 'admin'])));
  if (staff.length === 0) return;
  const createdAt = new Date().toISOString();
  await db.insert(userNotices).values(staff.map((s) => ({ userId: s.userId, kind: REPEAT_STOPPED_NOTICE_KIND, refId: comp.id, title, body, createdAt })));
}
