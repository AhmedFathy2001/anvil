import { NextResponse } from 'next/server';
import { and, eq, inArray, notInArray } from 'drizzle-orm';

import { db } from '@/db';
import { platformSurveyQuestions, platformSurveyResponses, platformSurveys, users } from '@/db/schema';
import { requirePlatformApi } from '@/lib/platformAccess';
import {
  aggregate,
  isQuestionType,
  isSplitId,
  parseJsonObject,
  slugify,
  SURVEY_STATUSES,
  type AnswerMap,
  type RespondentContext,
} from '@/lib/platformSurvey';
import { surveyQuestions } from '@/lib/platformSurveyData';

type Ctx = { params: Promise<{ id: string }> };

async function loadSurvey(ctx: Ctx) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return null;
  // clan-scope: global -- platform surveys belong to no clan.
  return db.query.platformSurveys.findFirst({ where: eq(platformSurveys.id, id) });
}

/** One survey: settings, questions, and results split by ?split= (lib/platformSurvey SPLITS). */
export async function GET(request: Request, ctx: Ctx) {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  const survey = await loadSurvey(ctx);
  if (!survey) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const splitParam = new URL(request.url).searchParams.get('split');
  const split = isSplitId(splitParam) ? splitParam : 'everyone';
  const questions = await surveyQuestions(survey.id);
  const rows = await db
    .select({ answers: platformSurveyResponses.answers, context: platformSurveyResponses.context, completedAt: platformSurveyResponses.completedAt, name: users.displayName })
    .from(platformSurveyResponses)
    .leftJoin(users, eq(users.id, platformSurveyResponses.userId))
    .where(eq(platformSurveyResponses.surveyId, survey.id));

  const parsed = rows.map((r) => ({
    answers: parseJsonObject<AnswerMap>(r.answers) ?? {},
    context: parseJsonObject<RespondentContext>(r.context),
    respondent: r.name,
  }));
  const clanCount = new Set(parsed.flatMap((r) => r.context?.clans.map((c) => c.id) ?? [])).size;

  return NextResponse.json({
    survey,
    questions,
    split,
    totals: { responses: rows.length, completed: rows.filter((r) => r.completedAt).length, clans: clanCount },
    results: aggregate(questions, parsed, split),
  });
}

/**
 * Change settings and/or the question list. Questions are matched by id: an existing one is updated
 * in place (its answers stay attached), a new one (no id) is added, a missing one is removed.
 */
export async function PATCH(request: Request, ctx: Ctx) {
  const gate = await requirePlatformApi('staff');
  if ('response' in gate) return gate.response;
  const survey = await loadSurvey(ctx);
  if (!survey) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  const set: Partial<typeof platformSurveys.$inferInsert> = {};
  if (typeof body.title === 'string') {
    const t = body.title.trim().slice(0, 120);
    if (!t) return NextResponse.json({ error: 'Give it a title.' }, { status: 400 });
    set.title = t;
  }
  if (typeof body.intro === 'string') set.intro = body.intro.trim().slice(0, 1000) || null;
  if (body.status !== undefined) {
    if (!(SURVEY_STATUSES as readonly string[]).includes(body.status)) return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    set.status = body.status;
  }
  if (body.closesAt !== undefined) {
    if (body.closesAt === null || body.closesAt === '') set.closesAt = null;
    else if (typeof body.closesAt === 'string' && !Number.isNaN(Date.parse(body.closesAt))) set.closesAt = new Date(body.closesAt).toISOString();
    else return NextResponse.json({ error: 'Invalid close date' }, { status: 400 });
  }
  if (typeof body.slug === 'string') {
    const slug = slugify(body.slug);
    if (!slug) return NextResponse.json({ error: 'The link needs some letters or numbers.' }, { status: 400 });
    const taken = await db.query.platformSurveys.findFirst({ where: eq(platformSurveys.slug, slug), columns: { id: true } });
    if (taken && taken.id !== survey.id) return NextResponse.json({ error: 'Another survey uses that link.' }, { status: 409 });
    set.slug = slug;
  }

  let questions: { id?: number; type: string; prompt: string; options: string[]; maxPicks: number | null; required: boolean }[] | null = null;
  if (Array.isArray(body.questions)) {
    questions = [];
    for (const q of body.questions.slice(0, 40)) {
      const prompt = typeof q?.prompt === 'string' ? q.prompt.trim().slice(0, 300) : '';
      if (!prompt) continue;
      if (!isQuestionType(q.type)) return NextResponse.json({ error: `Unknown question type for “${prompt}”` }, { status: 400 });
      const options = Array.isArray(q.options)
        ? Array.from(new Set(q.options.filter((o: unknown): o is string => typeof o === 'string').map((o: string) => o.trim().slice(0, 120)).filter(Boolean))).slice(0, 20) as string[]
        : [];
      if ((q.type === 'single' || q.type === 'multi') && options.length < 2) return NextResponse.json({ error: `“${prompt}” needs at least two choices.` }, { status: 400 });
      const max = Number(q.maxPicks);
      questions.push({
        id: Number.isInteger(q.id) ? q.id : undefined,
        type: q.type,
        prompt,
        options: q.type === 'single' || q.type === 'multi' ? options : [],
        maxPicks: q.type === 'multi' && Number.isInteger(max) && max > 0 ? max : null,
        required: q.required === true,
      });
    }
  }

  await db.transaction(async (tx) => {
    if (Object.keys(set).length) await tx.update(platformSurveys).set(set).where(eq(platformSurveys.id, survey.id));
    if (!questions) return;
    const keepIds = questions.map((q) => q.id).filter((x): x is number => x !== undefined);
    await tx
      .delete(platformSurveyQuestions)
      .where(and(eq(platformSurveyQuestions.surveyId, survey.id), keepIds.length ? notInArray(platformSurveyQuestions.id, keepIds) : undefined));
    const existing = keepIds.length
      ? new Set(
          (await tx.select({ id: platformSurveyQuestions.id }).from(platformSurveyQuestions).where(and(eq(platformSurveyQuestions.surveyId, survey.id), inArray(platformSurveyQuestions.id, keepIds)))).map((r) => r.id),
        )
      : new Set<number>();
    for (const [i, q] of questions.entries()) {
      const values = { position: i, type: q.type, prompt: q.prompt, options: q.options.length ? JSON.stringify(q.options) : null, maxPicks: q.maxPicks, required: q.required };
      if (q.id !== undefined && existing.has(q.id)) await tx.update(platformSurveyQuestions).set(values).where(eq(platformSurveyQuestions.id, q.id));
      else await tx.insert(platformSurveyQuestions).values({ surveyId: survey.id, ...values });
    }
  });
  return NextResponse.json({ ok: true, slug: set.slug ?? survey.slug });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const gate = await requirePlatformApi('staff');
  if ('response' in gate) return gate.response;
  const survey = await loadSurvey(ctx);
  if (!survey) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await db.delete(platformSurveys).where(eq(platformSurveys.id, survey.id));
  return NextResponse.json({ ok: true });
}
