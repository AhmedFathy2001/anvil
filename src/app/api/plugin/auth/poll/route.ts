import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { pluginDeviceCodes, users } from '@/db/schema';
import { hashDeviceCode } from '@/lib/pluginDeviceAuth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { track } from '@/lib/analytics';
import { mintDeviceToken } from '@/lib/auth';
import { readPluginClient } from '@/lib/pluginClient';

export const dynamic = 'force-dynamic';

// POST /api/plugin/auth/poll — the plugin's poll step of the device-code sign-in. Body
// `{ device_code }`. Statuses mirror RFC 8628: slow_down | expired | denied | pending |
// complete{ token }. The account token is returned exactly ONCE (row flips to redeemed);
// a re-poll of a redeemed code reads as expired.
export async function POST(request: Request) {
  // Generous (it's a hot loop) but bounded; per-device pacing below is the primary control.
  const rl = await rateLimit(request, 'plugin-auth-poll', { limit: 120, windowMs: 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  let body: { device_code?: string } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const deviceCode = typeof body.device_code === 'string' ? body.device_code : '';
  if (!deviceCode) return NextResponse.json({ error: 'device_code required' }, { status: 400 });

  const row = await db.query.pluginDeviceCodes.findFirst({
    where: eq(pluginDeviceCodes.deviceCodeHash, hashDeviceCode(deviceCode)),
  });
  // Unknown = expired — don't reveal whether a device code was ever issued.
  if (!row) return NextResponse.json({ status: 'expired' });

  const now = Date.now();

  // slow_down pacing (RFC 8628): a too-soon poll doesn't advance the clock, so the next allowed
  // poll is measured from the last HONORED one.
  if (row.lastPolledAt && now - Date.parse(row.lastPolledAt) < row.interval * 1000) {
    return NextResponse.json({ status: 'slow_down', interval: row.interval });
  }
  await db
    .update(pluginDeviceCodes)
    .set({ lastPolledAt: new Date(now).toISOString() })
    .where(eq(pluginDeviceCodes.id, row.id));

  // Lazy TTL expiry.
  if (now >= Date.parse(row.expiresAt)) {
    if (row.status === 'pending' || row.status === 'approved') {
      await db.update(pluginDeviceCodes).set({ status: 'expired' }).where(eq(pluginDeviceCodes.id, row.id));
    }
    return NextResponse.json({ status: 'expired' });
  }

  switch (row.status) {
    case 'denied':
      return NextResponse.json({ status: 'denied' });
    case 'expired':
    case 'redeemed': // single-use: an already-exchanged code is dead
      return NextResponse.json({ status: 'expired' });
    case 'approved': {
      if (row.userId == null) return NextResponse.json({ status: 'pending' });
      const user = await db.query.users.findFirst({ where: eq(users.id, row.userId) });
      // The account vanished or got banned between approve and poll — refuse cleanly.
      if (!user || user.banned) {
        await db.update(pluginDeviceCodes).set({ status: 'denied' }).where(eq(pluginDeviceCodes.id, row.id));
        return NextResponse.json({ status: 'denied' });
      }
      // A token of its own for this client. Tokens are stored only as hashes, so an existing one
      // cannot be handed out again — and per-client tokens are better anyway: signing in here signs
      // nobody else out, and each client can be revoked alone.
      //
      // REDEEM FIRST, and only from 'approved': two polls racing in both read 'approved', and minting
      // before the flip let each walk away with a token. Exactly one flips it; the other is expired.
      const [redeemed] = await db
        .update(pluginDeviceCodes)
        .set({ status: 'redeemed' })
        .where(and(eq(pluginDeviceCodes.id, row.id), eq(pluginDeviceCodes.status, 'approved')))
        .returning({ id: pluginDeviceCodes.id });
      if (!redeemed) return NextResponse.json({ status: 'expired' });
      // Minted for the plugin that started the sign-in: Anvil or Anvil Reel (lib/pluginClient).
      const client = readPluginClient(row.client);
      const token = await mintDeviceToken(user.id, client);
      track('plugin.linked', { userId: user.id, props: { via: 'device', client } });
      return NextResponse.json({ status: 'complete', token });
    }
    default:
      return NextResponse.json({ status: 'pending' });
  }
}
