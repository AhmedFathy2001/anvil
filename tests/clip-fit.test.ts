// lib/clipFit: the bitrate maths and ffmpeg arguments, and (when ffmpeg is installed) a real cut + shrink.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLIP_TAIL_S, containerOf, encodeArgs, fitClip, posterArgs, remuxArgs, shrinkVideoKbps, storableClip, trimArgs } from '../src/lib/clipFit';

const MB = 1024 * 1024;

test('shrink bitrate fits the cap with audio and headroom, refuses unwatchable', () => {
  const kbps = shrinkVideoKbps(10 * MB, 15)!;
  assert.ok(kbps > 4000 && kbps < 5000, String(kbps));
  assert.ok(((kbps + 96) * 1000 * 15) / 8 < 10 * MB);
  assert.equal(shrinkVideoKbps(10 * MB, 0), null);
  assert.equal(shrinkVideoKbps(1 * MB, 120), null, 'too long to be watchable at that size');
  assert.equal(shrinkVideoKbps(100 * MB, 1), 8000, 'capped');
});

test('trim keeps the tail by stream copy; encode caps 720p', () => {
  const t = trimArgs('in', 'out.mp4');
  assert.deepEqual(t.slice(t.indexOf('-sseof'), t.indexOf('-sseof') + 2), ['-sseof', `-${CLIP_TAIL_S}`]);
  assert.ok(t.includes('copy'));
  const e = encodeArgs('in', 'out.mp4', 2000);
  assert.ok(e.includes("scale=-2:'min(720,ih)'") && e.includes('2000k') && e.includes('4000k'));
});

let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

test('a 40 s noisy 1080p clip over the cap comes back cut to the tail and under it', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clipfit-test-'));
  try {
    const src = join(dir, 'replay.mkv');
    // Random noise doesn't compress: a big file from a short source.
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=1920x1080:r=30,geq=random(1)*255:128:128', '-f', 'lavfi', '-i', 'sine=f=440',
      '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '8M', '-c:a', 'aac', '-shortest', src]);
    const bytes = readFileSync(src);
    assert.ok(bytes.length > 10 * MB, `source ${bytes.length}`);
    const file = new File([bytes], 'replay.mkv', { type: 'video/x-matroska' });
    const fitted = await fitClip(await file.arrayBuffer(), file.name, 10 * MB);
    assert.ok(fitted, 'fitted');
    assert.ok(fitted!.bytes.byteLength <= 10 * MB, String(fitted!.bytes.byteLength));
    assert.equal(fitted!.filename, 'replay.mp4');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only real MP4/MOV or Matroska headers reach ffmpeg; local files only', async () => {
  assert.equal(containerOf(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70])), 'mov');
  assert.equal(containerOf(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])), 'matroska');
  assert.equal(containerOf(new TextEncoder().encode('#EXTM3U\nfile:///etc/passwd')), null);
  const playlist = new File([new TextEncoder().encode('#EXTM3U\n#EXT-X-TARGETDURATION:1\nfile:///etc/passwd\n')], 'replay.mkv');
  assert.equal(await fitClip(await playlist.arrayBuffer(), playlist.name, 10 * MB), null, 'a playlist renamed .mkv is refused');
  const t = trimArgs('in', 'out.mp4', 'matroska');
  assert.deepEqual(t.slice(t.indexOf('-protocol_whitelist'), t.indexOf('-i') + 1), ['-protocol_whitelist', 'file', '-f', 'matroska', '-i']);
});

test('a small MP4 is posted as sent', async () => {
  const file = new File([new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, ...new Array(992).fill(0)])], 'clip.mp4', { type: 'video/mp4' });
  const fitted = await fitClip(await file.arrayBuffer(), file.name, 10 * MB);
  assert.equal(fitted!.bytes.byteLength, 1000);
});

test('the stored copy is a whole-clip stream copy with faststart; the poster one frame', () => {
  const r = remuxArgs('in', 'out.mp4', 'matroska');
  assert.ok(r.includes('copy') && r.includes('+faststart'));
  assert.ok(!r.includes('-sseof'), 'the whole clip, not the tail');
  assert.deepEqual(r.slice(r.indexOf('-protocol_whitelist'), r.indexOf('-i') + 1), ['-protocol_whitelist', 'file', '-f', 'matroska', '-i']);
  const p = posterArgs('in.mp4', 'p.jpg');
  assert.ok(p.includes('-frames:v') && p.includes('1'));
});

test('storableClip remuxes an MKV to MP4 and cuts a poster; refuses over the cap', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clipstore-test-'));
  try {
    const src = join(dir, 'replay.mkv');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30', '-f', 'lavfi', '-i', 'sine=f=440',
      '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', src]);
    const bytes = readFileSync(src);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const stored = await storableClip(ab, 100 * MB);
    assert.ok(stored, 'stored');
    assert.equal(containerOf(stored!.video.subarray(0, 16)), 'mov', 'an MP4 now');
    assert.ok(stored!.poster && stored!.poster[0] === 0xff && stored!.poster[1] === 0xd8, 'a JPEG poster');
    assert.equal(await storableClip(ab, 1000), null, 'bigger than the cap');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
