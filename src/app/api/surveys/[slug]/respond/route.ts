import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';

import { db } from '@/db';
import { platformSurveyResponses } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { cleanAnswers, isSurveyOpen } from '@/lib/platformSurvey';
import { surveyBySlug, surveyQuestions } from '@/lib/platformSurveyData';
import { rateLimitByKey } from '@/lib/rate-limit';
import { respondentContext } from '@/lib/respondentContext';

// PUT /api/surveys/<slug>/respond — save a person's answers to one of Anvil's surveys.
//
// Called as they go (every tap, debounced), so a half-finished survey still counts; `complete` is the
// Done button, which is when required questions must be answered. Signed-in people only. Each save
// refreshes the snapshot of who they are (lib/respondentContext), which staff split results by and
// the person never sees.
export async function PUT(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const user = await verifyUser();
  if (!user) return NextResponse.json({ error: 'Sign in to answer.' }, { status: 401 });
  const rl = await rateLimitByKey('survey-save', String(user.userId), { limit: 120, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Slow down.' }, { status: 429 });

  const survey = await surveyBySlug((await params).slug);
  if (!survey) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isSurveyOpen(survey)) return NextResponse.json({ error: 'This survey is closed.' }, { status: 403 });

  const body = await request.json().catch(() => null);
  const complete = body?.complete === true;
  const questions = await surveyQuestions(survey.id);
  const checked = cleanAnswers(questions, body?.answers, complete);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const context = await respondentContext(user.userId).catch(() => null);
  const now = new Date().toISOString();
  const answers = JSON.stringify(checked.clean);
  const ctx = context ? JSON.stringify(context) : null;
  await db
    .insert(platformSurveyResponses)
    .values({ surveyId: survey.id, userId: user.userId, answers, context: ctx, completedAt: complete ? now : null, updatedAt: now })
    .onConflictDoUpdate({
      target: [platformSurveyResponses.surveyId, platformSurveyResponses.userId],
      set: {
        answers,
        context: ctx,
        updatedAt: now,
        // Done stays done: a later autosave never clears it.
        completedAt: complete ? now : sql`${platformSurveyResponses.completedAt}`,
      },
    });
  return NextResponse.json({ ok: true });
}
