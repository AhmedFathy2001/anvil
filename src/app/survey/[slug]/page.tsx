import { notFound, redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import type { Metadata } from 'next';

import { db } from '@/db';
import { platformSurveyResponses, users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { platformActor } from '@/lib/platformAccess';
import { isSurveyOpen, parseJsonObject, type AnswerMap } from '@/lib/platformSurvey';
import { surveyBySlug, surveyQuestions } from '@/lib/platformSurveyData';
import SurveyTaker from './SurveyTaker';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const s = await surveyBySlug((await params).slug);
  return { title: s && s.status !== 'draft' ? `${s.title} | Anvil` : 'Survey | Anvil', robots: { index: false } };
}

// One of Anvil's surveys (lib/platformSurvey), for signed-in people only. A draft is visible to
// platform staff alone, as a preview that saves nothing.
export default async function SurveyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await verifyUser();
  if (!session) redirect(`/login?return=${encodeURIComponent(`/survey/${slug}`)}`);

  const survey = await surveyBySlug(slug);
  if (!survey) notFound();
  const staff = await platformActor('support');
  if (survey.status === 'draft' && !staff) notFound();

  const [questions, mine, me] = await Promise.all([
    surveyQuestions(survey.id),
    db.query.platformSurveyResponses.findFirst({
      where: and(eq(platformSurveyResponses.surveyId, survey.id), eq(platformSurveyResponses.userId, session.userId)),
      columns: { answers: true, completedAt: true },
    }),
    db.query.users.findFirst({ where: eq(users.id, session.userId), columns: { displayName: true } }),
  ]);

  const open = isSurveyOpen(survey);
  return (
    <div className="mx-auto max-w-xl py-2 sm:py-6">
      <SurveyTaker
        slug={slug}
        title={survey.title}
        intro={survey.intro}
        questions={questions}
        initialAnswers={parseJsonObject<AnswerMap>(mine?.answers) ?? {}}
        completed={!!mine?.completedAt}
        open={open}
        preview={survey.status === 'draft'}
        who={me?.displayName ?? session.username ?? 'you'}
      />
    </div>
  );
}
