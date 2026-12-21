'use client';

import { useRef, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { isReelFile, readReelFile, REEL_FILE_EXT } from '@/lib/reelExportFile';
import { planRecordings, type PlannedRecording } from '@/lib/replayFileRules';

/** A picked or dropped file with the folders above it. */
interface Picked {
  file: File;
  path: string;
  size: number;
}

type Outcome = { key: string; tone: 'ok' | 'same' | 'bad'; text: string; href?: string };

const BTN_GOLD = 'inline-flex min-h-9 items-center rounded-lg border border-gold/50 bg-gold/10 px-3 py-1 text-xs font-semibold text-gold transition-colors hover:bg-gold/20 disabled:opacity-50';

/** Every file under a dropped folder (two levels: Reel's `pending` folder, then each recording's). */
async function walk(entry: FileSystemEntry, prefix: string, out: Picked[], depth: number): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ file, path: prefix + entry.name, size: file.size });
    return;
  }
  if (!entry.isDirectory || depth > 2 || out.length > 20_000) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) await walk(e, `${prefix}${entry.name}/`, out, depth + 1);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Each Reel export (.anvilreel) picked or dropped, unpacked here into the recording folder's files it holds; the rest
 * as they are. Errors are what to tell the person about an export that couldn't be read.
 */
async function unpack(picked: Picked[]): Promise<{ files: Picked[]; errors: string[] }> {
  const files: Picked[] = [];
  const errors: string[] = [];
  for (const p of picked) {
    if (!isReelFile(p.path)) {
      files.push(p);
      continue;
    }
    const r = await readReelFile(p.file).catch(() => ({ error: 'That .anvilreel file couldn’t be read.' }));
    if ('error' in r) errors.push(r.error);
    else for (const e of r.entries) files.push({ file: new File([e.blob], e.path.split('/').pop() ?? 'file'), path: e.path, size: e.size });
  }
  return { files, errors };
}

/**
 * "Upload a recording" on /replays: a recording Anvil Reel kept on this PC (an .anvilreel export, unpacked here by
 * lib/reelExportFile; its folder; or Reel's whole `pending` folder), picked or dropped, sent chunk by chunk (POST /api/replays/import, lib/replayFileImport). Says how far
 * it got and, for each recording, what came of it. `onDone` reloads the list.
 */
