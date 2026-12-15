'use client';

import { overlayNoteLine } from '@/lib/replay3d/overlays/overlayMap';
import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import CopyLinkButton from '@/components/CopyLinkButton';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import TitleEditor from '@/components/TitleEditor';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import PublicReplaySwitch from '@/components/live/PublicReplaySwitch';
import {
  END_LIVE_CONFIRM,
  HOST_DELAY_MAX_S,
  HOST_DELAY_PRESETS,
  VOICE_DELAY_NOTE,
  delayChoice,
  hostBadge,
  selfViewNote,
  visibilityChoices,
  type HostRole,
} from '@/lib/liveHostRules';
import { LIVE_VISIBILITY_LABELS, delayLabel, type LiveVisibility } from '@/lib/liveStreamRules';
import { voiceOn } from '@/lib/voice/voiceDropped';

/** What the watch page hands the host bar (lib/liveHost HostView, read on the server). */
export interface LiveHost {
  role: HostRole;
  visibility: LiveVisibility;
  delayS: number;
  hasClan: boolean;
  defaultPublic: boolean;
  live: boolean;
  path: string;
  /** "Keep a replay" is on (lib/liveReplay, lib/liveKeep); read with the stream on the page. */
  publicReplay?: boolean;
  /** The streamer only: why saving the replay stopped early (lib/liveKeepRules keepStopNote), or null. */
  keepStop?: string | null;
  /** The streamer only: plugins on their screen the site doesn't redraw yet (lib/overlayGaps). */
  notDrawn?: string[];
  /** The stream's title (drizzle/0384, lib/replayTitle), null for none. */
  title?: string | null;
}

/** The voice kinds playing on the stream now (what its viewers hear: the player's live voice). */
export type LiveVoiceKind = 'mic' | 'pc';

/**
 * The header badge for the streamer ("You're live") or one of their mods ("Mod"), with how many watch.
 * Shown only when the page's server said who they are.
 */
export function LiveHostBadge({ role, live, viewers }: { role: HostRole; live: boolean; viewers: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-gold/50 bg-gold/15 px-2 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-[0.1em] text-gold"
      data-testid="live-host-badge"
      title={role === 'owner' ? 'This is your stream' : 'You moderate this stream'}
    >
      {hostBadge(role, live)}
      <span className="font-normal normal-case tracking-normal text-gold/80">{viewers === 1 ? '1 watching' : `${viewers} watching`}</span>
    </span>
  );
}

const DELAY_OPTIONS = [
  ...HOST_DELAY_PRESETS.map((s) => ({ value: String(s), label: delayLabel(s) })),
  { value: 'custom', label: 'Custom' },
];

const CHIP = 'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold';

/**
 * The host bar under the live page's header: for the streamer, the stream's delay and who may watch
 * (POST /api/live/:key/host, checked there), a copy of its link, voice, End live, and a note that what
 * they see is their own stream behind its delay. A mod sees the same facts, read only, and where to
 * moderate. `onDelay` tells the page the new delay (its own labels).
 */
