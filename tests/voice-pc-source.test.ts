// Where the voice page's PC audio comes from (lib/voice/pcSource): the system and browser, what an
// input is, and which ways in each system gets. Pure.
//
// Run: npm run test:voice-pc

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyInput,
  detectPlatform,
  inputGone,
  inputOptions,
  parseSavedPcSource,
  pcHowTo,
  pcInputConstraints,
  pcModes,
  pickInput,
  pickMode,
  screenAudioWorks,
  type VoicePlatform,
} from '../src/lib/voice/pcSource.ts';

const UA = {
  chromeLinux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  chromeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  chromeOs: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  firefoxWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
};

test('detectPlatform reads the OS and browser from the user agent', () => {
  assert.deepEqual(detectPlatform({ userAgent: UA.chromeLinux }), { os: 'linux', browser: 'chromium' });
  assert.deepEqual(detectPlatform({ userAgent: UA.chromeWin }), { os: 'windows', browser: 'chromium' });
  assert.deepEqual(detectPlatform({ userAgent: UA.edgeWin }), { os: 'windows', browser: 'chromium' });
  assert.deepEqual(detectPlatform({ userAgent: UA.chromeMac }), { os: 'mac', browser: 'chromium' });
  assert.deepEqual(detectPlatform({ userAgent: UA.chromeOs }), { os: 'chromeos', browser: 'chromium' });
  assert.deepEqual(detectPlatform({ userAgent: UA.firefoxLinux }), { os: 'linux', browser: 'firefox' });
  assert.deepEqual(detectPlatform({ userAgent: UA.firefoxWin }), { os: 'windows', browser: 'firefox' });
  assert.deepEqual(detectPlatform({ userAgent: UA.safariMac }), { os: 'mac', browser: 'safari' });
  assert.deepEqual(detectPlatform({ userAgent: UA.chromeAndroid }), { os: 'android', browser: 'chromium' });
  assert.deepEqual(detectPlatform({ userAgent: UA.chromeIos }), { os: 'ios', browser: 'safari' });
  assert.deepEqual(detectPlatform({ userAgent: '' }), { os: 'other', browser: 'other' });
});

test('detectPlatform prefers userAgentData where Chromium gives it', () => {
  // A frozen UA string can say Windows-ish things; the platform hint wins.
  assert.equal(detectPlatform({ userAgent: UA.chromeLinux, uaPlatform: 'Chrome OS' }).os, 'chromeos');
  assert.equal(detectPlatform({ userAgent: UA.chromeLinux, uaPlatform: 'macOS' }).os, 'mac');
  assert.equal(detectPlatform({ userAgent: UA.chromeLinux, uaPlatform: 'Windows' }).os, 'windows');
  assert.equal(detectPlatform({ userAgent: UA.chromeLinux, uaPlatform: 'Linux' }).os, 'linux');
  assert.equal(detectPlatform({ userAgent: 'Something', brands: [{ brand: 'Not A Brand' }, { brand: 'Chromium' }] }).browser, 'chromium');
});

test('classifyInput: "Monitor of" is system sound, loopbacks too, everything else is an input', () => {
  assert.equal(classifyInput('Monitor of Built-in Audio Analog Stereo'), 'monitor');
  assert.equal(classifyInput('Monitor of USB Headset'), 'monitor');
  assert.equal(classifyInput('alsa_output.pci-0000_00_1f.3.analog-stereo.monitor'), 'monitor');
  assert.equal(classifyInput('Stereo Mix (Realtek(R) Audio)'), 'loopback');
  assert.equal(classifyInput('CABLE Output (VB-Audio Virtual Cable)'), 'loopback');
  assert.equal(classifyInput('BlackHole 2ch'), 'loopback');
  assert.equal(classifyInput('Built-in Audio Analog Stereo'), 'input');
  assert.equal(classifyInput('Microphone (Blue Yeti)'), 'input');
  // A studio monitor mic isn't a monitor source.
  assert.equal(classifyInput('Monitor Mic Pro'), 'input');
  assert.equal(classifyInput(''), 'input');
});

test('inputOptions puts system sound first, names it, and drops the default aliases', () => {
  const opts = inputOptions([
    { deviceId: 'default', label: 'Default' },
    { deviceId: 'mic1', label: 'Built-in Audio Analog Stereo' },
    { deviceId: 'mon1', label: 'Monitor of Built-in Audio Analog Stereo' },
    { deviceId: 'communications', label: 'Communications' },
    { deviceId: 'mix', label: 'Stereo Mix (Realtek(R) Audio)' },
    { deviceId: 'mon1', label: 'Monitor of Built-in Audio Analog Stereo' },
  ]);
  assert.deepEqual(
    opts.map((o) => [o.value, o.kind, o.label]),
    [
      ['mon1', 'monitor', 'System sound (monitor): Built-in Audio Analog Stereo'],
      ['mix', 'loopback', 'System sound: Stereo Mix (Realtek(R) Audio)'],
      ['mic1', 'input', 'Built-in Audio Analog Stereo'],
    ],
  );
});