export default function RecordingUpload({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);

  const run = async (picked: Picked[]) => {
    if (busy) return;
    setBusy(true);
    setOutcomes([]);
    const { files, errors } = await unpack(picked);
    const unread: Outcome[] = errors.map((text, i) => ({ key: `unread-${i}`, tone: 'bad', text }));
    const plans = planRecordings(files);
    if (!plans.length) {
      setOutcomes(unread.length ? unread : [{ key: 'none', tone: 'bad', text: 'No recording found there. Pick a recording you exported from Anvil Reel (an .anvilreel file), or its folder from Reel’s pending folder.' }]);
      setBusy(false);
      return;
    }
    const total = plans.reduce((n, p) => n + p.chunks.length, 0);
    let done = 0;
    setProgress({ done, total });
    const results: Outcome[] = [...unread];
    const say = (o: Outcome) => {
      results.push(o);
      setOutcomes([...results]);
    };
    try {
      for (const [i, plan] of plans.entries()) {
        const key = `${plan.recAt}-${i}`;
        const r = await uploadOne(plan, () => setProgress({ done: ++done, total }));
        say({ key, ...r });
        if (r.stop) break;
      }
    } finally {
      setBusy(false);
      setProgress(null);
      onDone();
    }
  };

  /** One recording: checked, then its chunks not already on Anvil, then what they ask for. */
  const uploadOne = async (plan: PlannedRecording<Picked>, tick: () => void): Promise<Omit<Outcome, 'key'> & { stop?: boolean }> => {
    if (!plan.recAt || !plan.chunks.length) return { tone: 'bad', text: 'A folder with no recording in it was skipped.' };
    if (!plan.who) return { tone: 'bad', text: 'A recording without its who.txt was skipped. Pick the whole recording folder.' };
    const whoText = await plan.who.file.text();
    const check = await fetch('/api/replays/import/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rec: plan.recAt, who: whoText }) }).catch(() => null);
    const cb = check ? ((await check.json().catch(() => null)) as { error?: string; rsn?: string; session?: number | null; held?: number[] } | null) : null;
    if (!check?.ok || !cb?.rsn) {
      plan.chunks.forEach(tick);
      return { tone: 'bad', text: cb?.error ?? 'That didn’t work, try again.', stop: check?.status === 401 || (check?.status === 403 && cb?.error === 'recording_off') };
    }
    const held = new Set(cb.held ?? []);
    const todo = plan.chunks.filter((c) => !held.has(c.name.seq));
    plan.chunks.filter((c) => held.has(c.name.seq)).forEach(tick);
    const maxSeq = Math.max(...plan.chunks.map((c) => c.name.seq));
    const who = whoText.split(/\r?\n/);
    let session: number | null = cb.session ?? null;
    let added = 0;
    let skipped = 0;
    let dupOf: number | null = null;
    for (const c of todo) {
      const qs = new URLSearchParams({ rec: String(plan.recAt), name: c.file.path.split(/[\\/]/).pop() ?? '', end: c.name.seq === maxSeq ? '1' : '0', rsn: (who[0] ?? '').trim(), hash: (who[1] ?? '').trim() });
      let res: Response | null = null;
      let body: { error?: string; session?: number; dup?: boolean; today?: boolean; need?: { img: string[]; rl: string[] } } | null = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        res = await fetch(`/api/replays/import?${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: c.file.file }).catch(() => null);
        body = res ? await res.json().catch(() => null) : null;
        if (res && res.status === 429 && !body?.today && !/today/i.test(body?.error ?? '')) {
          await sleep(Math.max(2, Number(res.headers.get('Retry-After') || 10)) * 1000);
          continue;
        }
        if (!res || (res.status >= 500 && res.status !== 507)) {
          await sleep(3000 * (attempt + 1));
          continue;
        }
        break;
      }
      tick();
      if (res?.ok && body?.session) {
        if (body.dup) {
          if (body.session !== session) dupOf = body.session;
        } else {
          added++;
          session = body.session;
        }
        // The images and settings the chunk names that Anvil lacks, from this folder.
        const want = new Set([...(body.need?.img ?? []).map((h) => `img:${h}`), ...(body.need?.rl ?? []).map((h) => `rl:${h}`)]);
        for (const a of plan.assets) {
          if (!want.has(`${a.kind}:${a.hash}`)) continue;
          await fetch(`/api/replays/import/asset?kind=${a.kind}&hash=${a.hash}`, { method: 'POST', headers: { 'Content-Type': a.kind === 'img' ? 'image/png' : 'application/json' }, body: a.file.file }).catch(() => null);
        }
        continue;
      }
      const err = body?.error ?? 'That didn’t work, try again.';
      // Refused for good: not theirs, not a recording, storage full, the day's limit, signed out.
      if (!res || [400, 401, 403, 413, 415, 507].includes(res.status) || res.status === 429) {
        return { tone: added ? 'ok' : 'bad', text: added ? `${added} of ${plan.chunks.length} parts uploaded, then: ${err}` : err, href: session ? `/replay/session/${session}` : undefined, stop: res?.status === 401 || res?.status === 507 || res?.status === 429 };
      }
      // A stretch the recording rules leave out (a pause with no activity, past the length cap): skipped.
      skipped++;
    }
    if (!added && (session || dupOf)) return { tone: 'same', text: 'Already on Anvil.', href: `/replay/session/${session ?? dupOf}` };
    if (!added) return { tone: 'bad', text: skipped ? 'Nothing in it could be kept: it was paused or idle the whole time.' : 'Nothing in it could be kept.' };
    return { tone: 'ok', text: `Uploaded, a recording of ${cb.rsn}.${skipped ? ` ${skipped} idle parts were left out.` : ''}`, href: `/replay/session/${session}` };
  };

  const fromInput = (list: FileList | null) => {
    const files = Array.from(list ?? []).map((file) => ({ file, path: file.webkitRelativePath || file.name, size: file.size }));
    for (const el of [input.current, folderInput.current]) if (el) el.value = '';
    void run(files);
  };

  const fromDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const out: Picked[] = [];
    const entries = Array.from(e.dataTransfer.items)
      .map((it) => (it.kind === 'file' ? it.webkitGetAsEntry() : null))
      .filter((x): x is FileSystemEntry => !!x);
    try {
      for (const en of entries) await walk(en, '', out, 0);
    } catch {
      // What could be read.
    }
    if (!entries.length) for (const file of Array.from(e.dataTransfer.files)) out.push({ file, path: file.name, size: file.size });
    void run(out);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => void fromDrop(e)}
      className={`mb-4 rounded-lg border border-dashed px-4 py-3 text-sm transition-colors ${over ? 'border-gold/60 bg-gold/[0.06]' : 'border-card-border'}`}
      data-testid="recording-upload"
    >
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={BTN_GOLD} disabled={busy} onClick={() => input.current?.click()} data-testid="recording-upload-button">
          {busy ? 'Uploading…' : 'Upload a recording'}
        </button>
        <p className="min-w-0 basis-full text-xs leading-relaxed text-text-muted sm:flex-1 sm:basis-0">
          Recorded while signed out of Anvil Reel? Export it from Reel&rsquo;s side panel (Saved on this PC) and pick or drop the <span className="text-foreground">.anvilreel</span> file
          here, or{' '}
          <button type="button" className="text-gold hover:underline disabled:opacity-50" disabled={busy} onClick={() => folderInput.current?.click()} data-testid="recording-upload-folder">
            pick its folder
          </button>{' '}
          from Reel&rsquo;s <span className="text-foreground">pending</span> folder. Only recordings of your own linked characters are taken, and they never count as proof.
        </p>
        {/* The pickers themselves stay hidden: the buttons above open them. */}
        <input
          ref={input}
          type="file"
          multiple
          accept={REEL_FILE_EXT}
          className="hidden"
          onChange={(e) => fromInput(e.target.files)}
          aria-hidden
          tabIndex={-1}
          data-testid="recording-upload-file-input"
        />
        <input
          ref={folderInput}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => fromInput(e.target.files)}
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
          aria-hidden
          tabIndex={-1}
        />
      </div>
      {progress && progress.total > 0 && (
        <div className="mt-3" aria-live="polite">
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full bg-gold transition-[width]" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
          <p className="mt-1 text-xs tabular-nums text-text-muted">
            {progress.done} of {progress.total} parts
          </p>
        </div>
      )}
      {outcomes.length > 0 && (
        <ul className="mt-3 grid gap-1.5" aria-live="polite" data-testid="recording-upload-results">
          {outcomes.map((o) => (
            <li key={o.key} className={`text-xs ${o.tone === 'bad' ? 'text-accent-red' : o.tone === 'same' ? 'text-text-muted' : 'text-foreground'}`}>
              {o.text}{' '}
              {o.href && (
                <ClanLink href={o.href} className="text-gold hover:underline">
                  {o.tone === 'same' ? 'Open it' : 'Watch it'}
                </ClanLink>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
