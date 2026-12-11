import type { Metadata } from 'next';

import { discordClientId } from '@/lib/discord-oauth';
import ActivityApp from './ActivityApp';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Anvil', robots: { index: false } };

/**
 * The Discord Activity (lib/discordActivity): what Discord loads when someone opens Anvil in a call.
 * The client starts Discord's SDK, signs the person in with Discord (the same login as the site),
 * and shows what the server's clan has running; each thing opens the site's own page inside.
 */
export default function ActivityPage() {
  return <ActivityApp clientId={discordClientId()} />;
}
