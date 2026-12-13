// Voice is dropped (lib/voice/voiceDropped): no voice page, no voice tip, every voice route a viewer or
// streamer calls gated to a 404, and the code and data kept. The Spectate surfaces sit behind the
// "Recording and live (beta)" switch like the rest of the module.
//
// Run: npx tsx --test tests/voice-dropped.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { DISCOVER_TIPS } from '../src/lib/discoverRules.ts';
import { discoverTip } from '../src/lib/reelBrowseRules.ts';
import { isVoicePath, isVoiceTip, voiceOn } from '../src/lib/voice/voiceDropped.ts';

const ROOT = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

function routes(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(ROOT, dir))) {
    const p = join(dir, n);
    if (statSync(join(ROOT, p)).isDirectory()) out.push(...routes(p));
    else if (n === 'route.ts') out.push(p);
  }
  return out;
}

test('voice is off, its page and its tip are gone', () => {
  assert.equal(voiceOn(), false);
  assert.ok(isVoicePath('/live/voice'));
  assert.ok(isVoicePath('/live/voice?x=1'));
  assert.ok(!isVoicePath('/live/iron-tavi'));
  assert.ok(isVoiceTip('reel-voice'));
  assert.ok(!isVoiceTip('live'));
  const page = read('src/app/live/voice/page.tsx');
  assert.match(page, /if \(!voiceOn\(\)\) notFound\(\)/);
});

test('no Discover or Reel tip ever points at voice', () => {
  for (let day = 0; day < 20; day++) assert.notEqual(discoverTip(true, day).url, '/live/voice');
  const voice = DISCOVER_TIPS.find((t) => t.key === 'reel-voice');
  assert.ok(voice, 'the tip is kept (staff can still see it)');
});

test('every voice route a viewer or streamer calls is gated off first thing, staff report routes kept', () => {
  const files = [
    ...routes('src/app/api/voice'),
    'src/app/api/live/[key]/voice/route.ts',
    'src/app/api/replays/[id]/voice/route.ts',
    'src/app/api/replays/sessions/[id]/voice/route.ts',
  ];
  assert.ok(files.length >= 10);
  for (const f of files) {
    const src = read(f);
    const handlers = [...src.matchAll(/^export async function (GET|POST|PUT|PATCH|DELETE)\(/gm)];
    assert.ok(handlers.length, f);
    const gates = [...src.matchAll(/const dropped = voiceDroppedGate\(\);\n\s*if \(dropped\) return dropped;/g)];
    assert.equal(gates.length, handlers.length, `${f}: every handler gated`);
  }
  for (const f of routes('src/app/api/staff/voice-reports')) assert.ok(!read(f).includes('voiceDroppedGate'), `${f}: staff still handle old reports`);
});

test('every voice entry point in the UI asks voiceOn()', () => {
  assert.match(read('src/components/live/LiveHostBar.tsx'), /owner && voiceOn\(\) && <VoiceControl/);
  assert.match(read('src/components/live/LivePlayer.tsx'), /voiceOn\(\) && <LiveVoice/);
  assert.match(read('src/components/studio/SessionBrowser.tsx'), /voiceOn\(\) && <SessionVoice/);
  assert.match(read('src/components/studio/ReplayStudio.tsx'), /voiceKinds=\{voiceOn\(\) \? voiceKinds : \[\]\}/);
  assert.match(read('src/components/Replay3DViewer.tsx'), /voiceOn\(\) && <ClipVoice/);
  assert.match(read('src/lib/voice/studioVoice.ts'), /if \(!voiceOn\(\)\) return out;/);
});

test('Spectate stays behind the "Recording and live (beta)" switch', () => {
  // Live now: the switch is read before either list (Streaming or Spectate) is built.
  const live = read('src/app/live/page.tsx');
  assert.ok(live.indexOf('recordingOn(userId)') > 0 && live.indexOf('recordingOn(userId)') < live.indexOf('platformLiveNow(now)'));
  // The players carrying the portrait layout and picture settings are only on gated pages and routes.
  assert.match(read('src/app/live/[key]/page.tsx'), /await requireRecording\(\);/);
  assert.match(read('src/app/replay/session/[id]/page.tsx'), /await requireRecording\(\);/);
  assert.match(read('src/app/api/activity/live/route.ts'), /recordingApiGate\(\)/);
  // Nothing else renders the spectate components.
  const users = new Set<string>();
  const walk = (dir: string) => {
    for (const n of readdirSync(join(ROOT, dir))) {
      const p = join(dir, n);
      if (statSync(join(ROOT, p)).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(n) && !p.includes('components/spectate') && /@\/components\/spectate\/(SpectateView|PictureControls|PortraitSheet|PortraitHud)/.test(read(p))) users.add(p);
    }
  };
  walk('src');
  assert.deepEqual([...users].sort(), ['src/components/live/LivePlayer.tsx', 'src/components/studio/SessionBrowser.tsx']);
});
