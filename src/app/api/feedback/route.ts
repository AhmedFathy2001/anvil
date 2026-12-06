import { NextResponse } from 'next/server';
import { db } from '@/db';
import { currentClan } from '@/lib/clanContext';
import { feedback } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { cleanFeedback } from '@/lib/feedbackForms';
import { isManagedMediaUrl } from '@/lib/storage';
import { respondentContext } from '@/lib/respondentContext';
import { APP_VERSION } from '@/lib/serverInfo';

/** An attachment must be one /api/feedback/upload stored: our media host, under a feedback folder. */
function isFeedbackMedia(url: string): boolean {
  if (!isManagedMediaUrl(url)) return false;
  try {
    return new URL(url).pathname.split('/').includes('feedback');
  } catch {
    return false;
  }
}

// POST /api/feedback — a bug report, feedback or a feature request (lib/feedbackForms).
//
// Open to anyone, signed in or not: the forms are links sent to people who may not have an account.
// A signed-out sender gets a much smaller budget, and a hidden field a person never fills catches the
// bots that fill every field. A signed-in sender's row also carries who they are on Anvil
// (lib/respondentContext) for the staff inbox; they never see it.
//
// The clan is whatever clan address it was sent from, or null from the apex.
export async function POST(request: Request) {
  const rl = await rateLimit(request, 'feedback', { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many submissions — slow down.' }, { status: 429, headers: rateLimitHeaders(rl) });

  const session = await verifyUser();
  if (!session?.userId) {
    const anon = await rateLimit(request, 'feedback-anon', { limit: 6, windowMs: 3_600_000 });
    if (!anon.ok) return NextResponse.json({ error: 'That’s a lot of reports from here. Sign in to send more.' }, { status: 429, headers: rateLimitHeaders(anon) });
  }

  let raw: Record<string, unknown>;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  // The honeypot: a field hidden from people. Pretend it worked so the bot moves on.
  if (typeof raw.website === 'string' && raw.website.trim()) return NextResponse.json({ ok: true, id: 0 });

  const parsed = cleanFeedback(raw, isFeedbackMedia);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const v = parsed.value;

  const ci = raw.clientInfo && typeof raw.clientInfo === 'object' ? (raw.clientInfo as Record<string, unknown>) : {};
  const clientInfo = {
    userAgent: (request.headers.get('user-agent') ?? '').slice(0, 300),
    screen: typeof ci.screen === 'string' ? ci.screen.slice(0, 40) : undefined,
    viewport: typeof ci.viewport === 'string' ? ci.viewport.slice(0, 40) : undefined,
    language: typeof ci.language === 'string' ? ci.language.slice(0, 20) : undefined,
    siteVersion: APP_VERSION,
  };

  const clan = await currentClan();
  const context = session?.userId ? await respondentContext(session.userId).catch(() => null) : null;
  const inserted = await db
    .insert(feedback)
    .values({
      clanId: clan?.id ?? null,
      kind: v.kind,
      subject: v.subject,
      body: v.body,
      details: JSON.stringify(v.details),
      attachments: v.attachments.length ? JSON.stringify(v.attachments) : null,
      clientInfo: JSON.stringify(clientInfo),
      context: context ? JSON.stringify(context) : null,
      userId: session?.userId ?? null,
      contact: v.contact,
      pageUrl: v.pageUrl,
      status: 'open',
    })
    .returning({ id: feedback.id });

  return NextResponse.json({ ok: true, id: inserted[0].id });
}
