import { NextResponse } from 'next/server';
import { requireClan } from '@/lib/clanContext';
import { setSetting, deleteSetting } from '@/lib/settings';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { db } from '@/db';
import { clanAuditLog } from '@/db/schema';
import { DEFAULT_TIER_BANDS, normalizeTierBands } from '@/lib/tileFilter';
import { TIER_BANDS_SETTING_KEY, getTierBands } from '@/lib/pluginConfig';

// Admin-managed difficulty-tier bands (points → tier). Stored as a JSON array under the
// `tier_bands` settings key. GET returns the current bands (defaults when unset); PUT replaces
// them after validation. Served to the plugin via /api/plugin/config + /api/plugin/board.
// Both writes land in the clan's audit log with the bands before and after: a board's tier bonuses
// (rules.tierBonus) are keyed by band, so a band change can move scores.

async function logBandsChange(clanId: number, before: unknown, after: unknown, notes: string): Promise<void> {
  const actor = await verifyUser();
  await db.insert(clanAuditLog).values({
    clanId,
    eventType: 'tier_bands_changed',
    oldValue: JSON.stringify(before),
    newValue: JSON.stringify(after),
    actorUserId: actor?.userId ?? null,
    notes,
  });
}

export async function GET() {
  const clan = await requireClan();
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ bands: await getTierBands(clan.id) });
}

export async function PUT(request: Request) {
  const clan = await requireClan();
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { bands?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const bands = normalizeTierBands(body.bands);
  if (bands.length === 0) {
    return NextResponse.json(
      { error: 'Provide at least one tier with a label and a non-negative min points.' },
      { status: 400 },
    );
  }
  // The lowest band must start at 0 so every tile (including 0-point ones) lands in a tier.
  if (bands[0].min !== 0) {
    return NextResponse.json(
      { error: 'The lowest tier must start at 0 points so no tile falls outside the bands.' },
      { status: 400 },
    );
  }

  const before = await getTierBands(clan.id);
  const value = JSON.stringify(bands);
  await setSetting(clan.id, TIER_BANDS_SETTING_KEY, value);
  if (JSON.stringify(before) !== value) await logBandsChange(clan.id, before, bands, 'Difficulty tiers saved');

  return NextResponse.json({ success: true, bands });
}

// Restore the curated defaults (used by the admin "Reset" action).
export async function DELETE() {
  const clan = await requireClan();
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const before = await getTierBands(clan.id);
  await deleteSetting(clan.id, TIER_BANDS_SETTING_KEY);
  if (JSON.stringify(before) !== JSON.stringify(DEFAULT_TIER_BANDS)) await logBandsChange(clan.id, before, DEFAULT_TIER_BANDS, 'Difficulty tiers reset to the defaults');
  return NextResponse.json({ success: true, bands: DEFAULT_TIER_BANDS });
}
