import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { users } from '@/db/schema';
import { chatShown, type ChatShow } from '@/lib/chatShowRules';
import type { ReplaySoundMode } from '@/lib/clipRules';
import { normalizeNotifyPrefs, parseNotifyPrefs, type NotifyPrefs } from '@/lib/notifyPrefs';

/** The person's notify prefs; the defaults when never set. */
export async function getNotifyPrefs(userId: number): Promise<NotifyPrefs> {
  const [row] = await db.select({ p: users.notifyPrefs }).from(users).where(eq(users.id, userId)).limit(1);
  return parseNotifyPrefs(row?.p);
}

/** How this person wants their replays to sound to anyone watching (their Clips setting "Sound in my replays"). */
export async function replaySoundModeOf(userId: number): Promise<ReplaySoundMode> {
  return (await getNotifyPrefs(userId)).clips.sound;
}

/** The chat this person shows in their recordings (clips and sessions), as their switches stand now (lib/chatShowRules). */
export async function recChatOf(userId: number): Promise<ChatShow> {
  return chatShown((await getNotifyPrefs(userId)).clips.recChat, 'rec');
}

/** Whether this person has ever saved prefs (the plugin's one-time upload only fills an empty row). */
export async function hasNotifyPrefs(userId: number): Promise<boolean> {
  const [row] = await db.select({ p: users.notifyPrefs }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.p != null;
}

export async function setNotifyPrefs(userId: number, prefs: NotifyPrefs): Promise<NotifyPrefs> {
  const clean = normalizeNotifyPrefs(prefs);
  await db.update(users).set({ notifyPrefs: JSON.stringify(clean) }).where(eq(users.id, userId));
  return clean;
}
