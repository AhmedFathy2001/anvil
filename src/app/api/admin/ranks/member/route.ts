import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { ladderReqs, planSeat } from '@/lib/rankLadders';
import { clanFacts, heldRank, loadLadders, rankName, setDiscordRank, setMark, words } from '@/lib/rankLaddersDb';

/**
 * One member, for staff.
 *   GET ?seatId=   where they stand on each ladder, their staff checks, counters and leave
 *   PATCH { seatId, set: 'tick', reqId, on } | { seatId, set: 'counter', key, value }
 *         | { seatId, set: 'away', until: iso | null } | { seatId, set: 'rank', ladderId, rank: name | null }
 */
async function seatOf(clanId: number, seatId: unknown) {
  if (!Number.isInteger(seatId)) return null;
  const [s] = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.id, seatId as number), isNull(clanRoster.leftAt)))
    .limit(1);
  return s ?? null;
}

export async function GET(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const seat = await seatOf(clan.id, Number(new URL(request.url).searchParams.get('seatId')));
  if (!seat) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ladders = await loadLadders(clan.id);
  const data = await clanFacts(clan.id, ladders, Date.now(), [seat.id]);
  const s = data.seats[0];
  const f = data.facts.get(seat.id);
  if (!s || !f) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const marks = data.marks.get(seat.id) ?? new Map<string, string>();
  return NextResponse.json({
    rsn: s.rsn,
    away: marks.get('away') ?? null,
    ladders: ladders.map((l) => {
      const held = heldRank(l, s, data.marks);
      const plan = planSeat(l, held, f);
      return {
        id: l.id,
        name: l.name,
        kind: l.kind,
        ranks: l.ranks.map((r) => r.name),
        rank: rankName(l, held),
        next: plan.target != null ? l.ranks[plan.target].name : null,
        standing: plan.standing,
        needs: (plan.result?.parts ?? []).map((p) => ({ id: p.req.id, type: p.req.type, text: words(p.req), met: p.met, have: p.have })),
        slipped: plan.slipped.map((p) => words(p.req)),
        misses: Number(marks.get(`miss:${l.id}`) ?? 0),
      };
    }),
    // Every staff check and counter any ladder uses, with this member's value.
    ticks: [...new Map(ladders.flatMap(ladderReqs).filter((r) => r.type === 'staff').map((r) => [r.id, { id: r.id, label: r.label ?? '', on: f.ticks.has(r.id) }])).values()],
    counters: [...new Map(ladders.flatMap(ladderReqs).filter((r) => r.type === 'counter').map((r) => [r.key!, { key: r.key!, label: r.label ?? r.key!, value: f.counters[r.key!] ?? 0 }])).values()],
  });
}

export async function PATCH(request: Request) {
  const session = (await verifyAdmin()) ? await verifyUser() : null;
  if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const b = await request.json().catch(() => null);
  const seat = await seatOf(clan.id, b?.seatId);
  if (!seat) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ladders = await loadLadders(clan.id);
  const reqs = ladders.flatMap(ladderReqs);

  switch (b.set) {
    case 'tick': {
      if (!reqs.some((r) => r.type === 'staff' && r.id === b.reqId)) return NextResponse.json({ error: 'No such staff check.' }, { status: 400 });
      await setMark(clan.id, seat.id, `tick:${b.reqId}`, b.on ? '1' : null, session.userId);
      break;
    }
    case 'counter': {
      const value = Number(b.value);
      if (!reqs.some((r) => r.type === 'counter' && r.key === b.key) || !Number.isFinite(value) || value < 0 || value > 1_000_000) {
        return NextResponse.json({ error: 'No such counter, or a number out of range.' }, { status: 400 });
      }
      await setMark(clan.id, seat.id, `counter:${b.key}`, String(Math.round(value)), session.userId);
      break;
    }
    case 'away': {
      const until = typeof b.until === 'string' && Number.isFinite(Date.parse(b.until)) ? new Date(b.until).toISOString() : null;
      await setMark(clan.id, seat.id, 'away', until, session.userId);
      break;
    }
    case 'rank': {
      const l = ladders.find((x) => x.id === b.ladderId && x.kind === 'discord');
      if (!l) return NextResponse.json({ error: 'Only a Discord ladder’s rank is set here. In-game ranks change in game.' }, { status: 400 });
      if (b.rank !== null && !l.ranks.some((r) => r.name === b.rank)) return NextResponse.json({ error: 'No such rank.' }, { status: 400 });
      await setDiscordRank(clan.id, l, seat.id, b.rank, session.userId);
      break;
    }
    default:
      return NextResponse.json({ error: 'Unknown change' }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
