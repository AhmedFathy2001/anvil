import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { requirePlatformPage } from '@/lib/platformAccess';
import { platformToolGroups } from '@/lib/platformNav';

export const dynamic = 'force-dynamic';

/** What each tool is for, said once here so the Tools row can stay one word. */
const ABOUT: Record<string, string> = {
  '/staff/health': 'Activity, plugin versions in use, Discord trouble and errors.',
  '/staff/analytics': 'Visits, where people come from and where onboarding stalls.',
  '/staff/guides': 'The guide library, and the task and board library.',
  '/staff/releases': 'Site and plugin releases, and their notes.',
  '/staff/notices': 'Notices shown to everyone, or to some.',
  '/staff/discover': 'The tips the plugin panel shows on Discover.',
  '/staff/discord': "Anvil's own Discord server, and the plugin event chat switch.",
  '/staff/boards': 'Clan boards, goal boards, and the ones prepared for creators.',
  '/staff/prepared': 'Creator spaces built by Anvil and handed over with a claim link.',
  '/staff/lab': 'Try any tile kind on your own account without a real bingo.',
  '/staff/chat-patterns': 'The chat lines every plugin reads, and the game-mode lines.',
  '/staff/recording': 'The switch for replays, live streams, voice and Anvil Reel.',
  '/staff/rollouts': 'Try a new kind of event on a few clans before everyone.',
  '/staff/highlights': 'Clips of streamed events, and the ones hosts let Anvil promote.',
  '/staff/audit': 'What every operator did, and when.',
};

/** The Tools row's own page: every tool, with a line on what it is for. */
export default async function StaffToolsPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  return (
    <div>
      <h1 className="text-2xl font-semibold">Tools</h1>
      <p className="mt-1.5 text-sm text-text-muted">Everything set up once and looked at now and then.</p>
      {platformToolGroups(actor.role === 'root').map((g) => (
        <section key={g.label} className="mt-6">
          <h2 className="mb-2 text-[15px] font-semibold text-gold-light">{g.label}</h2>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {g.tools.map((t) => (
              <ClanLink key={t.href} href={t.href} className="rounded-xl border border-card-border bg-card-bg px-4 py-3 transition-colors hover:border-gold/40">
                <div className="text-[14px] font-semibold text-foreground">{t.label}</div>
                <div className="mt-1 text-[12.5px] leading-snug text-text-muted">{ABOUT[t.href] ?? ''}</div>
              </ClanLink>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
