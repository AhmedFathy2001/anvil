import { redirect } from 'next/navigation';

import { verifyAdminOrModerator } from '@/lib/auth';
import { clanPrefix, requireClan } from '@/lib/clanContext';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import TrialsAdmin from './TrialsAdmin';

export const dynamic = 'force-dynamic';

// Trials to join the clan (lib/clanTrials): the checklist, and the trials waiting to be graded.
export default async function TrialsPage() {
  const clan = await requireClan();
  if (isCreatorSpace(clan) || !(await verifyAdminOrModerator())) redirect(`${await clanPrefix()}/admin/people`);
  return <TrialsAdmin />;
}
