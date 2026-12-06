import ChatSettingsPanel from '../ChatSettingsPanel';
import { loadSettings } from '../load';

export const dynamic = 'force-dynamic';

/**
 * Settings › Chat: the board's event chat (on or off, its chatbox tag), whether staff read every
 * team's chat, pausing it, the in-game drops feed, and the way to the moderation page. It was a card
 * on the event's Discord page; both a creator space and a clan have the tab.
 */
export default async function ChatSettingsPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { id, kind, isAdmin } = await loadSettings((await params).eventId);
  if (!isAdmin) return <p className="text-sm text-text-muted">Chat is set by the {kind.creator ? 'space' : 'clan'}&rsquo;s admins.</p>;
  return <ChatSettingsPanel eventId={id} creator={kind.creator} />;
}
