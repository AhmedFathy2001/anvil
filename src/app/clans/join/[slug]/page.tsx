import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { verifyUser } from '@/lib/auth';
import { openSignups } from '@/lib/apexHome';
import { resolveClanBySlug } from '@/lib/clanContext';
import { clanBasePath, clanPathOf } from '@/lib/clanScopedPaths';
import { loadSheet, trialGateFor } from '@/lib/clanTrialsDb';
import { clanVisibilityOf } from '@/lib/clanVisibility';
import { applicantStep, joiningRules } from '@/lib/joining';
import { getDiscordInviteUrl } from '@/lib/pluginConfig';
import JoinClient from './JoinClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const clan = await resolveClanBySlug((await params).slug);
  // Only a public clan's name goes in the tab title: a members-only one's is not for outsiders.
  const named = clan && !clan.platformHidden && clanVisibilityOf(clan.visibility) === 'public';
  return { title: named ? `Joining ${clan.name}` : 'Joining a clan', robots: { index: false } };
}

// Joining a clan, for the person doing it (lib/joining): ask, trial, get in, in. One address the whole
// way, which every notice and Discord message about it opens.
export default async function JoinPage({ params }: { params: Promise<{ slug: string }> }) {
  const clan = await resolveClanBySlug((await params).slug);
  if (!clan || clan.platformHidden || clan.kind === 'creator') notFound();
  // The same gate as the trial's own route (lib/clanTrials trialGate): no page for a clan they may not address.
  const session = await verifyUser();
  const gate = await trialGateFor(clan, { playerId: session?.playerId, userId: session?.userId });
  if (gate === 'hidden') notFound();
  if (gate === 'closed')
    return (
      <main className="mx-auto max-w-3xl px-4 py-8">
        <p className="text-text-muted">{clan.name} isn’t taking you on right now.</p>
      </main>
    );
  const [sheet, rules, at, invite] = await Promise.all([
    loadSheet(clan.id),
    joiningRules(clan.id),
    session?.playerId != null ? applicantStep(clan.id, session.playerId) : null,
    getDiscordInviteUrl(clan.id).catch(() => null),
  ]);
  const step = at?.step ?? 'ask';
  // Only once staff have said yes, and not before a pass where the clan holds it back.
  const mayHaveInvite = step === 'pass' || step === 'in' || (step === 'trial' && rules.invite === 'accept' && !!at?.accepted);
  const events = step === 'in' && session?.playerId != null ? (await openSignups(session.playerId, [clan.id]).catch(() => [])).slice(0, 2) : [];
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <JoinClient
        clan={{ slug: clan.slug, name: clan.name, home: clanBasePath(clan) }}
        step={step}
        rsn={at?.rsn ?? null}
        passed={at?.getIn?.passed ?? false}
        words={at?.getIn?.words ?? null}
        onlineAt={at?.onlineAt ?? null}
        trials={sheet.on}
        invite={mayHaveInvite ? invite : null}
        events={events.map((e) => ({ id: e.eventId, name: e.name, href: clanPathOf(clan, `/events/${e.eventId}`) }))}
        now={Date.now()}
      />
    </main>
  );
}
