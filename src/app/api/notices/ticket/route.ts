import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { requireSecret } from '@/lib/env';
import { WEB_TICKET_TTL_MS, signTicket, ticketKey } from '@/lib/push/ticket';
import { rateLimitByKey, rateLimitHeaders } from '@/lib/rate-limit';
import { publicOrigin } from '@/lib/request-origin';
import { pushEnabled } from '@/lib/serverInfo';

const KEY = ticketKey(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret'));
const SOCKET_PATH = '/api/plugin/push/ws';

// GET /api/notices/ticket — the notice bell's pass onto the push socket (push/server.ts): a web
// ticket that hears only {"t":"notice"} for this user (migration 0331's trigger). The bell then reads
// its count when a notice lands, and polls only slowly as a fallback.
// 204 when this deployment runs no push server: the bell just polls.
export async function GET(request: Request) {
  if (!pushEnabled()) return new NextResponse(null, { status: 204 });
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in' }, { status: 401 });
  // A reconnect asks once; a tab stuck in a loop gets told to slow down (it polls meanwhile).
  const rl = await rateLimitByKey('notice-push-ticket', String(session.userId), { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  const { ticket, expiresAt } = signTicket({ userId: session.userId, eventIds: [], teamId: null, web: true, notice: true }, KEY, Date.now(), WEB_TICKET_TTL_MS);
  const ws = process.env.PUSH_WS_URL || publicOrigin(request).replace(/^http/, 'ws') + SOCKET_PATH;
  return NextResponse.json({ url: ws, ticket, expiresAt }, { headers: { 'Cache-Control': 'no-store' } });
}
