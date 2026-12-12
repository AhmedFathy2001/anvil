import { NextResponse } from 'next/server';

import { finishRender } from '@/lib/clipRenders';
import { RENDER_CAP_BYTES } from '@/lib/clipRenderRules';
import { noStore, renderJobGate } from '@/lib/renderWorkerAuth';
import { readCappedBytes } from '@/lib/voice/voiceGate';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** The MP4, its poster (at most 2 MB) and the multipart framing. */
const MAX_BODY = RENDER_CAP_BYTES + 2 * 1024 * 1024 + 64 * 1024;

/**
 * POST /api/render/jobs/:id/done — the worker hands in the job's finished video: multipart `video`
 * (MP4), optional `poster` (JPEG) and `renderMs`. Kept and sent on by lib/clipRenders finishRender. Same
 * gate as the tape; the body is counted as it arrives and refused past the cap.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await renderJobGate(request, (await params).id);
  if (gate instanceof NextResponse) return gate;
  const type = request.headers.get('content-type') ?? '';
  if (!type.startsWith('multipart/form-data')) return NextResponse.json({ error: 'Send multipart/form-data' }, { status: 400, headers: noStore });
  const raw = await readCappedBytes(request, MAX_BODY);
  if (!raw) return NextResponse.json({ error: 'Too large' }, { status: 413, headers: noStore });
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(raw), { headers: { 'content-type': type } }).formData();
  } catch {
    return NextResponse.json({ error: 'Malformed body' }, { status: 400, headers: noStore });
  }
  const video = form.get('video');
  const poster = form.get('poster');
  const ms = Number(form.get('renderMs'));
  if (!(video instanceof File)) return NextResponse.json({ error: 'No video' }, { status: 400, headers: noStore });
  const r = await finishRender(gate.job, gate.claim, Buffer.from(await video.arrayBuffer()), poster instanceof File ? Buffer.from(await poster.arrayBuffer()) : null, Number.isFinite(ms) ? ms : null);
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
