'use client';

import type { ClippedByMe } from '@/lib/liveClips';
import { livePath } from '@/lib/liveViewerRules';
import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import CopyLinkButton from '@/components/CopyLinkButton';
import FromFileTag from '@/components/replays/FromFileTag';
import RecordingUpload from '@/components/replays/RecordingUpload';
import TitleEditor from '@/components/TitleEditor';
import { delayLabel } from '@/lib/liveStreamRules';
import { VISIBILITY_SHORT, keptFor, replayWhen, watchingLabel } from '@/lib/replayHomeRules';
import { sessionLength } from '@/lib/replaySessionRules';
import type { MyStream } from '@/lib/replayHome';
import type { MySession } from '@/lib/replaySession';
import type { MyReplay } from '@/lib/replayStudio';

const BTN = 'inline-flex min-h-9 items-center rounded-lg border border-card-border px-3 py-1 text-xs text-foreground transition-colors hover:border-gold/50 hover:text-gold';
const BTN_GOLD = 'inline-flex min-h-9 items-center rounded-lg border border-gold/50 bg-gold/10 px-3 py-1 text-xs font-semibold text-gold transition-colors hover:bg-gold/20';
const BTN_DANGER = 'inline-flex min-h-9 items-center rounded-lg border border-card-border px-3 py-1 text-xs text-text-muted transition-colors hover:border-accent-red/50 hover:text-accent-red disabled:opacity-50';
const COPY = 'inline-flex min-h-9 items-center rounded-lg border border-card-border px-3 py-1 text-xs text-foreground transition-colors hover:border-gold/50 hover:text-gold';

/** A scene replay's length from its ticks (0.6 s each). */
const ticksLength = (ticks: number | null) => (ticks && ticks > 0 ? sessionLength(ticks * 600) : null);

function Section({ id, title, aside, children }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-xl border border-card-border bg-card-bg p-4 sm:p-5" aria-label={title}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="h-5 w-1 rounded-full bg-gold" />
        <h2 className="text-lg font-semibold">{title}</h2>
        {aside && <span className="ml-auto text-xs text-text-muted">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-dashed border-card-border px-4 py-5 text-sm leading-relaxed text-text-muted">{children}</div>;
}

function LivePill() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red">
      <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
      Live
    </span>
  );
}

function Row({ children, live = false, stack = false, testid }: { children: React.ReactNode; live?: boolean; stack?: boolean; testid?: string }) {
  return (
    <li data-testid={testid} className={`flex flex-col gap-3 rounded-lg border px-3.5 py-3 ${stack ? '' : 'sm:flex-row sm:items-center'} ${live ? 'border-accent-red/40 bg-accent-red/[0.04]' : 'border-card-border bg-brown-dark/40'}`}>
      {children}
    </li>
  );
}

/**
 * The Replays home's lists (app/replays): your streams, recordings and scene-replay clips, each with
 * what you can do to it. Deleting asks first, then drops the row.
 */
