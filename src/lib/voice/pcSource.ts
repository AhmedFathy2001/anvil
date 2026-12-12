/**
 * Where the voice page's PC audio track comes from (components/voice/PcSourcePicker). Browsers only
 * hand out the computer's own sound in a few places, so the page offers the ways that work on the
 * streamer's system and browser:
 *
 *   - device: an audio input picked from the browser's list. On Linux, PulseAudio and PipeWire list a
 *     "Monitor of <output>" input for every output, which is the real system sound; on Windows the
 *     same list has "Stereo Mix" or a virtual cable when one is set up; on macOS a loopback driver
 *     shows up here once installed.
 *   - screen: the screen-share picker with "share system audio", which only Chromium on Windows and
 *     ChromeOS offers, and only when the whole screen is shared.
 *   - tab: the screen-share picker's tab sound. Chromium anywhere; the last resort, one tab only.
 *
 * Firefox and Safari give no sound with a screen share, so they get the device list only.
 *
 * Pure: no browser objects, only the strings and lists read from them, so all of it is tested
 * (tests/voice-pc-source.test.ts).
 */

export type VoiceOs = 'windows' | 'mac' | 'linux' | 'chromeos' | 'android' | 'ios' | 'other';
export type VoiceBrowser = 'chromium' | 'firefox' | 'safari' | 'other';
export interface VoicePlatform {
  os: VoiceOs;
  browser: VoiceBrowser;
}

/** What the browser says about itself: the user-agent string and, where there is one, userAgentData. */
export interface PlatformHints {
  userAgent: string;
  /** navigator.userAgentData.platform (Chromium only): "Windows", "macOS", "Linux", "Chrome OS", "Android". */
  uaPlatform?: string | null;
  /** navigator.userAgentData.brands (Chromium only). */
  brands?: readonly { brand: string }[] | null;
}

