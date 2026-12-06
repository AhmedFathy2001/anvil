import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { platformSurveyResponses, platformSurveys, users } from '@/db/schema';
import { requirePlatformApi } from '@/lib/platformAccess';
import { parseJsonObject, type AnswerMap, type RespondentContext } from '@/lib/platformSurvey';
import { surveyQuestions } from '@/lib/platformSurveyData';

function cell(v: unknown): string {
  const s = v === undefined || v === null ? '' : Array.isArray(v) ? v.join('; ') : String(v);
  // Quote everything, and defuse a leading formula character so a spreadsheet never runs it.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Every response as CSV: one row per person, their context columns, then one column per question. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  const id = Number((await params).id);
  // clan-scope: global -- platform surveys belong to no clan.
  const survey = Number.isInteger(id) ? await db.query.platformSurveys.findFirst({ where: eq(platformSurveys.id, id) }) : null;
  if (!survey) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const questions = await surveyQuestions(survey.id);
  const rows = await db
    .select({ answers: platformSurveyResponses.answers, context: platformSurveyResponses.context, completedAt: platformSurveyResponses.completedAt, updatedAt: platformSurveyResponses.updatedAt, name: users.displayName })
    .from(platformSurveyResponses)
    .leftJoin(users, eq(users.id, platformSurveyResponses.userId))
    .where(eq(platformSurveyResponses.surveyId, survey.id));

  const head = ['Person', 'Finished', 'Updated', 'Clans', 'Top clan role', 'Events joined', 'Supporter tier', 'Uses plugin', 'Account age (days)', ...questions.map((q) => q.prompt)];
  const lines = [head.map(cell).join(',')];
  for (const r of rows) {
    const a = parseJsonObject<AnswerMap>(r.answers) ?? {};
    const c = parseJsonObject<RespondentContext>(r.context);
    lines.push(
      [
        r.name ?? '',
        r.completedAt ? 'yes' : 'no',
        r.updatedAt,
        c?.clans.map((x) => `${x.name} (${x.role})`) ?? [],
        c?.topRole ?? '',
        c?.eventsJoined ?? '',
        c?.supporterTier ?? '',
        c ? (c.usesPlugin ? 'yes' : 'no') : '',
        c?.accountAgeDays ?? '',
        ...questions.map((q) => a[q.id]),
      ]
        .map(cell)
        .join(','),
    );
  }
  return new NextResponse(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="survey-${survey.slug}.csv"`,
    },
  });
}
