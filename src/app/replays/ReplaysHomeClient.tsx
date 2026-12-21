'use client';

import type { ClippedByMe } from '@/lib/liveClips';
import { livePath } from '@/lib/liveViewerRules';
import { useState } from 'react';

import { CheckboxBox } from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { useDialog } from '@/components/Confirm';
import CopyLinkButton from '@/components/CopyLinkButton';
import FromFileTag from '@/components/replays/FromFileTag';
import RecordingUpload from '@/components/replays/RecordingUpload';
import TitleEditor from '@/components/TitleEditor';
import { delayLabel } from '@/lib/liveStreamRules';
import { RECORDING_VISIBILITY_LABELS } from '@/lib/recordingRules';
import { BULK_MAX, STUDIO_TABS, bulkSummary, matchesSearch, type BulkAction, type BulkOutcome, type BulkVisibility, type StudioTab } from '@/lib/studioRules';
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

function Row({
  children,
  live = false,
  stack = false,
  testid,
  pick,
}: {
  children: React.ReactNode;
  live?: boolean;
  stack?: boolean;
  testid?: string;
  /** A box to pick this row for the bulk bar. */
  pick?: { checked: boolean; label: string; onChange: (on: boolean) => void };
}) {
  return (
    <li
      data-testid={testid}
      className={`flex gap-3 rounded-lg border px-3.5 py-3 ${pick?.checked ? 'border-gold/50 bg-gold/[0.06]' : live ? 'border-accent-red/40 bg-accent-red/[0.04]' : 'border-card-border bg-brown-dark/40'}`}
    >
      {pick && (
        <label className="flex shrink-0 items-start pt-1" title={pick.label}>
          <CheckboxBox checked={pick.checked} onChange={(e) => pick.onChange(e.target.checked)} aria-label={pick.label} data-testid="studio-pick" />
        </label>
      )}
      <div className={`flex min-w-0 flex-1 flex-col gap-3 ${stack ? '' : 'sm:flex-row sm:items-center'}`}>{children}</div>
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
  const [tab, setTab] = useState<StudioTab>('all');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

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

  const key = (kind: 'clip' | 'recording', id: number) => `${kind}:${id}`;
  const togglePick = (k: string, on: boolean) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });

  // Bulk edit: one request, the server runs each item through the checks of its own route (lib/studioBulk);
  // what it reports done is applied here, the rest is left as it was.
  const runBulk = async (action: BulkAction) => {
    const items = [...picked].map((k) => {
      const [kind, id] = k.split(':');
      return { kind: kind as 'clip' | 'recording', id: Number(id) };
    });
    if (!items.length) return;
    if (action.type === 'delete') {
      const ok = await confirm({
        title: `Delete ${items.length} ${items.length === 1 ? 'item' : 'items'}?`,
        body: 'Recordings are deleted from Anvil now (clips you cut from them stay). Clips are deleted from Anvil, and from Discord if they were posted. This can’t be undone.',
        confirmLabel: 'Delete',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setBulkBusy(true);
    setBulkNote(null);
    try {
      const res = await fetch('/api/studio/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: action.type, visibility: action.type === 'visibility' ? action.visibility : undefined, items }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string; results?: BulkOutcome[] };
      if (!res.ok || !body.results) throw new Error(body.error || 'That didn’t work, try again.');
      const done = body.results.filter((r) => r.result === 'done');
      const doneIds = (kind: 'clip' | 'recording') => new Set(done.filter((r) => r.kind === kind).map((r) => r.id));
      const clipIds = doneIds('clip');
      const recIds = doneIds('recording');
      if (action.type === 'delete') {
        setClips((cur) => cur.filter((c) => !clipIds.has(c.id)));
        setSessions((cur) => cur.filter((x) => !recIds.has(x.id)));
      } else if (action.type === 'hide' || action.type === 'show') {
        setClips((cur) => cur.map((c) => (clipIds.has(c.id) ? { ...c, hidden: action.type === 'hide' } : c)));
      } else {
        const v = action.visibility;
        setSessions((cur) => cur.map((x) => (recIds.has(x.id) ? { ...x, visibility: v } : x)));
      }
      setPicked((cur) => new Set([...cur].filter((k) => !done.some((r) => key(r.kind, r.id) === k))));
      setBulkNote(bulkSummary(body.results));
    } catch (e) {
      setBulkNote(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBulkBusy(false);
    }
  };

  const shows = (t: StudioTab) => tab === 'all' || tab === t;
  const shownStreams = streams.filter((s) => matchesSearch(q, s.title, s.activity, s.rsn, s.clanName));
  const shownSessions = sessions.filter((s) => matchesSearch(q, s.name, s.raid));
  const shownClips = clips.filter((c) => matchesSearch(q, c.title));
  const shownClipped = clipped.filter((c) => matchesSearch(q, c.title, c.rsn));
  const count = (t: StudioTab) => (t === 'all' ? streams.length + sessions.length + clips.length + clipped.length : t === 'streams' ? streams.length : t === 'recordings' ? sessions.length : t === 'clips' ? clips.length : clipped.length);
  const pickable = [...(shows('recordings') ? shownSessions.map((s) => key('recording', s.id)) : []), ...(shows('clips') ? shownClips.map((c) => key('clip', c.id)) : [])];
  const allPicked = pickable.length > 0 && pickable.every((k) => picked.has(k));
  const overMax = picked.size > BULK_MAX;
  const liveCount = streams.filter((s) => s.live).length;

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-col gap-3" data-testid="studio-toolbar">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 border-b border-card-border" role="tablist" aria-label="Your content">
          {STUDIO_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`-mb-px h-10 shrink-0 whitespace-nowrap border-b-2 px-2.5 text-[13px] font-semibold transition-colors sm:px-3 sm:text-sm ${tab === t.id ? 'border-gold text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'}`}
            >
              {t.label} <span className="font-mono text-xs opacity-70">{count(t.id)}</span>
            </button>
          ))}
          <span className="ml-auto flex w-full items-center gap-3 pb-1.5 sm:w-auto">
            <label className="flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-text-muted" title="Pick everything shown">
              <CheckboxBox checked={allPicked} disabled={pickable.length === 0} onChange={(e) => setPicked(e.target.checked ? new Set(pickable) : new Set())} aria-label="Pick all recordings and clips shown" />
              Pick all
            </label>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your content" aria-label="Search your content" className="h-9 w-full sm:w-56" />
          </span>
        </div>
        {picked.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gold/30 bg-gold/[0.07] px-3 py-2 text-[13px]" data-testid="studio-bulk-bar">
            <b>{picked.size} picked</b>
            <Select
              value=""
              onChange={(v) => void runBulk({ type: 'visibility', visibility: v as BulkVisibility })}
              options={[
                { value: 'private', label: RECORDING_VISIBILITY_LABELS.private },
                { value: 'link', label: RECORDING_VISIBILITY_LABELS.link },
                { value: 'public', label: RECORDING_VISIBILITY_LABELS.public },
              ]}
              placeholder="Who can watch recordings"
              ariaLabel="Who can watch the picked recordings"
              disabled={bulkBusy || overMax}
              className="w-56"
            />
            <button type="button" onClick={() => void runBulk({ type: 'hide' })} disabled={bulkBusy || overMax} className={BTN}>
              Hide clips
            </button>
            <button type="button" onClick={() => void runBulk({ type: 'show' })} disabled={bulkBusy || overMax} className={BTN}>
              Show clips
            </button>
            <button type="button" onClick={() => void runBulk({ type: 'delete' })} disabled={bulkBusy || overMax} className={BTN_DANGER}>
              Delete
            </button>
            <button type="button" onClick={() => setPicked(new Set())} className="ml-auto text-xs text-text-muted hover:text-foreground">
              Clear
            </button>
            {overMax && <span className="w-full text-xs text-accent-red">Pick {BULK_MAX} or fewer at a time.</span>}
          </div>
        )}
        <p className={bulkNote ? 'text-xs text-text-muted' : 'sr-only'} role="status" aria-live="polite" data-testid="studio-bulk-note">
          {bulkNote}
        </p>
      </div>

      {shows('streams') && (
      <Section id="streams" title="Your streams" aside={liveCount > 0 ? 'Live now' : streams.length > 0 ? `${streams.length} in the last 30 days` : undefined}>
        {streams.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">Go live from the plugin</p>
            <p className="mt-1">
              Open the Anvil panel in RuneLite, go to the You tab and press <span className="text-foreground">Go live</span>. Others watch your game rebuilt on Anvil,
              behind the delay you pick, with no streaming software. Choose who may watch and the delay in{' '}
              <ClanLink href="/replays/settings#live" className="text-gold hover:underline">
                your studio settings
              </ClanLink>
              .
            </p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5">
            {shownStreams.map((s) => (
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
      )}

      {shows('recordings') && (
      <Section id="recordings" title="Recordings" aside={sessions.length > 0 ? 'Only you see these' : undefined}>
        <RecordingUpload onDone={() => void reloadSessions()} />
        {sessions.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">Nothing recorded yet</p>
            <p className="mt-1">
              Press <span className="text-foreground">Record</span> in the You tab of the Anvil panel, or turn on Record session or Record raids in the
              plugin&rsquo;s settings to record on its own. A recording is one long replay you can watch here and cut clips from. Only you see it, and it is kept for
              90 days. Clips needs to be on in{' '}
              <ClanLink href="/replays/settings#clips" className="text-gold hover:underline">
                your studio settings
              </ClanLink>
              .
            </p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5">
            {shownSessions.map((s) => (
              <Row key={s.id} live={s.live} testid="my-session" pick={{ checked: picked.has(key('recording', s.id)), label: `Pick ${s.name}`, onChange: (on) => togglePick(key('recording', s.id), on) }}>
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
                    {replayWhen(s.startedAt, now)}. {keptFor(s.expiresAt, now)}. {s.visibility === 'private' ? 'Only you' : RECORDING_VISIBILITY_LABELS[s.visibility]} can watch.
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
      )}

      {shows('clips') && (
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
            {shownClips.map((c) => (
              <Row key={c.id} stack testid="my-clip" pick={{ checked: picked.has(key('clip', c.id)), label: `Pick ${c.title}`, onChange: (on) => togglePick(key('clip', c.id), on) }}>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold">{c.title}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    {replayWhen(c.createdAt, now)}
                    {ticksLength(c.ticks) ? `, ${ticksLength(c.ticks)}` : ''}
                    {c.hidden ? '. Hidden from your profile and the clan feed' : ''}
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
      )}

      {shows('clipped') && (
      <Section id="clipped" title="Clipped from streams" aside={clipped.length > 0 ? 'Credited to you' : undefined}>
        {clipped.length === 0 ? (
          <Empty>
            <p className="font-semibold text-foreground">Nothing clipped yet</p>
            <p className="mt-1">Press Clip this while watching someone live and the clip shows here, credited to you. It is the streamer&rsquo;s clip: you can watch, share and download it, and they and their mods can edit it.</p>
          </Empty>
        ) : (
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {shownClipped.map((c) => (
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
      )}
    </div>
  );
}
