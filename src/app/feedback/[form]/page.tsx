import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { verifyUser } from '@/lib/auth';
import { FORM_SLUGS, KIND_LABEL } from '@/lib/feedbackForms';
import { BugForm, FeatureForm, GeneralForm } from '../FeedbackForms';

export const dynamic = 'force-dynamic';

// One form on its own address, so a link can be sent for just that form: /feedback/bug,
// /feedback/general, /feedback/feature. Open to anyone; signing in only adds who sent it.
export async function generateMetadata({ params }: { params: Promise<{ form: string }> }): Promise<Metadata> {
  const kind = FORM_SLUGS[(await params).form];
  return { title: kind ? `${KIND_LABEL[kind]} | Anvil` : 'Feedback | Anvil' };
}

export default async function FeedbackFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ form: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const kind = FORM_SLUGS[(await params).form];
  if (!kind) notFound();
  const session = await verifyUser();
  const from = (await searchParams).from?.slice(0, 300) ?? null;
  const props = { signedIn: !!session, from };
  return (
    <div className="mx-auto max-w-2xl py-4 sm:py-8">
      {kind === 'bug' ? <BugForm {...props} /> : kind === 'feature' ? <FeatureForm {...props} /> : <GeneralForm {...props} />}
    </div>
  );
}
