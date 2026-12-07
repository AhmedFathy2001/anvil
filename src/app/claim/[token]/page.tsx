import { redirect } from 'next/navigation';

import ClanLink from '@/components/ClanLink';

import { verifyUser } from '@/lib/auth';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { handoverForToken } from '@/lib/spaceHandovers';
import { channelUrl, claimLinkLive, cleanClaimToken, isHandoverPlatform, PLATFORM_LABELS } from '@/lib/spaceHandoverRules';
import ClaimClient from './ClaimClient';

export const dynamic = 'force-dynamic';

/**
 * A creator claiming the space Anvil prepared for them (lib/spaceHandovers). Signed in only: the
 * claim is tied to a Discord login. The page says up front what will prove the channel.
 */
export default async function ClaimPage({ params }: { params: Promise<{ token: string }> }) {
  const raw = (await params).token;
  const session = await verifyUser();
  if (!session?.userId) redirect(`/login?return=${encodeURIComponent(`/claim/${raw}`)}`);
  const token = cleanClaimToken(raw);
  const found = token ? await handoverForToken(token) : null;
  const shell = (body: React.ReactNode) => (
    <main className="mx-auto max-w-lg px-4 py-12">
      <div className="space-y-4 rounded-xl border border-card-border bg-card-bg p-6">{body}</div>
    </main>
  );
  if (!found || found.h.status === 'revoked' || !claimLinkLive(found.h.expiresAt)) {
    return shell(<p className="text-sm text-text-muted">This link is not in use any more. Ask Anvil for a new one.</p>);
  }
  const { h, clanName, clanSlug } = found;
  const space = clanPathOf({ slug: clanSlug, kind: 'creator' });
  if (h.status === 'claimed') {
    return shell(<p className="text-sm text-text-muted">This space has already been handed over. <ClanLink className="text-gold hover:underline" href={space}>Open it</ClanLink>.</p>);
  }
  const platform = isHandoverPlatform(h.platform) ? h.platform : null;
  return shell(
    <>
      <h1 className="flex items-center gap-2 text-xl font-bold text-gold">
        <span className="h-5 w-1 rounded-full bg-gold" /> Your space on Anvil
      </h1>
      <p className="text-sm text-foreground">
        Anvil set up <ClanLink className="text-gold hover:underline" href={space}>{clanName}</ClanLink> for you, boards and all. Claim it and it is yours:
        you own it, you can change anything, and Anvil steps out.
      </p>
      {platform && h.channel ? (
        <p className="text-sm text-text-muted">
          It was made for <a className="text-gold hover:underline" href={/* clan-prefix: platform — an external stream channel */ channelUrl(platform, h.channel)} target="_blank" rel="noreferrer">{PLATFORM_LABELS[platform]}: {h.channel}</a>.
          If that channel is connected to your Anvil account (<a className="text-gold hover:underline" href="/settings/connections">Settings, Connections</a>),
          it is yours the moment you claim. Otherwise Anvil checks it is you first, usually within a day.
        </p>
      ) : (
        <p className="text-sm text-text-muted">Anvil checks it is you before handing it over, usually within a day.</p>
      )}
      <ClaimClient token={raw} waiting={h.status === 'pending' && h.claimantUserId === session.userId} />
    </>,
  );
}
