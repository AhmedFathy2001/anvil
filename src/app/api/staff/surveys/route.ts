import { NextResponse } from 'next/server';
import { desc, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { platformSurveyQuestions, platformSurveyResponses, platformSurveys } from '@/db/schema';
import { requirePlatformApi } from '@/lib/platformAccess';
import { slugify, STARTER_QUESTIONS } from '@/lib/platformSurvey';

// Anvil's own surveys, for platform staff (lib/platformSurvey). Gated here as well as by the /staff
// layout: middleware never covers /api/*.
export async function GET() {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  // clan-scope: global -- platform surveys belong to no clan.
  const rows = await db
    .select({
      id: platformSurveys.id,
      slug: platformSurveys.slug,
      title: platformSurveys.title,
      status: platformSurveys.status,
      closesAt: platformSurveys.closesAt,
      createdAt: platformSurveys.createdAt,
      responses: sql<number>`(select count(*) from ${platformSurveyResponses} r where r.survey_id = ${platformSurveys.id})`.mapWith(Number),
      completed: sql<number>`(select count(*) from ${platformSurveyResponses} r where r.survey_id = ${platformSurveys.id} and r.completed_at is not null)`.mapWith(Number),
    })
    .from(platformSurveys)
    .orderBy(desc(platformSurveys.createdAt));
  return NextResponse.json({ items: rows });
}

/** A new draft survey, seeded with starter questions to edit. */
export async function POST(request: Request) {
  const gate = await requirePlatformApi('staff');
  if ('response' in gate) return gate.response;
  const body = await request.json().catch(() => null);
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : '';
  if (!title) return NextResponse.json({ error: 'Give it a title.' }, { status: 400 });

  const base = slugify(title) || 'survey';
  let slug = base;
  for (let i = 2; await db.query.platformSurveys.findFirst({ where: eq(platformSurveys.slug, slug), columns: { id: true } }); i++) slug = `${base}-${i}`;

  const [row] = await db
    .insert(platformSurveys)
    .values({ slug, title, status: 'draft', createdByUserId: gate.actor.user.userId })
    .returning({ id: platformSurveys.id });
  if (body?.starter !== false) {
    await db.insert(platformSurveyQuestions).values(
      STARTER_QUESTIONS.map((q, i) => ({
        surveyId: row.id,
        position: i,
        type: q.type,
        prompt: q.prompt,
        options: q.options.length ? JSON.stringify(q.options) : null,
        maxPicks: q.maxPicks,
        required: q.required,
      })),
    );
  }
  return NextResponse.json({ ok: true, id: row.id, slug });
}

