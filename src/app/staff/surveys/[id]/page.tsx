import SurveyAdminClient from './SurveyAdminClient';

export const dynamic = 'force-dynamic';

export default async function StaffSurveyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const id = Number((await params).id);
  const tab = (await searchParams).tab;
  return <SurveyAdminClient id={id} initialTab={tab === 'questions' || tab === 'settings' ? tab : 'results'} />;
}
