import { NextResponse } from 'next/server';
import { verifyUser } from '@/lib/auth';
import { isBannedFromClan } from '@/lib/clanBans';
import { resolveClanBySlug } from '@/lib/clanContext';
import { mayAddressClan } from '@/lib/clanAddress';
import { loadSheet, myTrials, saveDraft, startTrial, trialCharacters, trialGateFor, withdrawTrial } from '@/lib/clanTrialsDb';
import { mayRetry } from '@/lib/joining';
import { rateLimitByKey } from '@/lib/rate-limit';

/**
 * A trial to join this clan, for the person signed in (lib/clanTrials).
 *
 * Addressed by slug, like /api/clans/[slug]/apply: an applicant isn't in the clan yet, so this is a
 * platform route. GET: the clan's sheet and the person's trials, to anyone at a public clan and to
 * people with a tie at a members-only one (lib/clanTrials trialGate). POST: start / save / submit /
 * withdraw, on their own characters only.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const clan = await resolveClanBySlug((await params).slug);
  if (!clan || clan.platformHidden) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // The same bar as the POST: a clan this person may not address is not there; a ban takes no trial.
  const session = await verifyUser();
  const gate = await trialGateFor(clan, { playerId: session?.playerId, userId: session?.userId });
  if (gate === 'hidden') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (gate === 'closed') return NextResponse.json({ on: false });
  const sheet = await loadSheet(clan.id);
  if (!sheet.on) return NextResponse.json({ on: false });
  const mine = session?.playerId != null ? await Promise.all((await myTrials(clan.id, session.playerId)).map(async (m) => ({ ...m, retry: await mayRetry(clan.id, m.accountId) }))) : [];
  return NextResponse.json({ on: true, clanName: clan.name, sheet, signedIn: !!session?.playerId, mine });
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  const session = await verifyUser();
  if (!session?.userId || session.playerId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const clan = await resolveClanBySlug((await params).slug);
  if (!clan || clan.platformHidden) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const limit = await rateLimitByKey('clan-trial', String(session.userId), { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Slow down a little.' }, { status: 429 });
  if (await isBannedFromClan(clan.id, session.playerId)) return NextResponse.json({ error: 'This clan isn’t taking a trial from you.' }, { status: 403 });
  const b = await request.json().catch(() => null);
  // The same bar as applying (api/clans/[slug]/apply): their own characters that came in by a real
  // path, at a clan they may address at all (members-only and hidden clans included).
  const chars = await trialCharacters(session.playerId);
  const own = chars.map((a) => a.id);
  if (!(await mayAddressClan({ clanId: clan.id, playerId: session.playerId, userId: session.userId }))) {
    return NextResponse.json({ error: 'This clan isn’t taking a trial from you.' }, { status: 403 });
  }

  switch (b?.action) {
    case 'start': {
      if (!(await loadSheet(clan.id)).on) return NextResponse.json({ error: 'This clan isn’t taking trials right now.' }, { status: 400 });
      if (!Number.isInteger(b.accountId) || !own.includes(b.accountId)) return NextResponse.json({ error: 'Pick one of your characters.' }, { status: 400 });
      // A name only typed in proves nothing, and a trial is graded on what the character has done.
      if (chars.find((a) => a.id === b.accountId)?.unproven) return NextResponse.json({ error: 'Link this character first, with the plugin or the XP check.' }, { status: 400 });
      const retry = await mayRetry(clan.id, b.accountId);
      if (!retry.ok) return NextResponse.json({ error: retry.until ? `You can try again from ${new Date(retry.until).toISOString().slice(0, 10)}.` : 'Staff open it for you when you can try again.' }, { status: 400 });
      return NextResponse.json({ ok: true, trialId: await startTrial(clan.id, b.accountId, session.userId) });
    }
    case 'save':
    case 'submit': {
      if (!Number.isInteger(b.trialId)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
      const out = await saveDraft(clan.id, b.trialId, own, { entries: b.entries, note: b.note, submit: b.action === 'submit' });
      return out.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: out.problems.join(' '), problems: out.problems }, { status: 400 });
    }
    case 'withdraw': {
      if (!Number.isInteger(b.trialId)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
      return (await withdrawTrial(clan.id, b.trialId, own)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
  }
  return NextResponse.json({ error: 'Bad request' }, { status: 400 });
}
