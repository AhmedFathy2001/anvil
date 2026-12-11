import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { activityHome, screenPath, takeScreen } from '@/lib/discordActivity';

/**
 * GET /api/activity/home?guild=<id>
 *
 * The Activity's home screen (lib/discordActivity activityHome): this server's clan if it is one,
 * the viewer's own clans, everyone live they may watch, and, once, the screen a launch button asked for.
 */
export async function GET(request: Request) {
  const guild = new URL(request.url).searchParams.get('guild');
  const guildId = guild && /^\d{5,25}$/.test(guild) ? guild : null;
  const session = await verifyUser().catch(() => null);
  const home = await activityHome(guildId, session ? { userId: session.userId, playerId: session.playerId ?? null } : null, viewerIsClanInsider);
  let open: string | null = null;
  if (session) {
    const [u] = await db.select({ discordId: users.discordId }).from(users).where(eq(users.id, session.userId)).limit(1);
    const screen = u?.discordId ? await takeScreen(u.discordId) : null;
    open = screen ? screenPath(screen, home) : null;
  }
  return NextResponse.json({ ...home, signedIn: !!session, open });
}
