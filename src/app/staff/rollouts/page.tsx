import { notFound } from 'next/navigation';

import { requirePlatformPage } from '@/lib/platformAccess';
import { eventTypeRollouts, rolloutClans } from '@/lib/eventTypeRollout';
import { FORMAT_CARDS } from '@/lib/formatCatalog';
import RolloutsForm from './RolloutsForm';

export const dynamic = 'force-dynamic';

/**
 * Event type rollout (lib/eventTypeRollout): try a new kind of event on a few clans, our own first,
 * before every clan can create it. Read by every operator, changed by root only; each change is in
 * the operator log.
 */
export default async function StaffRolloutsPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const map = await eventTypeRollouts(true);
  const named = await rolloutClans(map);
  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gold">
        <span className="h-6 w-1 rounded-full bg-gold" />
        Event type rollout
      </h1>
      <p className="mb-6 text-sm text-text-muted">
        Hold a kind of event back while you try it. &ldquo;Only these clans&rdquo; shows it on the New event picker for the clans you name and
        nobody else; &ldquo;Nobody&rdquo; hides it everywhere. Creating one is refused too. Boards already made keep working. This is per
        server, so beta and production are set separately.
      </p>
      <RolloutsForm
        types={FORMAT_CARDS.map((f) => ({ key: f.key, name: f.name, group: f.group }))}
        initial={map}
        initialClans={named}
        canWrite={actor.role === 'root'}
      />
    </div>
  );
}
