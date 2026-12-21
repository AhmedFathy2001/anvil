import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { clans } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { isBannedFromClan } from '@/lib/clanBans';
import { resolveClanBySlug } from '@/lib/clanContext';
import { rateLimitByKey } from '@/lib/rate-limit';
import { askToJoin, myCheckedCharacters, myRecruitRequests, recruitSettingsOf, withdrawRequest } from '@/lib/recruit';
import { checkFit, typeRefusal } from '@/lib/recruitRules';

/**
 * Asking to join a recruiting clan (lib/recruit), from /clans and the plugin's "Ask to join on Anvil".
 *
 * Not /apply, which asks for a guest seat on Anvil. This tells the clan's staff "I want in": they see
 * the character Anvil knows, its checks against their requirements, and the answers. Being accepted
 * never seats anyone: membership is still the in-game list.
 *
 * Signed-in only. GET is the person's own characters with their checks, the clan's questions and
 * their request here; POST asks; DELETE withdraws an open request.
 */

async function recruitingClan(slug: string) {
  const ctx = await resolveClanBySlug(slug);
  if (!ctx || ctx.kind === 'creator' || ctx.status !== 'active' || ctx.platformHidden) return null;
  const [row] = await db
    .select({ recruiting: clans.recruiting, welcomeTypes: clans.welcomeTypes, requirements: clans.requirements, joinQuestions: clans.joinQuestions })
    .from(clans)
    .where(eq(clans.id, ctx.id))
    .limit(1);
  return row ? { ctx, settings: recruitSettingsOf(row) } : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const found = await recruitingClan((await params).slug);
  if (!found) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const session = await verifyUser();
  if (!session?.playerId) return NextResponse.json({ signedIn: false, questions: found.settings.questions });

  const [chars, mine] = await Promise.all([myCheckedCharacters(session.playerId), myRecruitRequests(session.playerId)]);
  const req = mine.get(found.ctx.id) ?? null;
  return NextResponse.json({
    signedIn: true,
    recruiting: found.settings.recruiting,
    questions: found.settings.questions,
    characters: chars.map((c) => ({
      id: c.id,
      rsn: c.rsn,
      typeLabel: c.typeLabel,
      isMain: c.isMain,
      checks: checkFit(c.fit, found.settings.welcomeTypes, found.settings.requirements).lines,
    })),
    request: req ? { status: req.status, staffReply: req.staffReply, at: req.at } : null,
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  }
  const session = await verifyUser();
  if (!session?.playerId) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const found = await recruitingClan((await params).slug);
  if (!found) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!found.settings.recruiting) return NextResponse.json({ error: 'This clan is not taking members right now.' }, { status: 403 });

  const limited = await rateLimitByKey('clan-recruit', String(session.userId), { limit: 10, windowMs: 3600_000 });
  if (!limited.ok) return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 });
  if (await isBannedFromClan(found.ctx.id, session.playerId)) return NextResponse.json({ error: 'This clan has barred you.' }, { status: 403 });

  const body = await request.json().catch(() => null);
  const accountId = Number(body?.accountId);
  // Only the signed-in person's own proven characters (myCheckedCharacters reads by their player id),
  // so an id belonging to somebody else is simply not found.
  const chars = await myCheckedCharacters(session.playerId);
  const chosen = chars.find((c) => c.id === accountId);
  if (!chosen) {
    return NextResponse.json({ error: chars.length ? 'Pick one of your characters.' : 'Link and verify a character first, in Settings.' }, { status: 400 });
  }
  // The clan's welcome types are a rule, not a hint. An unknown type goes through; staff see it as unknown.
  const refused = typeRefusal(found.settings.welcomeTypes, chosen.accountType);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const out = await askToJoin({
    clan: { id: found.ctx.id, name: found.ctx.name, slug: found.ctx.slug, kind: found.ctx.kind },
    playerId: session.playerId,
    userId: session.userId,
    accountId,
    questions: found.settings.questions,
    answers: body?.answers,
  });
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true }, { status: 201 });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  }
  const session = await verifyUser();
  if (!session?.playerId) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const ctx = await resolveClanBySlug((await params).slug);
  if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const done = await withdrawRequest(ctx.id, session.playerId);
  return NextResponse.json({ ok: done });
}