export function detectPlatform(h: PlatformHints): VoicePlatform {
  const ua = h.userAgent || '';
  const p = (h.uaPlatform || '').toLowerCase();
  let os: VoiceOs;
  if (p) {
    if (p.startsWith('win')) os = 'windows';
    else if (p === 'macos' || p.startsWith('mac')) os = 'mac';
    else if (p.includes('chrome os') || p === 'chromeos') os = 'chromeos';
    else if (p === 'android') os = 'android';
    else if (p === 'ios') os = 'ios';
    else if (p === 'linux') os = 'linux';
    else os = 'other';
  } else if (/CrOS/.test(ua)) os = 'chromeos';
  else if (/Android/i.test(ua)) os = 'android';
  else if (/iPhone|iPad|iPod/.test(ua)) os = 'ios';
  else if (/Windows/.test(ua)) os = 'windows';
  else if (/Macintosh|Mac OS X/.test(ua)) os = 'mac';
  else if (/Linux|X11/.test(ua)) os = 'linux';
  else os = 'other';

  let browser: VoiceBrowser;
  if (/Firefox\/|FxiOS\//.test(ua)) browser = 'firefox';
  else if (h.brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge|Opera|Brave/i.test(b.brand))) browser = 'chromium';
  else if (/Chrome\/|Chromium\/|Edg\/|OPR\//.test(ua) && !/CriOS/.test(ua)) browser = 'chromium';
  else if (/Safari\//.test(ua)) browser = 'safari';
  else browser = 'other';
  // Every browser on iOS is Safari underneath.
  if (os === 'ios') browser = 'safari';
  return { os, browser };
}

/** What an audio input is: the system's own sound (a monitor or loopback) or a mic-like input. */
export type InputKind = 'monitor' | 'loopback' | 'input';

/**
 * "Monitor of …" is PulseAudio/PipeWire's name for an output's sound as an input (some systems
 * spell it ".monitor"). The loopback names are the ones Windows and the common virtual drivers use
 * for "what the computer plays"; matched loosely, the user can always pick another.
 */
export function classifyInput(label: string): InputKind {
  const l = label.trim().toLowerCase();
  if (/^monitor of\b/.test(l) || /\.monitor\b/.test(l) || /\bmonitor of\b/.test(l)) return 'monitor';
  if (/stereo mix|what u hear|wave out mix|\bloopback\b|cable output|virtual (audio )?cable|\bvb-audio\b|\bvoicemeeter\b|\bblackhole\b|\bsoundflower\b|\bsystem (audio|sound)\b/.test(l)) return 'loopback';
  return 'input';
}

export const isSystemInput = (label: string): boolean => classifyInput(label) !== 'input';

/** The bits of a MediaDeviceInfo the picker needs. */
export interface AudioInputInfo {
  deviceId: string;
  label: string;
  groupId?: string;
}

export interface InputOption {
  value: string;
  label: string;
  kind: InputKind;
}

/**
 * The input list for the picker: system sound first (monitors, then loopbacks), then everything
 * else. "default" and "communications" are Chromium's aliases of a real device and are dropped so
 * nothing shows twice. Blank labels (before the mic is allowed) become "Input 1", "Input 2".
 */
export function inputOptions(devices: readonly AudioInputInfo[]): InputOption[] {
  const seen = new Set<string>();
  const out: InputOption[] = [];
  let blank = 0;
  for (const d of devices) {
    if (!d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications' || seen.has(d.deviceId)) continue;
    seen.add(d.deviceId);
    const raw = d.label.trim();
    const kind = raw ? classifyInput(raw) : 'input';
    const label = !raw ? `Input ${++blank}` : kind === 'monitor' ? `System sound (monitor): ${raw.replace(/^monitor of\s*/i, '')}` : kind === 'loopback' ? `System sound: ${raw}` : raw;
    out.push({ value: d.deviceId, label, kind });
  }
  const rank: Record<InputKind, number> = { monitor: 0, loopback: 1, input: 2 };
  return out.map((o, i) => ({ o, i })).sort((a, b) => rank[a.o.kind] - rank[b.o.kind] || a.i - b.i).map((x) => x.o);
}

export type PcMode = 'device' | 'screen' | 'tab';

export interface PcModeOption {
  mode: PcMode;
  label: string;
  note: string;
}

/** True where a screen share can carry the whole system's sound: Chromium on Windows and ChromeOS. */
export const screenAudioWorks = (p: VoicePlatform): boolean => p.browser === 'chromium' && (p.os === 'windows' || p.os === 'chromeos');
/** True where a screen share can carry a tab's sound: Chromium on a desktop. */
export const tabAudioWorks = (p: VoicePlatform): boolean => p.browser === 'chromium' && p.os !== 'android' && p.os !== 'ios';

/**
 * The ways to get PC sound on this system, best first. The input device is always there (it is the
 * one way that works in every desktop browser); the screen share with system sound only where it
 * exists; the tab last, where it exists.
 */
export function pcModes(p: VoicePlatform, hasDisplayMedia = true): PcModeOption[] {
  const device: PcModeOption = {
    mode: 'device',
    label: 'Input device',
    note:
      p.os === 'linux'
        ? 'Pick the "Monitor of" input for the speakers or headset you listen on.'
        : p.os === 'windows'
          ? 'Pick "Stereo Mix" or a virtual cable if your PC has one.'
          : p.os === 'mac'
            ? 'Pick your loopback device once it is installed.'
            : 'Pick an input that carries your computer’s sound.',
  };
  const screen: PcModeOption = { mode: 'screen', label: 'Share your screen with system sound', note: 'Share your entire screen, not a window or tab, and keep "Share system audio" ticked. Only the sound is kept.' };
  const tab: PcModeOption = { mode: 'tab', label: 'One browser tab’s sound', note: 'Last resort: only the sound of the tab you pick, nothing from the game client or other apps.' };
  const out: PcModeOption[] = [];
  if (screenAudioWorks(p) && hasDisplayMedia) out.push(screen, device);
  else out.push(device);
  if (tabAudioWorks(p) && hasDisplayMedia) out.push(tab);
  return out;
}

/** The mode to start on: the remembered one if it is still offered, else the first. */
export function pickMode(modes: readonly PcModeOption[], saved: PcMode | null | undefined): PcMode {
  return modes.find((m) => m.mode === saved)?.mode ?? modes[0]?.mode ?? 'device';
}

/** The remembered device, per browser (localStorage). */
export interface SavedPcSource {
  mode: PcMode;
  deviceId: string | null;
  label: string | null;
}

export const PC_SOURCE_KEY = 'anvil:voice-pc-source';

export function parseSavedPcSource(raw: unknown): SavedPcSource | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const mode = o.mode === 'device' || o.mode === 'screen' || o.mode === 'tab' ? o.mode : null;
  if (!mode) return null;
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length < 512 ? v : null);
  return { mode, deviceId: str(o.deviceId), label: str(o.label) };
}

/**
 * The input to select: the remembered one by id; if the id changed (some browsers rotate them), the
 * one with the same name; else the first system-sound input; else nothing (the user picks).
 */
export function pickInput(options: readonly InputOption[], saved: Pick<SavedPcSource, 'deviceId' | 'label'> | null | undefined): string | null {
  if (saved?.deviceId && options.some((o) => o.value === saved.deviceId)) return saved.deviceId;
  if (saved?.label) {
    const byName = options.find((o) => o.label === saved.label);
    if (byName) return byName.value;
  }
  return options.find((o) => o.kind !== 'input')?.value ?? null;
}

/** Whether the device in use is gone from the list (unplugged, its output removed). */
export const inputGone = (devices: readonly AudioInputInfo[], deviceId: string): boolean => !devices.some((d) => d.deviceId === deviceId);

/** The "How to get your PC sound" lines for this system. */
export function pcHowTo(p: VoicePlatform): string[] {
  if (p.os === 'android' || p.os === 'ios') return ['Phones and tablets don’t let a web page hear the device’s own sound. Use a computer for PC audio.'];
  const lines: string[] = [];
  if (p.os === 'linux')
    lines.push(
      'Choose the input named "Monitor of" and the speakers or headset you listen on. That is your whole system’s sound.',
      'Don’t see one? Open your sound settings (or pavucontrol) and check the output’s monitor isn’t hidden or disabled.',
    );
  else if (p.os === 'windows')
    lines.push(
      screenAudioWorks(p)
        ? 'Easiest: share your entire screen and keep "Share system audio" ticked. Only the sound is kept, never the picture.'
        : 'Chrome or Edge can share your whole system’s sound. In this browser, use an input device.',
      'Or choose "Stereo Mix" (turn it on under Sound settings, Recording) or a virtual audio cable as the input.',
    );
  else if (p.os === 'mac')
    lines.push(
      'macOS doesn’t let browsers hear the system’s sound by itself. Install a loopback (virtual audio) driver and send your sound through it.',
      'Once it is installed it shows up in the input list here. Pick it.',
    );
  else if (p.os === 'chromeos') lines.push('Share your entire screen and keep "Share system audio" ticked. Only the sound is kept.');
  else lines.push('Choose an input that carries your computer’s sound, if your system has one.');
  if (p.browser === 'firefox') lines.push('Firefox gives no sound with a screen share, so the input list is the only way here.');
  else if (p.browser === 'safari') lines.push('Safari gives no sound with a screen share, so the input list is the only way here.');
  return lines;
}

/** The constraints for a PC sound input: no echo cancelling (it would cancel the game itself), no noise suppression, no level control. */
export const pcInputConstraints = (deviceId: string): MediaStreamConstraints => ({
  audio: { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
  video: false,
});

/**
 * How to keep the game out of the PC track on this system (the replay already plays the game's own
 * sounds, so a PC track with the game in it plays them twice). Advice only: the page doesn't touch
 * the system's mixer.
 */
export function muteGameTip(os: VoiceOs): string {
  if (os === 'linux') return 'The monitor carries everything you hear. In pavucontrol\u2019s Playback tab, move RuneLite to another output, or mute the game in RuneLite while you stream.';
  if (os === 'windows') return 'In the Volume mixer, mute RuneLite or send it to another output while you stream, so this track carries only your music and calls.';
  if (os === 'mac') return 'Leave RuneLite on your normal output and send only music and calls through the loopback device.';
  return 'Mute RuneLite in your system\u2019s volume mixer, or mute the game in RuneLite while you stream.';
}
