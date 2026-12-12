import { hasPlatformRole } from '@/lib/clanRoles';
import { DISCOVER_TIPS } from '@/lib/discoverRules';
import { discoverStats, discoverTipList } from '@/lib/discover';
import { requirePlatformPage } from '@/lib/platformAccess';
import DiscoverClient from './DiscoverClient';

export const dynamic = 'force-dynamic';

/**
 * The Discover tips the plugin panel shows (lib/discover): one at a time, picked by the site from what
 * a person has and hasn't used. Staff reword them and switch them on or off; who sees which, and where
 * each links, is code (lib/discoverRules).
 */
export default async function StaffDiscoverPage() {
  const actor = await requirePlatformPage('support');
  const [tips, stats] = await Promise.all([discoverTipList(undefined, true), discoverStats()]);
  const builtIn = new Map(DISCOVER_TIPS.map((t) => [t.key, t]));
  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gold">
        <span className="h-6 w-1 rounded-full bg-gold" />
        Discover tips
      </h1>
      <p className="mb-2 text-sm text-text-muted">
        One small tip at a time at the foot of the Anvil panel&rsquo;s home page, under everything else. The site picks it from what the person
        has used: no Anvil Reel gets the Reel tip, Reel but never live gets Go live, and so on. Text only in game, plus one link to its page
        here.
      </p>
      <p className="mb-6 text-sm text-text-muted">
        {stats.off} {stats.off === 1 ? 'person has' : 'people have'} turned tips off.
      </p>
      <DiscoverClient
        canWrite={!!actor && hasPlatformRole(actor.role, 'staff')}
        tips={tips.map((t) => {
          const b = builtIn.get(t.key)!;
          return {
            key: t.key,
            title: t.title,
            body: t.body,
            how: t.how,
            enabled: t.enabled,
            path: t.path,
            nudge: !!t.nudge,
            edited: t.title !== b.title || t.body !== b.body || t.how !== b.how || t.enabled !== b.enabled,
            hiddenBy: stats.hidden[t.key] ?? 0,
          };
        })}
      />
    </div>
  );
}
