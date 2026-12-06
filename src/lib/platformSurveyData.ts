// Loading platform surveys (lib/platformSurvey) from the database: one place, so the page people
// answer on, the API they save to and the staff results read the same shapes.
import { asc, eq } from 'drizzle-orm';

import { db } from '@/db';
import { platformSurveyQuestions, platformSurveys } from '@/db/schema';
import { isQuestionType, parseJsonArray, type PlatformQuestion } from '@/lib/platformSurvey';

export async function surveyBySlug(slug: string) {
  // clan-scope: global -- Anvil's own surveys belong to no clan.
  return db.query.platformSurveys.findFirst({ where: eq(platformSurveys.slug, slug) });
}

export async function surveyQuestions(surveyId: number): Promise<PlatformQuestion[]> {
  const rows = await db
    .select()
    .from(platformSurveyQuestions)
    .where(eq(platformSurveyQuestions.surveyId, surveyId))
    .orderBy(asc(platformSurveyQuestions.position), asc(platformSurveyQuestions.id));
  return rows
    .filter((r) => isQuestionType(r.type))
    .map((r) => ({
      id: r.id,
      type: r.type as PlatformQuestion['type'],
      prompt: r.prompt,
      options: parseJsonArray(r.options),
      maxPicks: r.maxPicks,
      required: r.required,
    }));
}
