'use client';

import { useEffect, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { useSaveBar } from './SaveBar';
import SettingsCard from './SettingsCard';
import { SettingRow, Switch } from './controls';

/** What api/admin/events/[id]/chat-feed answers with. */
interface ChatState {
  chatFeed: boolean;
  chatEnabled: boolean;
  chatPaused: boolean;
  staffReadTeamChats: boolean;
  chatPlatformOn: boolean;
  standingsHidden: boolean;
  chatTag: string | null;
  chatTagDerived: string;
  chatTagMax: number;
}

type Draft = Pick<ChatState, 'chatEnabled' | 'staffReadTeamChats' | 'chatFeed'> & { chatTag: string };

const draftOf = (s: ChatState): Draft => ({ chatEnabled: s.chatEnabled, staffReadTeamChats: s.staffReadTeamChats, chatFeed: s.chatFeed, chatTag: s.chatTag ?? '' });

/**
 * Settings › Chat: everything about talking on this board, in one place. It was a card on the
 * event's Discord page. The switches (event chat, team-chat privacy, the drops feed, the chatbox
 * tag) save with the tab's save bar; Pause is a live moderation action and takes effect at once.
 * All of it goes through api/admin/events/[id]/chat-feed, which audit-logs the pause and the
 * team-chat privacy change (lib/eventChat).
 */
export default function ChatSettingsPanel({ eventId, creator }: { eventId: number; creator: boolean }) {
  const [state, setState] = useState<ChatState | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState<string | null>(null);

  useEffect(() => {
    clanFetch(`/api/admin/events/${eventId}/chat-feed`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: ChatState) => {
        setState(d);
        setDraft(draftOf(d));
      })
      .catch(() => setError('Couldn’t load the chat settings.'));
  }, [eventId]);

  const saved = state ? draftOf(state) : null;
  const patch: Record<string, unknown> = {};
  if (state && draft && saved) {
    if (draft.chatEnabled !== saved.chatEnabled) patch.chatEnabled = draft.chatEnabled;
    if (draft.staffReadTeamChats !== saved.staffReadTeamChats) patch.staffReadTeamChats = draft.staffReadTeamChats;
    if (draft.chatFeed !== saved.chatFeed) patch.chatFeed = draft.chatFeed;
    if (draft.chatTag.trim() !== saved.chatTag) patch.chatTag = draft.chatTag.trim() || null;
  }
  const dirty = Object.keys(patch).length > 0;

  async function put(body: Record<string, unknown>): Promise<ChatState> {
    const res = await clanFetch(`/api/admin/events/${eventId}/chat-feed`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Couldn’t save.');
    return data as ChatState;
  }

  async function save(): Promise<boolean> {
    if (!dirty) return true;
    setError(null);
    try {
      const next = await put(patch);
      setState(next);
      setDraft(draftOf(next));
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  // One save bar per settings tab (settings/SaveBar); its own Save button only outside one.
  const inBar = useSaveBar('chat', 'Chat', dirty, save, () => {
    if (state) setDraft(draftOf(state));
    setError(null);
  });

  async function setPaused(paused: boolean) {
    if (!state) return;
    setPausing(true);
    setPauseError(null);
    try {
      const next = await put({ chatPaused: paused });
      setState(next);
      // Keep any unsaved switches as they are; only the pause moved.
      setDraft((d) => d ?? draftOf(next));
    } catch (err) {
      setPauseError((err as Error).message);
    } finally {
      setPausing(false);
    }
  }

  if (!state || !draft) {
    return error ? <p className="text-sm text-accent-red">{error}</p> : <p className="text-sm text-text-muted">Loading…</p>;
  }

  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const tagShown = draft.chatTag.trim() || state.chatTagDerived;

  return (
    <>
      <div id="event-chat" className="scroll-mt-28 rounded-xl">
        <SettingsCard
          title="Event chat"
          description="A private channel for this board only, in the plugin’s Feed tab: its players, plus your mods and admins. Players can also talk to just their team. On for new boards."
          aside={
            !state.chatPlatformOn ? (
              <p className="text-[12.5px] text-accent-red">Anvil has event chat switched off everywhere right now. Your choice here is kept for when it is back.</p>
            ) : undefined
          }
          flush
        >
          <SettingRow
            title="Let this board’s players chat in the plugin"
            hint="Links and gold adverts are blocked, and the chat slows itself down when it gets busy. Messages are deleted a week after the event ends."
          >
            <Switch on={draft.chatEnabled} onChange={(on) => set({ chatEnabled: on })} label="Event chat" />
          </SettingRow>
          {draft.chatEnabled && (
            <SettingRow
              stack
              title="Chatbox tag"
              hint={
                <>
                  Players also see this chat in the game chatbox, as &ldquo;[{tagShown} · Team] Name: …&rdquo;. Up to {state.chatTagMax} characters; leave it
                  empty to use &ldquo;{state.chatTagDerived}&rdquo;.
                </>
              }
            >
              <Input
                id="event-chat-tag"
                aria-label="Chatbox tag"
                className="max-w-xs"
                maxLength={state.chatTagMax}
                placeholder={state.chatTagDerived}
                value={draft.chatTag}
                onChange={(e) => set({ chatTag: e.target.value })}
              />
            </SettingRow>
          )}
        </SettingsCard>
      </div>

      <div id="team-chats" className="scroll-mt-28 rounded-xl">
        <SettingsCard title="Team chats" description="Who can read each team’s own channel. Changes are recorded in the clan’s audit log." flush>
          <SettingRow
            title="Staff can read every team’s chat"
            hint="On by default: your mods and admins can read and moderate every team’s own channel. Turn it off to keep team chats private from staff who play: staff who play on a team then see only their own team’s chat. Staff who aren’t playing on this board still see every team’s chat, so they can moderate. All teams and Announcements stay as they are, and players are told staff playing here can’t read other teams’ chats. Anvil staff can always read team chats to handle abuse reports."
          >
            <Switch on={draft.staffReadTeamChats} onChange={(on) => set({ staffReadTeamChats: on })} label="Staff can read every team’s chat" />
          </SettingRow>
        </SettingsCard>
      </div>

      <div id="pause-chat" className="scroll-mt-28 rounded-xl">
        <SettingsCard
          title="Pause chat"
          description="Read-only for everyone except you and your mods, straight away: for a spam wave or a raid. Announcements still post. This takes effect at once, without the save bar."
          aside={
            state.chatPaused ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-red/40 bg-accent-red/10 px-2.5 py-0.5 text-[12px] font-medium text-accent-red">
                Paused now
              </span>
            ) : undefined
          }
        >
          {state.chatEnabled ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={pausing}
                onClick={() => void setPaused(!state.chatPaused)}
                className={`min-h-10 rounded-lg px-4 text-sm font-semibold transition-colors disabled:opacity-50 ${
                  state.chatPaused ? 'bg-gold text-brown-dark hover:bg-gold-light' : 'border border-accent-red/40 text-accent-red hover:bg-accent-red/10'
                }`}
              >
                {pausing ? 'Saving…' : state.chatPaused ? 'Reopen chat' : 'Pause chat now'}
              </button>
              <span className="text-[13px] text-text-muted">{state.chatPaused ? 'Only staff can post until you reopen it.' : 'Chat is open.'}</span>
            </div>
          ) : (
            <p className="text-[13px] text-text-muted">Event chat is off for this board, so there is nothing to pause.</p>
          )}
          {pauseError && <p className="mt-2 text-[12px] text-accent-red">{pauseError}</p>}
        </SettingsCard>
      </div>

      <div id="chat-feed" className="scroll-mt-28 rounded-xl">
        <SettingsCard title="In-game drops feed" description="Other teams’ big moments in players’ RuneLite chat, separate from the event chat." flush>
          <SettingRow
            title="Show every team’s drops and tile completions in players’ RuneLite chat"
            hint={`Off by default. When on, everyone on this board (${creator ? 'every team, every player' : 'every team, guests from other clans included'}) sees the others’ notable drops and completed tiles in their chat while the event runs. Players can still turn the feed off in the plugin, and choose what they see on their profile.`}
          >
            <Switch on={draft.chatFeed} onChange={(on) => set({ chatFeed: on })} label="In-game drops feed" />
          </SettingRow>
          {draft.chatFeed && state.standingsHidden && (
            <SettingRow hint="Standings are hidden right now, so each player only hears their own team until they are revealed." />
          )}
        </SettingsCard>
      </div>

      <div id="chat-moderation" className="scroll-mt-28 rounded-xl">
        <SettingsCard
          title="Moderation"
          description="Mods can delete a message or mute someone by right-clicking a line in the plugin. The moderation page has the rest."
        >
          {state.chatEnabled ? (
            <div className="flex flex-wrap items-center gap-3">
              <ClanLink
                href={`/events/${eventId}/chat`}
                className="inline-flex min-h-10 items-center rounded-lg border border-gold/30 bg-gold/10 px-4 text-sm font-medium text-gold transition-colors hover:bg-gold/20"
              >
                Open the moderation page →
              </ClanLink>
              <span className="text-[13px] text-text-muted">Time out or ban people, lift mutes and filter the chat by channel.</span>
            </div>
          ) : (
            <p className="text-[13px] text-text-muted">Turn event chat on (and save) to moderate it here.</p>
          )}
        </SettingsCard>
      </div>

      {error && <p className="text-[12.5px] text-accent-red">{error}</p>}
      {!inBar && dirty && (
        <button
          type="button"
          onClick={() => void save()}
          className="min-h-10 rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark hover:bg-gold-light"
        >
          Save
        </button>
      )}
    </>
  );
}