test('inputOptions names blank inputs (before the mic is allowed)', () => {
  const opts = inputOptions([
    { deviceId: 'a', label: '' },
    { deviceId: 'b', label: '' },
  ]);
  assert.deepEqual(opts.map((o) => o.label), ['Input 1', 'Input 2']);
});

const P = (os: VoicePlatform['os'], browser: VoicePlatform['browser']): VoicePlatform => ({ os, browser });
const modesOf = (p: VoicePlatform, dm = true) => pcModes(p, dm).map((m) => m.mode);

test('pcModes: screen share with system sound only for Chromium on Windows and ChromeOS', () => {
  assert.deepEqual(modesOf(P('windows', 'chromium')), ['screen', 'device', 'tab']);
  assert.deepEqual(modesOf(P('chromeos', 'chromium')), ['screen', 'device', 'tab']);
  assert.deepEqual(modesOf(P('linux', 'chromium')), ['device', 'tab']);
  assert.deepEqual(modesOf(P('mac', 'chromium')), ['device', 'tab']);
  assert.equal(screenAudioWorks(P('linux', 'chromium')), false);
  assert.equal(screenAudioWorks(P('windows', 'firefox')), false);
});

test('pcModes: Firefox and Safari get the input list only', () => {
  assert.deepEqual(modesOf(P('linux', 'firefox')), ['device']);
  assert.deepEqual(modesOf(P('windows', 'firefox')), ['device']);
  assert.deepEqual(modesOf(P('mac', 'safari')), ['device']);
});

test('pcModes: no screen share API means no screen or tab', () => {
  assert.deepEqual(modesOf(P('windows', 'chromium'), false), ['device']);
  assert.deepEqual(modesOf(P('android', 'chromium')), ['device']);
});

test('pickMode keeps the remembered way only while it is offered', () => {
  const linux = pcModes(P('linux', 'chromium'));
  assert.equal(pickMode(linux, 'tab'), 'tab');
  assert.equal(pickMode(linux, 'screen'), 'device');
  assert.equal(pickMode(linux, null), 'device');
  assert.equal(pickMode(pcModes(P('windows', 'chromium')), null), 'screen');
});

test('pickInput: remembered id, then the same name, then the first system input', () => {
  const opts = inputOptions([
    { deviceId: 'mic1', label: 'USB Mic' },
    { deviceId: 'mon1', label: 'Monitor of Speakers' },
    { deviceId: 'mon2', label: 'Monitor of Headset' },
  ]);
  assert.equal(pickInput(opts, { deviceId: 'mic1', label: null }), 'mic1');
  assert.equal(pickInput(opts, { deviceId: 'rotated', label: 'System sound (monitor): Headset' }), 'mon2');
  assert.equal(pickInput(opts, { deviceId: 'gone', label: 'Gone' }), 'mon1');
  assert.equal(pickInput(opts, null), 'mon1');
  assert.equal(pickInput(inputOptions([{ deviceId: 'mic1', label: 'USB Mic' }]), null), null);
});

test('parseSavedPcSource takes only what it understands', () => {
  assert.deepEqual(parseSavedPcSource({ mode: 'device', deviceId: 'x', label: 'L' }), { mode: 'device', deviceId: 'x', label: 'L' });
  assert.deepEqual(parseSavedPcSource({ mode: 'tab', deviceId: 3 }), { mode: 'tab', deviceId: null, label: null });
  assert.equal(parseSavedPcSource({ mode: 'system' }), null);
  assert.equal(parseSavedPcSource('device'), null);
  assert.equal(parseSavedPcSource(null), null);
  assert.equal(parseSavedPcSource([]), null);
});

test('inputGone spots an input that left the list', () => {
  assert.equal(inputGone([{ deviceId: 'a', label: '' }], 'a'), false);
  assert.equal(inputGone([{ deviceId: 'b', label: '' }], 'a'), true);
});

test('pcHowTo says the right thing per system', () => {
  assert.match(pcHowTo(P('linux', 'chromium')).join(' '), /Monitor of/);
  assert.match(pcHowTo(P('windows', 'chromium')).join(' '), /entire screen/);
  assert.match(pcHowTo(P('windows', 'firefox')).join(' '), /Stereo Mix/);
  assert.match(pcHowTo(P('mac', 'chromium')).join(' '), /loopback/);
  assert.match(pcHowTo(P('linux', 'firefox')).join(' '), /Firefox gives no sound/);
  assert.match(pcHowTo(P('android', 'chromium')).join(' '), /computer/);
  for (const os of ['linux', 'windows', 'mac', 'chromeos', 'android', 'ios', 'other'] as const)
    for (const l of pcHowTo(P(os, 'chromium'))) assert.ok(!l.includes(' · '), 'no middle-dot joins');
});

test('the PC input opens with echo cancelling, noise suppression and level control off', () => {
  const c = pcInputConstraints('mon1').audio as MediaTrackConstraints;
  assert.deepEqual(c.deviceId, { exact: 'mon1' });
  assert.equal(c.echoCancellation, false);
  assert.equal(c.noiseSuppression, false);
  assert.equal(c.autoGainControl, false);
});
