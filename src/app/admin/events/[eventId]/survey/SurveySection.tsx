import { db } from '@/db';
import { surveyQuestions, surveyResponses, type events } from '@/db/schema';
import { and, count, eq } from 'drizzle-orm';
import SurveyClient from './SurveyClient';
import { isEventEnded, toQuestionView } from '@/lib/survey';
import { SURVEY_TEMPLATES } from '@/lib/surveyTemplates';

/**
 * The post-event survey (questions, templates, answers), as a section of the event's Overview. It was
 * its own page; the page forwards here now (./page.tsx). The caller has scoped the event to this clan.
 */
export default async function SurveySection({ event }: { event: typeof events.$inferSelect }) {
  const id = event.id;
  const [qRows, [{ c: responseCount }]] = await Promise.all([
    // This builder is the post-event survey's; the sign-up set has its own on the Sign-ups tab.
    db.select().from(surveyQuestions).where(and(eq(surveyQuestions.eventId, id), eq(surveyQuestions.stage, 'post'))),
    db.select({ c: count() }).from(surveyResponses).where(eq(surveyResponses.eventId, id)),
  ]);

  const questions = qRows.sort((a, b) => a.position - b.position).map(toQuestionView);
  const templates = SURVEY_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    questionCount: t.questions.length,
  }));

  return (
    <SurveyClient
      eventId={id}
      ended={isEventEnded(event)}
      initialQuestions={questions}
      responseCount={responseCount}
      templates={templates}
    />
  );
}
