/**
 * The page's one audio context and whether the browser lets it play. Small on purpose: the sound
 * button (components/replay3d/SoundControls) reads it without pulling in the sound engine.
 */
let shared: AudioContext | null = null;
const stateSubs = new Set<() => void>();
const tellState = () => {
  for (const cb of stateSubs) cb();
};

/** The page's one audio context (browsers cap how many a page may have), made on first use. */
export function sharedAudioContext(): AudioContext | null {
  if (shared) return shared;
  const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
  if (!Ctor) return null;
  shared = new Ctor({ latencyHint: 'interactive' });
  shared.addEventListener('statechange', tellState);
  armAudioUnlock();
  tellState();
  return shared;
}

/**
 * Lets the page's audio start: makes the context if there is none yet and resumes it. Browsers only
 * allow that inside a click or key press (after a reload there has been none, so a context made by
 * the playing replay waits, suspended), so this is called from the press itself: the sound button,
 * and any press anywhere on the page once a replay with sound is up (armAudioUnlock).
 */
export function unlockAudio(): void {
  const ctx = sharedAudioContext();
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {});
}

let armed = false;
/** From now on the first press anywhere on the page starts the audio (unlockAudio), whenever it comes. */
export function armAudioUnlock(): void {
  if (armed || typeof window === 'undefined') return;
  armed = true;
  window.addEventListener('pointerdown', unlockAudio, true);
  window.addEventListener('keydown', unlockAudio, true);
}

/**
 * The page's audio: 'none' before any replay made the context, 'running' when it plays, 'suspended'
 * while the browser holds it back for want of a click (the sound button shows that, not "on").
 */
export function audioState(): 'none' | 'running' | 'suspended' | 'closed' {
  if (!shared) return 'none';
  return shared.state === 'running' ? 'running' : shared.state === 'closed' ? 'closed' : 'suspended';
}

export function subscribeAudioState(cb: () => void): () => void {
  stateSubs.add(cb);
  return () => stateSubs.delete(cb);
}

let rebuilt = false;
/** The replay playing rebuilt its game sound from the game data (its player had the game muted). */
export function setGameSoundRebuilt(on: boolean): void {
  if (on === rebuilt) return;
  rebuilt = on;
  tellState();
}
export const gameSoundRebuilt = (): boolean => rebuilt;