export default function LiveHostBar({
  streamKey,
  host: initial,
  ended,
  voice,
  onDelay,
  onTitle,
}: {
  streamKey: string;
  host: LiveHost;
  ended: boolean;
  voice: readonly LiveVoiceKind[];
  onDelay?: (delayMs: number) => void;
  /** The streamer saved a new title (null: cleared), for the page's header. */
  onTitle?: (title: string | null) => void;
}) {
  const [host, setHost] = useState(initial);
  const [custom, setCustom] = useState(delayChoice(initial.delayS) === 'custom');
  const [draft, setDraft] = useState(initial.delayS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const owner = host.role === 'owner';
  const canChange = owner && host.live && !ended;
  const choices = visibilityChoices(host);
  const locked = choices.filter((c) => c.disabled && c.why).map((c) => c.why!);

  const save = async (change: { delayS?: number; visibility?: LiveVisibility }) => {
    setBusy(true);
    setMsg(null);
    const r = await clanFetch(`/api/live/${streamKey}/host`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { error?: string; visibility?: LiveVisibility; delayS?: number; path?: string; raised?: boolean } | null) : null;
    setBusy(false);
    if (!r?.ok || !j || j.delayS == null || !j.visibility) {
      setMsg({ text: j?.error ?? 'Could not reach Anvil.', bad: true });
      return;
    }
    setHost((h) => ({ ...h, visibility: j.visibility!, delayS: j.delayS!, path: j.path ?? h.path }));
    setDraft(j.delayS);
    onDelay?.(j.delayS * 1000);
    setMsg({ text: j.raised && voiceOn() && voice.length ? `Saved. ${VOICE_DELAY_NOTE}` : 'Saved.', bad: false });
  };

  // The stream's title (POST {title}, lib/replayTitle): the error to show, or null when saved.
  const saveTitle = async (next: string | null): Promise<string | null> => {
    const r = await clanFetch(`/api/live/${streamKey}/host`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: next }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { error?: string; title?: string | null } | null) : null;
    if (!r?.ok || !j || j.title === undefined) return j?.error ?? 'Could not reach Anvil.';
    setHost((h) => ({ ...h, title: j.title }));
    onTitle?.(j.title ?? null);
    return null;
  };

  const pickDelay = (v: string) => {
    if (v === 'custom') {
      setCustom(true);
      return;
    }
    setCustom(false);
    void save({ delayS: Number(v) });
  };

  return (
    <section className="shrink-0 border-b border-card-border bg-gold/[0.04] px-3 py-2" data-testid="live-host-bar" aria-label={owner ? 'Your stream' : 'Moderating this stream'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {owner && (
          <span className="flex min-w-0 items-center gap-2 text-xs text-text-muted" data-testid="live-host-title">
            Title
            <TitleEditor value={host.title ?? null} shown={host.title ?? null} placeholder="Name this stream" label="Title" onSave={saveTitle} textClassName="max-w-[16rem] text-foreground" />
          </span>
        )}
        {owner ? (
          <>
            <label className="flex items-center gap-2 text-xs text-text-muted">
              Delay
              <Select
                value={custom ? 'custom' : delayChoice(host.delayS)}
                onChange={pickDelay}
                options={DELAY_OPTIONS}
                disabled={!canChange || busy}
                ariaLabel="Stream delay"
                className="w-32"
              />
            </label>
            {custom && (
              <span className="flex items-center gap-2 text-xs text-text-muted" data-testid="live-host-custom">
                <NumberInput value={draft} onChange={setDraft} min={0} max={HOST_DELAY_MAX_S} disabled={!canChange || busy} aria-label="Delay in seconds" className="w-20 py-1.5" />
                seconds
                <button
                  type="button"
                  onClick={() => void save({ delayS: Math.max(0, Math.min(HOST_DELAY_MAX_S, Math.round(draft))) })}
                  disabled={!canChange || busy}
                  className="rounded-md border border-gold/50 px-2.5 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10 disabled:opacity-50"
                >
                  Set
                </button>
              </span>
            )}
            <label className="flex items-center gap-2 text-xs text-text-muted">
              Who can watch
              <Select
                value={host.visibility}
                onChange={(v) => void save({ visibility: v as LiveVisibility })}
                options={choices.map((c) => ({ value: c.value, label: c.label, disabled: c.disabled }))}
                disabled={!canChange || busy}
                ariaLabel="Who can watch"
                className="w-52"
              />
            </label>
          </>
        ) : (
          <p className="text-xs text-text-muted" data-testid="live-host-facts">
            {delayLabel(host.delayS)}. {LIVE_VISIBILITY_LABELS[host.visibility]}. Only the streamer can change these.
          </p>
        )}
        <CopyLinkButton path={host.path} label="Copy link" className="inline-flex h-8 items-center rounded-md border border-card-border px-2.5 text-xs text-white/80 hover:border-gold/50 hover:text-gold" />
        {owner && voiceOn() && <VoiceControl kinds={voice} />}
        {owner && <EndLive streamKey={streamKey} disabled={!canChange} onEnded={() => setHost((h) => ({ ...h, live: false }))} />}
        {owner && <PublicReplaySwitch streamKey={streamKey} initial={!!host.publicReplay} visibility={host.visibility} live={host.live && !ended} initialStop={host.keepStop ?? null} />}
        <p className="ml-auto text-xs text-text-muted" data-testid="live-host-note">
          {owner ? selfViewNote(host.delayS) : 'You’re a mod here. Use a chat line’s Options, or the Moderation tab beside the chat.'}
        </p>
        {owner && host.notDrawn && host.notDrawn.length > 0 && (
          <p className="w-full text-right text-[11px] text-text-muted/70" title={host.notDrawn.join(', ')} data-testid="live-host-not-drawn">
            {overlayNoteLine(host.notDrawn)}
          </p>
        )}
      </div>
      {owner && (msg || locked.length > 0) && (
        <div className="mt-1.5 space-y-0.5 text-[11px]">
          {msg && <p className={msg.bad ? 'text-accent-red' : 'text-text-muted'}>{msg.text}</p>}
          {canChange && locked.map((w) => <p key={w} className="text-text-muted">{w}</p>)}
        </div>
      )}
    </section>
  );
}

/** Voice on the stream: what is playing now ("Mic on", "PC audio on"), else the way to add it (/live/voice). */
function VoiceControl({ kinds }: { kinds: readonly LiveVoiceKind[] }) {
  const on = (['mic', 'pc'] as const).filter((k) => kinds.includes(k));
  return (
    <span className="flex items-center gap-1.5" data-testid="live-host-voice">
      {on.map((k) => (
        <span key={k} className={`${CHIP} border-accent-green-light/40 bg-accent-green-light/10 text-accent-green-light`}>
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-green-light" />
          {k === 'mic' ? 'Mic on' : 'PC audio on'}
        </span>
      ))}
      <ClanLink
        href="/live/voice"
        target="_blank"
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gold/50 px-2.5 text-xs font-semibold text-gold hover:bg-gold/10"
        title="Opens the voice page: it sends your mic and PC audio with the stream, behind the same delay"
      >
        <Icon name="mic" size={13} />
        {on.length ? 'Voice' : 'Add voice'}
      </ClanLink>
    </span>
  );
}

/** End live, with a confirm: the stream ends on Anvil now and the streamer's Reel is told to stop (POST /api/live/:key/end). */
function EndLive({ streamKey, disabled, onEnded }: { streamKey: string; disabled: boolean; onEnded: () => void }) {
  const { confirm } = useDialog();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = async () => {
    if (!(await confirm({ title: 'End your live stream?', body: END_LIVE_CONFIRM, confirmLabel: 'End live', tone: 'danger' }))) return;
    setBusy(true);
    setErr(null);
    const r = await clanFetch(`/api/live/${streamKey}/end`, { method: 'POST' }).catch(() => null);
    setBusy(false);
    if (!r?.ok) setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Could not reach Anvil.');
    else onEnded();
  };
  return (
    <span className="inline-flex items-center gap-2" data-testid="live-host-end">
      <button
        type="button"
        onClick={() => void end()}
        disabled={disabled || busy}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-accent-red/50 px-2.5 text-xs font-semibold text-accent-red hover:bg-accent-red/10 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Icon name="stop" size={12} />
        {busy ? 'Ending…' : 'End live'}
      </button>
      {err && <span className="text-[11px] text-accent-red">{err}</span>}
    </span>
  );
}
