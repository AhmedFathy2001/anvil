import { NextResponse } from 'next/server';
import { withRequestScope } from '@/lib/requestScope';
import { foreignOr } from '@/lib/pluginForeign';
import { db } from '@/db';
import { accounts, memberProgress, memberProgressItems } from '@/db/schema';
import { accountTypeFromVarbit } from '@/lib/accountType';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { resolvePluginMember } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { cleanProgress, progressUpdates } from '@/lib/memberProgress';
import { cleanRuns, WAVE_SINCE_KEY, waveKey, waveRunKey, type WaveRun } from '@/lib/gameValues';
import { cleanItems, countDone, isItemCategory, serializeItems } from '@/lib/memberProgressItems';
import { decodeCombatTasks } from '@/lib/combatTasks';
import { labQuarantine } from '@/lib/lab';
import { noteHardcoreHome } from '@/lib/hardcoreHome';
import { worldModeIgnored, worldModeOf } from '@/lib/worldModeRequest';
import { modeProgressKey } from '@/lib/caTierTiles';
import { creditCaTierTiles } from '@/lib/caTierCredit';

// POST /api/plugin/progress — quest points, combat-achievement points/tier, and diary counts.
//
// The hiscores don't publish any of it, so without this push the site can't answer "how many QP does
// this member have" or "who has cleared Master combat achievements" — questions a clan asks
// constantly and which the game itself knows exactly.
//
// Member-level auth like /api/plugin/stats: no live event required, because this is account state
// rather than event scoring. Nothing here feeds a standing, a tile or a payout.
//
// The plugin sends only keys whose value CHANGED since its last successful push, and the server
// writes only the ones that actually moved — so the steady state is an empty body that never runs
// an UPDATE.

