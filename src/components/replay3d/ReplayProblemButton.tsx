'use client';

import { useCallback, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import Radio from '@/components/Radio';
import Textarea from '@/components/Textarea';
import type { ViewerScene } from '@/components/Replay3DViewer';
import { useModalA11y } from '@/hooks/useModalA11y';
import { clanFetch } from '@/lib/clanFetch';
import { areaOf, NOTE_MAX, SHOT_MAX_BYTES, VIEWER_REASONS, VIEWER_REASON_LABEL, type ProblemContext, type ViewerReason } from '@/lib/replayProblemRules';

/** The screenshot: the canvas (and the interface drawn over it) scaled to this width at most. */
const SHOT_WIDTH = 640;

/** Where the viewer is now: position, map square and camera, read from the scene when the dialog opens. */
interface Snapshot {
  at: number;
  area: number;
  camera: { x: number; y: number; z: number; dx: number; dy: number; dz: number; fov: number } | null;
  shot: string | null;
}

/** The 3D canvas with any canvases drawn over it (the interface, overlays), as a small JPEG under the cap. */
function screenshot(canvas: HTMLCanvasElement): string | null {
  try {
    const w = Math.min(SHOT_WIDTH, canvas.width || canvas.clientWidth);
    const h = Math.round((w * (canvas.height || canvas.clientHeight)) / Math.max(1, canvas.width || canvas.clientWidth));
    if (!w || !h) return null;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const g = out.getContext('2d');
    if (!g) return null;
    g.drawImage(canvas, 0, 0, w, h);
    // Canvases layered over the scene in the same box (the interface), in page order.
    const box = canvas.parentElement;
    const r0 = canvas.getBoundingClientRect();
    if (box && r0.width > 0) {
      for (const c of box.querySelectorAll('canvas')) {
        if (c === canvas || !c.width || !c.height) continue;
        const r = c.getBoundingClientRect();
        const k = w / r0.width;
        try {
          g.drawImage(c, (r.left - r0.left) * k, (r.top - r0.top) * k, r.width * k, r.height * k);
        } catch {
          /* a canvas we may not read: left out */
        }
      }
    }
    for (const q of [0.7, 0.5, 0.35]) {
      const url = out.toDataURL('image/jpeg', q);
      // base64 is 4/3 the bytes; the header is short.
      if ((url.length - 23) * 0.75 <= SHOT_MAX_BYTES) return url;
    }
    return null;
  } catch {
    return null;
  }
}

function snapshotOf(scene: ViewerScene, at: number | undefined): Snapshot {
  const { renderer } = scene.view;
  const pos = at ?? scene.playback.time();
  const feet = scene.me ? scene.playback.actorPosition(scene.me) : null;
  const b = scene.view.map.bounds;
  const cam = renderer.camera;
  const dir = cam.getWorldDirection(cam.position.clone());
  const fin = [cam.position.x, cam.position.y, cam.position.z, dir.x, dir.y, dir.z, cam.fov].every(Number.isFinite);
  return {
    at: Math.max(0, Math.round(pos)),
    area: feet ? areaOf(b.baseX + feet.x, b.baseY - feet.z) : -1,
    camera: fin ? { x: cam.position.x, y: cam.position.y, z: cam.position.z, dx: dir.x, dy: dir.y, dz: dir.z, fov: cam.fov } : null,
    shot: screenshot(renderer.canvas),
  };
}

/**
 * "Something looks wrong": a viewer tells Anvil staff a replay draws wrong. Picks a reason, may add
 * a short note; the position, the camera and a small screenshot go with it (lib/replayProblemRules,
 * /api/replays/problems/report). Only render it for a signed-in viewer.
 */
export default function ReplayProblemButton({
  scene,
  replayId,
  sessionId,
  at,
  surface,
  className = '',
}: {
  /** The scene on screen now (read when the dialog opens). */
  scene: () => ViewerScene | null;
  replayId?: number;
  sessionId?: number;
  /** The position to report (default: the scene's playback time), e.g. a session's own clock. */
  at?: (s: ViewerScene) => number;
  surface: ProblemContext['surface'];
  className?: string;
}) {
  const [open, setOpen] = useState<{ snap: Snapshot; ctx: ProblemContext } | null>(null);
  const [sent, setSent] = useState(false);

  const start = async () => {
    const s = scene();
    if (!s) return;
    s.playback.pause();
    const snap = snapshotOf(s, at?.(s));
    let ctx: ProblemContext = { surface, browser: 'other', gpu: 'unknown', device: 'unknown' };
    try {
      const w = await import('@/lib/replay3d/problemWatch');
      ctx = w.problemContext(surface, s.view.renderer.renderer.getContext(), { surface, format: typeof s.replay.v === 'number' ? s.replay.v : undefined });
    } catch {
      /* the coarse context is optional */
    }
    setOpen({ snap, ctx });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void start()}
        title={sent ? 'Sent to Anvil, thanks' : 'Tell Anvil this replay draws something wrong'}
        className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[11px] text-text-muted hover:bg-white/[0.05] hover:text-gold ${className}`}
        data-testid="replay-problem"
      >
        <svg viewBox="0 0 16 16" width={12} height={12} aria-hidden className="shrink-0">
          <path fill="currentColor" d="M8 1.2 15.2 14H.8L8 1.2Zm0 4.3a.8.8 0 0 0-.8.8v3.2a.8.8 0 0 0 1.6 0V6.3a.8.8 0 0 0-.8-.8Zm0 6.9a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8Z" />
        </svg>
        <span>{sent ? 'Reported' : 'Something looks wrong'}</span>
      </button>
      {open && (
        <ProblemDialog
          snap={open.snap}
          ctx={open.ctx}
          replayId={replayId}
          sessionId={sessionId}
          onSent={() => setSent(true)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function ProblemDialog({
  snap,
  ctx,
  replayId,
  sessionId,
  onSent,
  onClose,
}: {
  snap: Snapshot;
  ctx: ProblemContext;
  replayId?: number;
  sessionId?: number;
  onSent: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ViewerReason | null>(null);
  const [note, setNote] = useState('');
  const [withShot, setWithShot] = useState(!!snap.shot);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thanked, setThanked] = useState(false);
  const close = useCallback(() => onClose(), [onClose]);
  const ref = useModalA11y<HTMLDivElement>({ onClose: close });

  async function send() {
    if (!reason || sending) return;
    setSending(true);
    setError(null);
    // clan-prefix: platform -- replay problems go to Anvil staff, whichever page plays the replay.
    const res = await clanFetch('/api/replays/problems/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason,
        note,
        ctx,
        replayId,
        sessionId,
        at: snap.at,
        area: snap.area,
        camera: snap.camera ?? undefined,
        shot: withShot && snap.shot ? snap.shot : undefined,
      }),
    }).catch(() => null);
    setSending(false);
    if (res?.ok) {
      setThanked(true);
      onSent();
      return;
    }
    setError((await res?.json().catch(() => null))?.error ?? 'That did not send. Try again in a moment.');
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={close} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="replay-problem-title"
        tabIndex={-1}
        className="relative max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-card-border bg-card-bg p-5 text-left shadow-2xl focus:outline-none"
      >
        {thanked ? (
          <>
            <h2 id="replay-problem-title" className="text-base font-bold text-foreground">
              Thanks, Anvil has it
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-text-muted">We use these to find what the replay draws wrong, and fix it for everyone.</p>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={close} className="rounded-lg border border-card-border px-3 py-1.5 text-sm hover:border-gold/50 hover:text-gold">
                Close
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <h2 id="replay-problem-title" className="text-base font-bold text-foreground">
              Something looks wrong
            </h2>
            <p className="mt-1 text-[13px] text-text-muted">At {clock(snap.at)} in the recording. It goes to Anvil staff with where you are and how the camera stands.</p>
            <fieldset className="mt-4 space-y-1">
              <legend className="mb-1.5 text-xs text-text-muted">What looks wrong?</legend>
              {VIEWER_REASONS.map((r) => (
                <label key={r} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-brown-dark/50">
                  <Radio name="replay-problem-reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
                  <span>{VIEWER_REASON_LABEL[r]}</span>
                </label>
              ))}
            </fieldset>
            <p className="mt-2 text-xs text-text-muted">
              A RuneLite plugin&rsquo;s overlay missing?{' '}
              <ClanLink href="/replays/plugins" target="_blank" className="text-gold hover:underline">
                Request a plugin
              </ClanLink>{' '}
              and vote for the ones you want next.
            </p>
            <label htmlFor="replay-problem-note" className="mt-3 block text-xs text-text-muted">
              What did you expect to see? (optional)
            </label>
            <Textarea id="replay-problem-note" value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} rows={3} className="mt-1" />
            {snap.shot && (
              <div className="mt-3">
                <Checkbox checked={withShot} onChange={setWithShot} label="Include a picture of the replay" />
                {withShot && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={snap.shot} alt="The picture that will be sent" className="mt-2 w-full rounded border border-card-border" />
                )}
              </div>
            )}
            {error && <p className="mt-3 text-sm text-accent-red">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={close} className="rounded-lg border border-card-border px-3 py-1.5 text-sm hover:border-gold/50 hover:text-gold">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!reason || sending}
                className="rounded-lg bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
              >
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
