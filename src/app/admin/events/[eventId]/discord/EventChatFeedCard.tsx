'use client';

import { useEffect, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';

/**
 * The board's in-game chat feed switch (lib/chatFeed). Saves on toggle, like the clan's settings.
 */
export default function EventChatFeedCard({ eventId, creator = false }: { eventId: number; creator?: boolean }) {
  const [state, setState] = useState<{
    chatFeed: boolean;
    chatEnabled: boolean;
    chatPaused: boolean;
    staffReadTeamChats: boolean;
    chatPlatformOn: boolean;
    standingsHidden: boolean;
    chatTag: string | null;
    chatTagDerived: string;
    chatTagMax: number;
  } | null>(null);
  // The chatbox tag being typed; saved on blur or Enter.
  const [tag, setTag] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    clanFetch(`/api/admin/events/${eventId}/chat-feed`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setState(d))
      .catch(() => setError('Could not load'));
  }, [eventId]);

  async function save(patch: Partial<{ chatFeed: boolean; chatEnabled: boolean; chatPaused: boolean; staffReadTeamChats: boolean; chatTag: string | null }>) {
    if (!state) return;
    const before = state;
    setState({ ...state, ...patch });
    setSaving(true);
    setError(null);
    try {
      const res = await clanFetch(`/api/admin/events/${eventId}/chat-feed`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to save');
      setState(await res.json());
      setTag(null);
    } catch (err) {
      setState(before);
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-card-border bg-card-bg p-5">
      <div className="mb-3 flex items-center gap-2">
        <span className="h-5 w-1 rounded-full bg-gold" />
        <h2 className="text-base font-semibold text-foreground">In-game chat feed</h2>
      </div>
      {state ? (
        <Checkbox
          checked={state.chatFeed}
          disabled={saving}
          onChange={(v) => save({ chatFeed: v })}
          label="Show every team's drops and tile completions in players' RuneLite chat"
          description={`Off by default. When on, everyone on this board — ${creator ? 'every team, every player' : 'every team, guests from other clans included'} — sees the others' notable drops and completed tiles in their chat while the event runs. Players can still turn the feed off in the plugin, and choose what they see on their profile.`}
        />
      ) : (
        <p className="text-sm text-text-muted">Loading…</p>
      )}
      {state?.chatFeed && state.standingsHidden && (
        <p className="mt-3 text-xs text-text-muted">
          Standings are hidden right now, so each player only hears their own team until they are revealed.
        </p>
      )}
      {state?.chatPlatformOn && (
        <div className="mt-5 border-t border-card-border/60 pt-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-foreground">Event chat</h3>
            {state.chatEnabled && (
              <ClanLink
                href={`/events/${eventId}/chat`}
                className="text-xs font-medium px-2.5 py-1 rounded-md border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors"
              >
                Moderate chat →
              </ClanLink>
            )}
          </div>
          <Checkbox
            checked={state.chatEnabled}
            disabled={saving}
            onChange={(v) => save({ chatEnabled: v })}
            label="Let this board's players chat in the plugin's Feed tab"
            description="A private channel for this event only: its players, plus your clan's mods and admins. Players can also talk to just their team. Mods can delete messages and mute people by right-clicking a line, or time out and ban people from the moderation page; links and gold adverts are blocked, and the chat slows itself down when it gets busy. Messages are deleted a week after the event ends."
          />
          {state.chatEnabled && (
            <div className="mt-3">
              <label className="block text-sm font-medium text-foreground" htmlFor="event-chat-tag">
                Chatbox tag
              </label>
              <p className="mb-1.5 text-xs text-text-muted">
                Players also see this chat in the game chatbox, as &ldquo;[{(tag ?? state.chatTag) || state.chatTagDerived} · Team] Name: …&rdquo;.
                Up to {state.chatTagMax} characters; leave it empty to use &ldquo;{state.chatTagDerived}&rdquo;.
              </p>
              <Input
                id="event-chat-tag"
                className="max-w-xs"
                maxLength={state.chatTagMax}
                placeholder={state.chatTagDerived}
                value={tag ?? state.chatTag ?? ''}
                disabled={saving}
                onChange={(e) => setTag(e.target.value)}
                onBlur={() => tag != null && tag.trim() !== (state.chatTag ?? '') && save({ chatTag: tag.trim() || null })}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            </div>
          )}
          {state.chatEnabled && (
            <div className="mt-3">
              <Checkbox
                checked={state.chatPaused}
                disabled={saving}
                onChange={(v) => save({ chatPaused: v })}
                label="Pause chat"
                description="Read-only for everyone except you and your mods, straight away. Untick to reopen."
              />
            </div>
          )}
          {state.chatEnabled && (
            <div className="mt-3">
              <Checkbox
                checked={state.staffReadTeamChats}
                disabled={saving}
                onChange={(v) => save({ staffReadTeamChats: v })}
                label="Staff can read every team's chat"
                description="On by default: your mods and admins can read and moderate every team's own channel. Untick to keep team chats private from staff who play: staff who play on a team then see only their own team's chat. Staff who aren't playing on this board still see every team's chat, so they can moderate. All teams and Announcements stay as they are, and players are told staff playing here can't read other teams' chats. Anvil staff can always read team chats to handle abuse reports."
              />
            </div>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-xs text-accent-red">{error}</p>}
    </section>
  );
}