// Memo scope for this request (lib/requestScope): repeated identity/clan reads cost one query.
export const POST = withRequestScope(async function POST(request: Request) {
  // Kills, drops, XP and logs from a game-mode world (Leagues, Deadman, hardcore, …) are another
  // save's progress, never this one's (lib/worldModeRequest).
  const otherSave = worldModeIgnored(request);
  if (otherSave) {
    // TWO things are kept from another save: that the character lives on Hardcore Worlds (lib/hardcoreHome),
    // and its Combat Achievement tier, under that mode's own key, so a board counting the mode can credit
    // "reach Elite" (lib/caTierTiles). Same 202 either way.
    const mode = worldModeOf(request);
    if (mode?.known) await fromOtherSave(request, mode.key);
    return otherSave;
  }
  const rl = await rateLimit(request, 'plugin-progress', { limit: 30, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ error: 'Too many pushes' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  const member = await resolvePluginMember(request);
  if (!member) {
    // Somebody else's character (or one this login let go of) says so (lib/pluginForeign).
    return foreignOr(
      request,
      NextResponse.json({ error: 'Unauthorized. Provide Authorization: Bearer <accountToken> + X-RSN' }, { status: 401 }),
    );
  }

  let body: { progress?: unknown; items?: unknown; caVarps?: unknown; caPoints?: unknown; accountType?: unknown; runs?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  // A tile-lab session logs this push (lib/lab). A replayed scenario stops there; real play goes on as usual.
  const quarantined = await labQuarantine(request, member.accountId, 'progress', body);
  if (quarantined) return quarantined;
  await noteHardcoreHome(request, member.accountId);

  // GAME MODE, from the IRONMAN varbit (lib/accountType). NOT max-merged like the progress keys: a
  // mode really does go down — de-ironing, a hardcore death — so the latest report is the truth. The
  // plugin only reads it once the game has populated the varbit (a login reads 0 for a few ticks),
  // and writes are skipped when nothing changed.
  const accountType = accountTypeFromVarbit(body?.accountType);
  let accountTypeStored = false;
  if (accountType) {
    const [current] = await db
      .select({ accountType: accounts.accountType })
      .from(accounts)
      .where(eq(accounts.id, member.accountId));
    if (current && current.accountType !== accountType) {
      await db
        .update(accounts)
        .set({ accountType, accountTypeAt: new Date().toISOString() })
        .where(eq(accounts.id, member.accountId));
      accountTypeStored = true;
    }
  }

  // COMBAT TASKS arrive as the game's own bits: twenty-one varps the plugin read without knowing
  // what any of them mean. Decoding happens here, where the catalogue is, and is thrown away unless
  // the points it implies match the total the game itself reports (lib/combatTasks).
  const decode = decodeCombatTasks(
    body?.caVarps && typeof body.caVarps === 'object' ? (body.caVarps as Record<string, number>) : null,
    typeof body?.caPoints === 'number' ? body.caPoints : null,
  );
  const decodedTasks = decode.items;

  // The item lists — which quests, later which combat tasks. Sent whole rather than diffed: the
  // list is one document per category, it changes a handful of times a year, and half a list is
  // worse than none. Stored only when it actually differs from what's held.
  let itemsStored = 0;
  const itemSets: unknown[] = [
    ...(Array.isArray(body?.items) ? body.items : []),
    ...(decodedTasks ? [{ category: 'ca', items: decodedTasks }] : []),
  ];
  // One list per category (a repeat in the same body: the last one wins, as it did when each was stored in turn).
  const byCategory = new Map<string, ReturnType<typeof cleanItems>>();
  for (const raw of itemSets) {
    if (!raw || typeof raw !== 'object') continue;
    const set = raw as { category?: unknown; items?: unknown };
    if (!isItemCategory(set.category)) continue;
    const items = cleanItems(set.items);
    if (items.length > 0) byCategory.set(set.category, items);
  }
  const sets = [...byCategory].map(([category, items]) => ({ category, items }));
  // What's held for every sent category, in one read. ACCOUNT id — the same key the INSERT below
  // writes (reading by the SEAT never matched the stored row, so every push re-inserted).
  const heldItems = sets.length === 0 ? [] : await db
    .select({ id: memberProgressItems.id, category: memberProgressItems.category, payload: memberProgressItems.payload })
    .from(memberProgressItems)
    .where(and(
      eq(memberProgressItems.accountId, member.accountId),
      inArray(memberProgressItems.category, sets.map((x) => x.category)),
    ));
  const heldByCategory = new Map(heldItems.map((r) => [r.category, r]));
  for (const set of sets) {
    const items = set.items;
    const payload = serializeItems(items);
    const done = countDone(items);
    const existing = heldByCategory.get(set.category);
    if (existing?.payload === payload) continue;
    const now = new Date().toISOString();
    if (existing) {
      await db
        .update(memberProgressItems)
        .set({ payload, doneCount: done, totalCount: items.length, updatedAt: now })
        .where(eq(memberProgressItems.id, existing.id));
    } else {
      await db.insert(memberProgressItems).values({
        accountId: member.accountId,
        category: set.category,
        payload,
        doneCount: done,
        totalCount: items.length,
        updatedAt: now,
      });
    }
    itemsStored += 1;
  }

  // WAVE RUNS (lib/gameValues): one Colosseum run each (other activities are ignored), as the waves it
  // cleared. Counted per wave from now on, since the game keeps no per-wave lifetime count.
  const runsCounted = await countWaveRuns(member.accountId, cleanRuns(body?.runs));

  const incoming = cleanProgress(Array.isArray(body?.progress) ? body.progress : []);
  if (incoming.size === 0) return NextResponse.json({ ok: true, updated: 0, itemsStored, accountTypeStored, runsCounted, combatTasks: decodeReport(decode) });

  const keys = [...incoming.keys()];
  const existing = await db
    .select({ key: memberProgress.key, value: memberProgress.value })
    .from(memberProgress)
    .where(and(eq(memberProgress.accountId, member.accountId), inArray(memberProgress.key, keys)));

  const updates = progressUpdates(new Map(existing.map((r) => [r.key, r.value])), incoming);
  const tierBefore = existing.find((r) => r.key === 'caTier')?.value ?? null;
  if (updates.size === 0) return NextResponse.json({ ok: true, updated: 0, itemsStored, accountTypeStored, runsCounted, combatTasks: decodeReport(decode) });

  const now = new Date().toISOString();
  // One upsert for every changed key, not a round trip each.
  await db
    .insert(memberProgress)
    .values([...updates].map(([key, value]) => ({ accountId: member.accountId, key, value, updatedAt: now })))
    .onConflictDoUpdate({
      target: [memberProgress.accountId, memberProgress.key],
      set: { value: sql`excluded.value`, updatedAt: now },
    });
  // A higher CA tier may finish "reach Elite" tiles (lib/caTierCredit). After the write, never failing it.
  const tierAfter = updates.get('caTier');
  if (tierAfter != null) await creditCaTierTiles(member.accountId, tierBefore, tierAfter);

  return NextResponse.json({ ok: true, updated: updates.size, itemsStored, accountTypeStored, runsCounted, combatTasks: decodeReport(decode) });
});

/**
 * Count each run's cleared waves, once. A run is known by its activity and start time: the claim
 * row (`waveRun.<activity>`) only ever moves FORWARD, under the row lock of a conditional upsert, so
 * a retried push — or two of them racing — finds its run already claimed and adds nothing. The
 * trade: a run that arrives after a LATER run of the same activity is dropped, which only an
 * out-of-order retry can cause.
 */
// The wave keys are written only here: a `progress` row naming one is refused (lib/memberProgress
// doesn't know them), so a client can't set its own count.
async function countWaveRuns(accountId: number, runs: WaveRun[]): Promise<number> {
  let counted = 0;
  // Oldest first, so a push carrying two runs claims both.
  for (const run of [...runs].sort((a, b) => a.at - b.at)) {
    const ok = await db.transaction(async (tx) => {
      const now = new Date().toISOString();
      const claimed = await tx
        .insert(memberProgress)
        .values({ accountId, key: waveRunKey(run.activity.id), value: run.at, updatedAt: now })
        .onConflictDoUpdate({
          target: [memberProgress.accountId, memberProgress.key],
          set: { value: sql`excluded.value`, updatedAt: now },
          setWhere: sql`${memberProgress.value} < excluded.value`,
        })
        .returning({ id: memberProgress.id });
      if (claimed.length === 0) return false;
      const rows = [];
      for (let w = run.from; w <= run.to; w++) rows.push({ accountId, key: waveKey(run.activity.id, w), value: 1, updatedAt: now });
      await tx
        .insert(memberProgress)
        .values(rows)
        .onConflictDoUpdate({
          target: [memberProgress.accountId, memberProgress.key],
          set: { value: sql`${memberProgress.value} + 1`, updatedAt: now },
        });
      // When counting began: the first run ever counted. Kept, never moved.
      await tx
        .insert(memberProgress)
        .values({ accountId, key: WAVE_SINCE_KEY, value: run.at, updatedAt: now })
        .onConflictDoNothing();
      return true;
    });
    if (ok) counted++;
  }
  return counted;
}

/**
 * What the server made of the combat-achievement bits, echoed back so a client that sent them can
 * say why nothing appeared. Without this, "didn't reconcile" and "never arrived" look identical
 * from the outside — which is exactly the hour this cost the first time.
 */
function decodeReport(decode: ReturnType<typeof decodeCombatTasks>) {
  return {
    stored: decode.items != null,
    tasks: decode.items?.length ?? 0,
    knownPoints: decode.knownPoints,
    unknownTasks: decode.unknownTasks,
    claimedPoints: decode.claimedPoints,
  };
}

/**
 * A game-mode world's push: note a Hardcore Worlds character, store its CA tier under the mode's key ("hardcore:caTier"), and
 * credit tier tiles on boards that count the mode. Best effort: anything odd and it stores nothing.
 */
async function fromOtherSave(request: Request, mode: string): Promise<void> {
  try {
    const rl = await rateLimit(request, 'plugin-progress', { limit: 30, windowMs: 60_000 });
    if (!rl.ok) return;
    const member = await resolvePluginMember(request);
    if (!member) return;
    await noteHardcoreHome(request, member.accountId);
    const body = (await request.json().catch(() => null)) as { progress?: unknown } | null;
    const tier = cleanProgress(Array.isArray(body?.progress) ? body.progress : []).get('caTier');
    if (tier == null) return;
    const key = modeProgressKey(mode, 'caTier');
    const [held] = await db
      .select({ value: memberProgress.value })
      .from(memberProgress)
      .where(and(eq(memberProgress.accountId, member.accountId), eq(memberProgress.key, key)));
    const before = held?.value ?? null;
    if (before != null && tier <= before) return;
    const now = new Date().toISOString();
    await db
      .insert(memberProgress)
      .values({ accountId: member.accountId, key, value: tier, updatedAt: now })
      .onConflictDoUpdate({ target: [memberProgress.accountId, memberProgress.key], set: { value: tier, updatedAt: now } });
    await creditCaTierTiles(member.accountId, before, tier, { mode });
  } catch (e) {
    console.error('[progress] game-mode CA tier failed', e);
  }
}
