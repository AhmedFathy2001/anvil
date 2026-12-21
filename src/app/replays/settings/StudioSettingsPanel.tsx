'use client';

import { useEffect, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Slider from '@/components/Slider';
import { ErrorLine, PrefRow, useEmissions } from '@/app/settings/EmissionPanels';
import { Switch } from '@/app/settings/_client';
import { SUPPORTER_HREF } from '@/app/settings/_ui';
import { CHAT_KINDS, CHAT_KIND_LABELS, chatShown } from '@/lib/chatShowRules';
import {
  CLIP_KINDS,
  CLIP_KIND_LABELS,
  CLIP_TOP_TIER,
  CLIPS_GUIDE_HREF,
  PER_WINDOW_CONFIRM,
  REPLAY_AFTER,
  REPLAY_BEFORE,
  SOURCE_RECORD_GUIDE_HREF,
  clipLimitsFor,
  clipsPerWindow,
  perWindowNeedsConfirm,
  type ClipPrefs,
} from '@/lib/clipRules';
import { CLIP_EXPIRY_GRACE_MS, clipStorageSummary, formatClipBytes } from '@/lib/clipStorageRules';
import type { EmissionSettingsView } from '@/lib/emissionSettings';
import { LIVE_DELAYS, LIVE_VISIBILITIES, LIVE_VISIBILITY_LABELS, delayLabel, readLiveDelay, readLiveVisibility } from '@/lib/liveStreamRules';
import { HIDE_CHOICES, HIDE_KEYS } from '@/lib/replay3d/privacy';
import { TITLE_MAX, checkTitle } from '@/lib/replayTitleRules';

function Card({ id, title, intro, children }: { id: string; title: string; intro: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-20 rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5">
      <h2 id={`${id}-h`} className="flex items-center gap-2 text-lg font-bold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        {title}
      </h2>
      <p className="mb-4 mt-1 text-[13px] text-text-muted">{intro}</p>
      <div className="grid gap-4">{children}</div>
    </section>
  );
}

/**
 * Your studio's settings: the Clips group that used to sit under /settings/posts#posts-clips, every control as it was,
 * now in two cards (Live settings, Auto-clips), with the default stream title new. They save through the same PATCH
 * (/api/profile/emissions), a change at a time. Stream stats and Your channel sit beside them (app/replays/settings).
 */
export default function StudioSettingsPanel({ initial }: { initial: EmissionSettingsView }) {
  const { view, busy, error, patch } = useEmissions(initial);
  const p = view.notifyPrefs;
  // Only the change: the server merges it onto what's stored, so a switch flipped elsewhere meanwhile
  // (the plugin's Start/Stop session) isn't overwritten by this page's older copy.
  const saveClips = (change: Partial<ClipPrefs>) => patch({ notifyPrefs: { clips: change } });
  const { confirm } = useDialog();
  // On asks first (it needs Source Record in OBS); off never does. Cancel leaves it off.
  const savePerWindow = async (next: boolean) => {
    if (perWindowNeedsConfirm(p.clips.perWindow, next)) {
      const c = PER_WINDOW_CONFIRM;
      const ok = await confirm({
        title: c.title,
        body: c.body,
        tone: 'gold',
        confirmLabel: c.confirmLabel,
        cancelLabel: c.cancelLabel,
        details: (
          <>
            <ul className="list-disc space-y-1 ps-5">
              {c.points.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <ClanLink
              href={SOURCE_RECORD_GUIDE_HREF}
              target="_blank"
              rel="noopener"
              className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-gold/50 bg-gold/10 px-3 py-2.5 font-semibold text-gold hover:bg-gold/20 hover:text-gold-light"
            >
              {c.guideLabel}
              <span aria-hidden>&rarr;</span>
            </ClanLink>
          </>
        ),
      });
      if (!ok) return;
    }
    saveClips({ perWindow: next });
  };
  // The default title: saved on leaving the box or Enter, only when it passes the same check as a stream's own title.
  const [title, setTitle] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  function commitTitle() {
    if (title === null) return;
    const check = checkTitle(title);
    if (!check.ok) {
      setTitleError(check.reason);
      return;
    }
    setTitleError(null);
    setTitle(null);
    if ((check.title ?? '') !== p.clips.liveTitle) saveClips({ liveTitle: check.title ?? '' });
  }
  return (
    <div className="grid gap-5">
      <ErrorLine error={error} />
      <Card id="live" title="Live settings" intro="Used each time you press Go live in the Anvil panel. Change one stream from its own page.">
        <PrefRow title="Default title" hint={titleError ?? 'What each new stream is called until you rename it. Empty: your name and what you are doing.'}>
          <Input
            value={title ?? p.clips.liveTitle}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            maxLength={TITLE_MAX}
            disabled={busy || !p.clips.on}
            aria-label="Default stream title"
            placeholder="Iron Tavi live on Anvil"
            className="w-full sm:w-72"
          />
        </PrefRow>
      <PrefRow
        title="Who may watch my live streams"
        hint="Go live from the You tab in the plugin panel and others watch your game on Anvil, rebuilt from your game data. Public streams show on your profile, your clan's home and your event's page. My clan only needs them signed in to your clan. A link stream is never listed: only people you give its link can watch. Changes apply to your next stream."
      >
        <Select
          value={p.clips.liveVis}
          onChange={(v) => saveClips({ liveVis: readLiveVisibility(v) })}
          options={LIVE_VISIBILITIES.map((m) => ({ value: m, label: LIVE_VISIBILITY_LABELS[m] }))}
          disabled={busy || !p.clips.on}
          ariaLabel="Who may watch my live streams"
          className="w-48 shrink-0"
        />
      </PrefRow>
      <PrefRow title="Stream delay" hint="How far behind your game viewers are. A delay keeps people from using your stream against you in PvP or a race.">
        <Select
          value={String(p.clips.liveDelay)}
          onChange={(v) => saveClips({ liveDelay: readLiveDelay(Number(v)) })}
          options={LIVE_DELAYS.map((d) => ({ value: String(d), label: delayLabel(d) }))}
          disabled={busy || !p.clips.on}
          ariaLabel="Stream delay"
          className="w-48 shrink-0"
        />
      </PrefRow>
      <PrefRow
        title="Low latency"
        hint="Viewers watch about a second behind your game instead of a few seconds: the plugin sends every game tick, and their buffer grows only if your connection needs it. Only with No delay: a stream delay always wins."
      >
        <Switch
          checked={p.clips.liveLowLatency && p.clips.liveDelay === 0}
          onChange={(v) => saveClips({ liveLowLatency: v })}
          disabled={busy || !p.clips.on || p.clips.liveDelay !== 0}
          label="Low latency"
        />
      </PrefRow>
      <PrefRow title="Also go live when I record" hint="Starting a recording starts a live stream too, and stopping it ends that stream. A stream you started on its own keeps going.">
        <Switch checked={p.clips.liveWithRec} onChange={(v) => saveClips({ liveWithRec: v })} disabled={busy || !p.clips.on} label="Also go live when I record" />
      </PrefRow>
      <PrefRow
        title="Keep a replay of my streams"
        hint="Each stream saves itself as a replay from the start, and your viewers can watch it after it ends. It counts against your recordings' storage. Turn it on or off for one stream from its live page."
      >
        <Switch checked={p.clips.liveKeep} onChange={(v) => saveClips({ liveKeep: v })} disabled={busy || !p.clips.on} label="Keep a replay of my streams" />
      </PrefRow>
      <PrefRow
        title="Keep these from my live viewers"
        hint="Anvil takes these interfaces out of your stream before anyone can watch it. To hide everything for a moment (your bank PIN, a private chat), use Hide screen in the plugin or its hotkey: viewers see Be right back."
      >
        <div className="flex shrink-0 flex-col gap-1.5">
          {HIDE_KEYS.map((k) => (
            <Checkbox
              key={k}
              checked={p.clips.liveHide.includes(k)}
              onChange={(on) => saveClips({ liveHide: on ? [...p.clips.liveHide, k] : p.clips.liveHide.filter((x) => x !== k) })}
              label={HIDE_CHOICES[k].label}
              disabled={busy || !p.clips.on}
            />
          ))}
        </div>
      </PrefRow>
      <PrefRow
        title="What chat shows on stream"
        tag={<BetaTag />}
        hint={`Each kind of chat line, on your live streams and in your recordings and clips. Live starts from what suits ${p.clips.liveVis === 'public' ? 'a public stream' : 'a stream your clan or a link opens'}: clan chat shows on clan and link streams, not public ones. Private messages are the lines as your chat box shows them, never what you are typing. With World Hider on, world numbers stay hidden in every line.`}
      >
        <div className="grid shrink-0 grid-cols-[auto_auto_auto] items-center gap-x-4 gap-y-1.5 text-[13px]">
          <span />
          <span className="text-[12px] text-text-muted">Live</span>
          <span className="text-[12px] text-text-muted">Recordings</span>
          {CHAT_KINDS.map((k) => {
            const live = chatShown(p.clips.liveChat, p.clips.liveVis);
            const rec = chatShown(p.clips.recChat, 'rec');
            return (
              <div key={k} className="contents">
                <span>{CHAT_KIND_LABELS[k]}</span>
                <Switch checked={live[k]} onChange={(v) => saveClips({ liveChat: { ...p.clips.liveChat, [k]: v } })} disabled={busy || !p.clips.on} label={`${CHAT_KIND_LABELS[k]} on live streams`} />
                <Switch checked={rec[k]} onChange={(v) => saveClips({ recChat: { ...p.clips.recChat, [k]: v } })} disabled={busy || !p.clips.on} label={`${CHAT_KIND_LABELS[k]} in recordings`} />
              </div>
            );
          })}
        </div>
      </PrefRow>
      <p className="max-w-[70ch] text-[12.5px] text-text-muted">
        Replays capture what your screen showed, including other players&rsquo; chat and names. Private messages are left out unless you show them above, and with the World Hider plugin on your world never is. They stay private to you until you share them. Turn them off in the plugin with its Scene replays switch.
      </p>
      </Card>
      <Card id="clips" title="Auto-clips" intro="Which moments make a clip by themselves, and what Anvil records. Your clip hotkey always works.">
      <PrefRow
        title="Anvil Reel"
        hint={
          <>
            Clips, recordings, live streams and OBS video come from Anvil Reel, a second RuneLite plugin on the Plugin Hub. Sign in from its side panel and it takes
            everything in this section from here, so there is nothing to paste into it. Without signing in it only saves OBS clips to one Discord webhook of your own.{' '}
            <ClanLink href={CLIPS_GUIDE_HREF} className="text-gold hover:text-gold-light">
              Set up Anvil Reel
            </ClanLink>
          </>
        }
      >
        {null}
      </PrefRow>
      <PrefRow title="Clips" hint="When one of the moments below happens, the site redraws it from your game data as a replay you can watch. Nothing to set up.">
        <Switch checked={p.clips.on} onChange={(v) => saveClips({ on: v })} disabled={busy} label="Clips" />
      </PrefRow>
      <PrefRow
        title="Record video with OBS"
        hint={
          <>
            Anvil Reel also saves a short video from OBS&rsquo;s replay buffer and posts it to Discord. Needs OBS running with its replay buffer and WebSocket server on.{' '}
            <ClanLink href="/reel/obs" className="text-gold hover:text-gold-light">
              Set up OBS step by step
            </ClanLink>
          </>
        }
      >
        <Switch checked={p.clips.obs} onChange={(v) => saveClips({ obs: v })} disabled={busy || !p.clips.on} label="Record video with OBS" />
      </PrefRow>
      <p className="text-[12.5px] text-text-muted">
        Up to {clipsPerWindow(clipLimitsFor(view.clipTier))} clips per 10 minutes.
        {view.clipTier !== CLIP_TOP_TIER && (
          <>
            {' '}
            <ClanLink href={SUPPORTER_HREF} className="text-gold hover:text-gold-light">
              Supporters get more.
            </ClanLink>
          </>
        )}
      </p>
      {(p.clips.obs || view.clipStorage.used > 0 || view.clipStorage.tape > 0) && (
        <ClipStorageBar used={view.clipStorage.used} tape={view.clipStorage.tape} quota={view.clipStorage.quota} topTier={view.clipTier === CLIP_TOP_TIER} />
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {CLIP_KINDS.map((k) => (
          <Checkbox
            key={k}
            checked={p.clips.kinds.includes(k)}
            onChange={(v) => saveClips({ kinds: v ? [...p.clips.kinds, k] : p.clips.kinds.filter((x) => x !== k) })}
            disabled={busy || !p.clips.on}
            label={CLIP_KIND_LABELS[k]}
            description={k === 'drop' ? 'Only drops the clan feed would show.' : k === 'lootkey' ? 'Worth at least your Loot key value, under Drops.' : k === 'ally' ? 'Someone in your clan or friends list dying near you. A wipe is one clip, and at most one every 2 minutes.' : undefined}
          />
        ))}
      </div>
      <PrefRow
        title="Replay length"
        hint="How much of the moment your scene replays keep: seconds before it, and after it for the aftermath. A clip that also records OBS keeps OBS's own length."
      >
        <ReplayWindow before={p.clips.before} after={p.clips.after} disabled={busy || !p.clips.on} onSave={(v) => saveClips(v)} />
      </PrefRow>
      <PrefRow
        title="Record session"
        hint="Everything you play goes up as one long replay to cut clips from (kept 90 days). Start and Stop it from the You tab in the plugin panel too; a red dot in game shows while it runs."
      >
        <Switch checked={p.clips.session} onChange={(v) => saveClips({ session: v })} disabled={busy || !p.clips.on} label="Record session" />
      </PrefRow>
      <PrefRow title="Record raids" hint="Each ToA, ToB and CoX run records as a session of its own, start to finish.">
        <Switch checked={p.clips.raids} onChange={(v) => saveClips({ raids: v })} disabled={busy || !p.clips.on} label="Record raids" />
      </PrefRow>
      <PrefRow
        title="Long recordings"
        hint="A recording is split into a new session every 6 hours, so nothing is lost. Turn this on for long raids or streams to keep up to 12 hours in one session. Logging out for 10 minutes always starts a new session, and 25 minutes without playing pauses the recording until you play again."
      >
        <Switch checked={p.clips.longSessions} onChange={(v) => saveClips({ longSessions: v })} disabled={busy || !p.clips.on} label="Long recordings" />
      </PrefRow>
      <PrefRow
        title="Share my clips with my clan"
        hint="Posts your OBS videos to your clan's clips channel when it has one. Otherwise they go to your own webhooks that take clips. With neither, they're saved to Your clips on your Anvil profile."
      >
        <Switch checked={p.clips.share} onChange={(v) => saveClips({ share: v })} disabled={busy || !p.clips.on || !p.clips.obs} label="Share my clips with my clan" />
      </PrefRow>
      <PrefRow
        title="I play on more than one client"
        hint={
          <>
            OBS records one screen, so a clip could show your other client. Install the free Source Record plugin for OBS (by Exeldro) and each client clips its own window; Anvil sets it up on your RuneLite capture for you. Without it, a client only clips while its window is on screen.{' '}
            <ClanLink href={SOURCE_RECORD_GUIDE_HREF} className="text-gold hover:text-gold-light">
              Install Source Record
            </ClanLink>
          </>
        }
      >
        <Switch checked={p.clips.perWindow} onChange={(v) => void savePerWindow(v)} disabled={busy || !p.clips.on || !p.clips.obs} label="I play on more than one client" />
      </PrefRow>
      </Card>
    </div>
  );
}

/**
 * Clip storage (lib/clipStorage): the person's kept OBS videos, then their recorded sessions, against
 * their budget, as one bar in two parts. Past it, the oldest unpinned videos expire after a grace (the
 * words say so before it happens); recordings only take the room videos leave, oldest going first.
 */
function ClipStorageBar({ used, tape, quota, topTier }: { used: number; tape: number; quota: number; topTier: boolean }) {
  const s = clipStorageSummary(used, quota);
  const all = clipStorageSummary(used + tape, quota);
  const tapeFill = quota > 0 ? Math.max(0, Math.min(1 - s.fill, tape / quota)) : 0;
  const graceDays = Math.round(CLIP_EXPIRY_GRACE_MS / 86_400_000);
  const tone = s.level === 100 ? 'bg-red-400' : s.level === 80 ? 'bg-amber-400' : 'bg-gold';
  return (
    <div className="rounded-lg border border-card-border bg-brown-dark/40 p-3">
      <div className="flex items-baseline gap-2">
        <span className="text-[13px] font-semibold text-foreground">Clip storage</span>
        <span className="ml-auto font-mono text-[12.5px] text-text-muted">{all.text}</span>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-card-border/60"
        role="progressbar"
        aria-label="Clip storage used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(s.fill * 100)}
      >
        <div className="flex h-full">
          <div className={`h-full rounded-l-full ${tone}`} style={{ width: `${Math.max(s.fill > 0 ? 2 : 0, s.fill * 100)}%` }} />
          {tapeFill > 0 && <div className="h-full bg-gold/40" style={{ width: `${Math.max(1, tapeFill * 100)}%` }} />}
        </div>
      </div>
      {tape > 0 && (
        <p className="mt-2 flex items-center gap-3 text-[12px] text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${tone}`} aria-hidden />
            Clip videos {formatClipBytes(used)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-gold/40" aria-hidden />
            Recordings {formatClipBytes(tape)}
          </span>
        </p>
      )}
      <p className="mt-2 text-[12px] text-text-muted">
        {s.level === 100
          ? `Full. Your oldest unpinned clip videos expire ${graceDays} days after you went over; their cards and replays stay. Pinned clips are never expired.`
          : 'The site keeps your OBS videos so they play here. Pinned clips are never expired.'}
        {tape > 0 && ' Recordings use the room your videos leave; when it runs out, your oldest recordings go first.'}
        {!topTier && (
          <>
            {' '}
            <ClanLink href={SUPPORTER_HREF} className="text-gold hover:text-gold-light">
              Supporters get more room.
            </ClanLink>
          </>
        )}
      </p>
    </div>
  );
}

/** Two sliders for the replay window; saved a moment after the last change, not on every step. */
function ReplayWindow({ before, after, disabled, onSave }: { before: number; after: number; disabled: boolean; onSave: (v: { before: number; after: number }) => void }) {
  const [v, setV] = useState({ before, after });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const change = (next: { before: number; after: number }) => {
    setV(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => onSave(next), 500);
  };
  return (
    <div className="flex w-56 flex-col gap-2 text-[12.5px] text-text-muted">
      <label className="flex flex-col gap-1">
        <span>{v.before} seconds before</span>
        <Slider value={v.before} min={REPLAY_BEFORE.min} max={REPLAY_BEFORE.max} step={1} disabled={disabled} ariaLabel="Seconds before the moment" onChange={(n) => change({ ...v, before: n })} />
      </label>
      <label className="flex flex-col gap-1">
        <span>{v.after} seconds after</span>
        <Slider value={v.after} min={REPLAY_AFTER.min} max={REPLAY_AFTER.max} step={1} disabled={disabled} ariaLabel="Seconds after the moment" onChange={(n) => change({ ...v, after: n })} />
      </label>
    </div>
  );
}
