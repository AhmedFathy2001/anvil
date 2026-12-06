import SurveysClient from './SurveysClient';

export const dynamic = 'force-dynamic';

/**
 * Anvil's own surveys (lib/platformSurvey). Staff write them here and send the link; people answer at
 * /survey/<slug>, signed in, and each answer carries who they were on Anvil so results can be split
 * by clan, role, events and tier.
 */
export default function StaffSurveysPage() {
  return (
    <div>
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gold">
        <span className="h-6 w-1 rounded-full bg-gold" />
        Surveys
      </h1>
      <p className="mb-6 text-sm text-text-muted">Ask people what they think, then split the answers by who they are. Only signed-in people can answer.</p>
      <SurveysClient />
    </div>
  );
}
