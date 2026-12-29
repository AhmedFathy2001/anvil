import { redirect } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { verifyUser } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { clanHref } from '@/lib/clanPath';
import { atLeast } from '@/lib/clanRoles';
import { loadSheet } from '@/lib/clanTrialsDb';
import { creatorAway } from '@/lib/creatorGuard';
import { SheetEditor } from '../../trials/TrialParts';

export const dynamic = 'force-dynamic';

// The trial checklist, which admins write. The trials themselves are people on the way in: Joining.
export default async function TrialChecklistPage() {
  await creatorAway('/admin/people/joining');
  const clan = await requireClan();
  if (!atLeast((await verifyUser())?.role, 'admin')) redirect(await clanHref('/admin/people/joining#trials'));
  return (
    <div>
      <ClanLink href="/admin/people/joining#rules" className="mb-3 inline-block text-[13.5px] text-gold underline underline-offset-2 hover:text-gold-light">
        Back to Joining
      </ClanLink>
      <h2 className="mb-1 text-[18px] font-semibold">Trial checklist</h2>
      <p className="mb-4 max-w-[64ch] text-[14px] text-text-muted">What you look for in an applicant. They see all of it before they start, and you tick it off as you grade them.</p>
      <SheetEditor initial={await loadSheet(clan.id)} slug={clan.slug} />
    </div>
  );
}