export default function ReplaysHomeClient({
  streams,
  sessions: initialSessions,
  clips: initialClips,
  clipped = [],
  now,
}: {
  streams: MyStream[];
  sessions: MySession[];
  clips: MyReplay[];
  /** Clips this person cut from other people's live streams: the streamer's, credited to them. */
  clipped?: ClippedByMe[];
  now: number;
}) {
  const [sessions, setSessions] = useState(initialSessions);
  const [clips, setClips] = useState(initialClips);
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, notify } = useDialog();

  // After an upload from a file: the list as it stands now.
  const reloadSessions = async () => {
    const res = await fetch('/api/replays/sessions').catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as { sessions?: MySession[] } | null) : null;
    if (body?.sessions) setSessions(body.sessions);
  };

  const removeSession = async (s: MySession) => {
    const ok = await confirm({
      title: `Delete this ${s.name === 'Session' ? 'recording' : s.name} recording?`,
      body: 'The recording is deleted from Anvil now. Clips you already cut from it stay.',
      confirmLabel: 'Delete recording',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(`s${s.id}`);
    try {
      const res = await fetch(`/api/replays/sessions/${s.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('That didn’t work, try again.');
      setSessions((cur) => cur.filter((x) => x.id !== s.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(null);
    }
  };

  // A recording's title (PATCH /api/replays/sessions/:id/title): the error to show, or null when saved.
  const renameSession = async (s: MySession, next: string | null): Promise<string | null> => {
    const res = await fetch(`/api/replays/sessions/${s.id}/title`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: next }) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { error?: string; title?: string | null; name?: string } | null) : null;
    if (!res?.ok || !body?.name) return body?.error ?? 'That didn’t work, try again.';
    setSessions((cur) => cur.map((x) => (x.id === s.id ? { ...x, title: body.title ?? null, name: body.name! } : x)));
    return null;
  };

  const removeClip = async (c: MyReplay) => {
    const ok = await confirm({
      title: 'Delete this clip?',
      body: 'It’s deleted from Anvil, and from the Discord channel it was posted in if it was posted. This can’t be undone.',
      confirmLabel: 'Delete clip',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(`c${c.id}`);
    try {
      const res = await fetch(`/api/clips/${c.id}/manage`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { error?: string; result?: string };
      if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
      setClips((cur) => cur.filter((x) => x.id !== c.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(null);
    }
  };

  const makeVideo = async (c: MyReplay) => {
    setBusy(`v${c.id}`);
    try {
      const res = await fetch(`/api/clips/${c.id}/render`, { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
      setClips((cur) => cur.map((x) => (x.id === c.id ? { ...x, video: 'queued' } : x)));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(null);
    }
  };

  const liveCount = streams.filter((s) => s.live).length;

  return (
    <div className="grid grid-cols-1 gap-5">
      <Section id="streams" title="Your streams" aside={liveCount > 0 ? 'Live now' : streams.length > 0 ? `${streams.length} in the last 30 days` : undefined}>
        {streams.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">Go live from the plugin</p>
            <p className="mt-1">
              Open the Anvil panel in RuneLite, go to the You tab and press <span className="text-foreground">Go live</span>. Others watch your game rebuilt on Anvil,
              behind the delay you pick, with no streaming software. Choose who may watch and the delay in{' '}
              <ClanLink href="/settings/posts#posts-clips" className="text-gold hover:underline">
                your settings
              </ClanLink>
              .
            </p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5">
            {streams.map((s) => (
              <Row key={s.key} live={s.live} testid="my-stream">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {s.live ? <LivePill /> : <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">Ended</span>}
                    <span className="font-semibold">{s.title ?? s.activity ?? s.rsn}</span>
                    {(s.title || s.activity) && <span className="text-sm text-text-muted">{s.title && s.activity ? `${s.activity}, ${s.rsn}` : s.rsn}</span>}
                  </div>
                  <p className="mt-1 text-xs text-text-muted">
                    {replayWhen(new Date(s.startedAtMs).toISOString(), now)}, {sessionLength(s.durationMs)}. {VISIBILITY_SHORT[s.visibility]}, {delayLabel(Math.round(s.delayMs / 1000)).toLowerCase()}
                    {s.clanName ? `, in ${s.clanName}` : ''}. {s.live ? watchingLabel(s.viewers) : `Most watching at once: ${s.peakViewers}`}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {s.live && (
                    <ClanLink href={livePath(s)} className={BTN_GOLD}>
                      Watch
                    </ClanLink>
                  )}
                  {s.live && <CopyLinkButton path={livePath(s)} className={COPY} />}
                  {s.sessionId != null && (
                    <ClanLink href={`/replay/session/${s.sessionId}`} className={BTN}>
                      Your recording
                    </ClanLink>
                  )}
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section id="recordings" title="Recordings" aside={sessions.length > 0 ? 'Only you see these' : undefined}>
        <RecordingUpload onDone={() => void reloadSessions()} />
        {sessions.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">Nothing recorded yet</p>
            <p className="mt-1">
              Press <span className="text-foreground">Record</span> in the You tab of the Anvil panel, or turn on Record session or Record raids in the
              plugin&rsquo;s settings to record on its own. A recording is one long replay you can watch here and cut clips from. Only you see it, and it is kept for
              90 days. Clips needs to be on in{' '}
              <ClanLink href="/settings/posts#posts-clips" className="text-gold hover:underline">
                your settings
              </ClanLink>
              .
            </p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5">
            {sessions.map((s) => (
              <Row key={s.id} live={s.live} testid="my-session">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {s.live && (
                      <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red">
                        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-red" />
                        Recording
                      </span>
                    )}
                    <TitleEditor value={s.title} shown={s.name} placeholder={s.name} label="Title" onSave={(next) => renameSession(s, next)} textClassName="font-semibold" testid="my-session-title" />
                    <span className="text-sm tabular-nums text-text-muted">{sessionLength(s.durationMs)}</span>
                    {s.fromFile && <FromFileTag />}
                  </div>
                  <p className="mt-1 text-xs text-text-muted">
                    {replayWhen(s.startedAt, now)}. {keptFor(s.expiresAt, now)}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ClanLink href={`/replay/session/${s.id}`} className={BTN_GOLD}>
                    Watch and cut
                  </ClanLink>
                  <button type="button" onClick={() => void removeSession(s)} disabled={busy === `s${s.id}`} className={BTN_DANGER}>
                    Delete
                  </button>
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section id="clips" title="Replay clips" aside={clips.length > 0 ? `${clips.length}` : undefined}>
        {clips.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">No replay clips yet</p>
            <p className="mt-1">
              With Clips on, the plugin keeps the last minute of your game and saves it as a replay at your big moments: drops, kills, deaths. You can also cut a
              clip from any recording above. Each one opens in the studio, where you can direct the camera and export a video.
            </p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {clips.map((c) => (
              <Row key={c.id} stack testid="my-clip">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold">{c.title}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    {replayWhen(c.createdAt, now)}
                    {ticksLength(c.ticks) ? `, ${ticksLength(c.ticks)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ClanLink href={`/replay/${c.id}`} className={BTN_GOLD}>
                    Open in studio
                  </ClanLink>
                  <CopyLinkButton path={`/replay/${c.id}`} className={COPY} />
                  {c.video === 'done' ? (
                    <a href={`/api/clips/${c.id}/render?download=1`} rel="noopener" className={BTN}>
                      Download MP4
                    </a>
                  ) : c.video === 'queued' || c.video === 'rendering' ? (
                    <span className="text-xs text-text-muted">Video on its way</span>
                  ) : (
                    <button type="button" onClick={() => void makeVideo(c)} disabled={busy === `v${c.id}`} className={BTN}>
                      {c.video === 'failed' ? 'Try the video again' : 'Make a video'}
                    </button>
                  )}
                  <button type="button" onClick={() => void removeClip(c)} disabled={busy === `c${c.id}`} className={BTN_DANGER}>
                    Delete
                  </button>
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section id="clipped" title="Clipped from streams" aside={clipped.length > 0 ? 'Credited to you' : undefined}>
        {clipped.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">Nothing clipped yet</p>
            <p className="mt-1">Press Clip this while watching someone live and the clip shows here, credited to you. It is the streamer&rsquo;s clip: you can watch, share and download it, and they and their mods can edit it.</p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {clipped.map((c) => (
              <Row key={c.id} stack testid="clipped-by-me">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold">{c.title}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    From {c.rsn}&rsquo;s stream, {replayWhen(c.createdAt, now)}
                    {ticksLength(c.ticks) ? `, ${ticksLength(c.ticks)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ClanLink href={c.path} className={BTN_GOLD}>
                    Watch
                  </ClanLink>
                  <CopyLinkButton path={c.path} className={COPY} />
                  {/* eslint-disable-next-line clan-scope/clan-prefix -- a file download from a platform API path (lib/clanScopedPaths), never a clan page */}
                  <a href={`/api/clips/code/${c.code}/download`} className={BTN}>
                    Download
                  </a>
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
