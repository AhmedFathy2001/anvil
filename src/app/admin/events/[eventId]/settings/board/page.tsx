import SettingsClient from '../SettingsClient';
import { clientEvent } from '@/lib/clientRows';
import { boardTiles, loadSettings } from '../load';
import { getTierBands } from '@/lib/pluginConfig';

export const dynamic = 'force-dynamic';

/** Settings › Board & play: when tiles are seen and open, the standings curtain, worlds and the rules. */
export default async function BoardSettingsPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { id, event } = await loadSettings((await params).eventId);
  // The HOST's bands: the board's tiles were priced against them.
  const tierBands = event.scoringMode === 'points' ? await getTierBands(event.clanId) : undefined;
  return <SettingsClient event={clientEvent(event)} tiles={await boardTiles(id)} section="board" tierBands={tierBands} />;
}
