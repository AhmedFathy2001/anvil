/**
 * The render page (bundled by build.mts, served by worker.mts on 127.0.0.1 only): one bare
 * Replay3DViewer over the job's tape, drawn frame by frame through the studio's own compositor
 * (lib/studio/compose) and encoded by its own exporter (lib/replay3d/export, WebCodecs to MP4), the
 * game's sound and the recorded voice mixed under it as a studio export mixes them.
 *
 *   __rw.render(job)  draws job.fromMs..job.toMs (tape ms: after the replay's first tick stamp) as the
 *                     player saw it: the recording's own shape and size (its client canvas), at most
 *                     job.width x job.height pixels, through their own camera; POSTs the file to
 *                     /result, resolves to its facts
 *
 * The page knows no secret and talks only to the worker that served it: /tape.json, /voice and
 * /voice/<track>/<seq> (the worker fetches those from the site), and /api/osrs-cache (game files).
 * Be-right-back stretches are drawn as the viewer's BRB card, silent.
 */
import { createRoot } from "react-dom/client";

import Replay3DViewer, { type ViewerScene } from "@/components/Replay3DViewer";
import { clientSize } from "@/lib/replay3d/clientFrame";
import { encodeFrames, recordedSize, type EncodeAudio } from "@/lib/replay3d/export";
import { brbAt } from "@/lib/replay3d/overlays/hub";
import { pageFonts } from "@/lib/replay3d/overlay";
import { makeComposer, mixAudio } from "@/lib/studio/compose";
import { DEFAULT_LOOK } from "@/lib/studio/effects";
import { DEFAULT_LANES, type GameAudioSource } from "@/lib/studio/gameAudio";
import type { Segment } from "@/lib/studio/sequence";
import { holdAll, sourceOf } from "@/lib/studio/sources";
import { sceneClock } from "@/lib/voice/studioVoice";
import type { RecordedVoiceSource } from "@/lib/voice/studioMix";

interface Job {
  fromMs: number;
  toMs: number;
  /** The most pixels to draw (width x height): the recording's own size, scaled down to fit. */
  width: number;
  height: number;
  fps: number;
  /** Measuring only: leave the interface out. */
  hud?: boolean;
  /** Checking only (worker --local --vertical): the vertical video (9:16, a crop of the player's view) instead. */
  vertical?: boolean;
}

const root = createRoot(document.getElementById("root")!);

function loadScene(): Promise<ViewerScene> {
  return new Promise((resolve) => {
    root.render(
      <div style={{ width: 1280, height: 720, position: "relative", background: "#000" }}>
        <Replay3DViewer
          id={0}
          src="/tape.json"
          fixture={false}
          bare
          plugins
          autoplay={false}
          shareKey="render-worker"
          onScene={(s) => {
            if (s) resolve(s);
          }}
        />
      </div>,
    );
  });
}

/** Scene ms at tape ms `t` (ms after the first stamp): between the two ticks around it. */
function sceneAtTape(stamps: number[], times: number[], t: number): number {
  const e = stamps[0] + t;
  let i = 0;
  while (i + 1 < stamps.length && stamps[i + 1] <= e) i++;
  if (i + 1 >= stamps.length) return times[i] + Math.max(0, e - stamps[i]);
  const s0 = stamps[i];
  const s1 = stamps[i + 1];
  return times[i] + (s1 > s0 ? Math.max(0, Math.min(1, (e - s0) / (s1 - s0))) * (times[i + 1] - times[i]) : 0);
}

/** The BRB card, as components/replay3d/BrbCard draws it, onto the frame. */
function drawBrb(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "#1a120b";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#d4a53c";
  ctx.fillRect(w / 2 - 2, h / 2 - 56, 4, 20);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(h / 20)}px sans-serif`;
  ctx.fillText("Be right back", w / 2, h / 2);
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.font = `400 ${Math.round(h / 45)}px sans-serif`;
  ctx.fillText("The player hid their screen for a moment.", w / 2, h / 2 + h / 18);
}

async function render(job: Job): Promise<{ bytes: number; ms: number; codec: string; audio: string | null; drawMs: number; frames: number; width: number; height: number }> {
  const t0 = performance.now();
  const step = (what: string) => console.debug(`[render] ${what} ${Math.round(performance.now() - t0)}ms`);
  const scene = await loadScene();
  step("scene");
  const src = await sourceOf(scene);
  // As the player saw it: the client's own shape and size, the whole game window edge to edge.
  const { width, height } = job.vertical ? recordedSize([9, 16], { shortSide: Math.min(job.width, job.height), maxPixels: job.width * job.height }) : recordedSize(clientSize(scene.replay.frames), { maxPixels: job.width * job.height });
  const { stamps, times } = sceneClock(scene);
  const inMs = sceneAtTape(stamps, times, job.fromMs);
  const outMs = Math.max(inMs + 100, Math.min(scene.playback.duration, sceneAtTape(stamps, times, job.toMs)));
  const seg = { replayId: 1, inMs, outMs, effects: [], look: DEFAULT_LOOK, camera: "game", hud: job.hud !== false, plugins: true, transition: "cut", label: "render" } as unknown as Segment;
  const release = holdAll([scene]);
  try {
    const composer = makeComposer({ segments: [seg], sources: new Map([[1, src]]), branding: { watermark: true, endCard: false }, fonts: pageFonts(), mouse: true });

    // Sound: the game's (as the player heard it, lib/replay3d/audio) and the recorded voice, as a public viewer hears it.
    const game = new Map<number, GameAudioSource>();
    if (scene.audio) {
      await scene.audio.ready;
      step("sound");
      game.set(1, { sound: scene.audio.sound, bank: scene.audio.bank });
    }
    const recorded = new Map<number, RecordedVoiceSource>();
    const voice = (await fetch("/voice").then((r) => (r.ok ? r.json() : { tracks: [] })).catch(() => ({ tracks: [] }))) as { tracks: RecordedVoiceSource["tracks"] };
    if (voice.tracks?.length) recorded.set(1, { tracks: voice.tracks, stamps, times, url: (t, s) => `/voice/${t}/${s}` });
    step("voice");
    let audio: EncodeAudio | null = await mixAudio({ game: game.size ? { sources: game, lanes: DEFAULT_LANES, segments: [seg] } : undefined, recorded }, composer.length);

    // Be-right-back: the card, and silence.
    const frames = scene.replay.frames as unknown as readonly unknown[][];
    const brb = (t: number) => brbAt(frames[scene.playback.tickAt(composer.where(t).sceneMs)]);
    if (audio) {
      const rate = audio.sampleRate;
      const step = 20;
      for (let t = 0; t < composer.length; t += step) {
        if (!brb(t)) continue;
        const a = Math.floor((t / 1000) * rate);
        const b = Math.min(audio.channels[0].length, Math.ceil(((t + step) / 1000) * rate));
        for (const ch of audio.channels) ch.fill(0, a, b);
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false })!;
    const count = Math.max(1, Math.ceil((composer.length * job.fps) / 1000 - 1e-6));
    step("mixed");
    let composeMs = 0;
    const tDraw = performance.now();
    const clip = await encodeFrames({
      canvas,
      frames: count,
      fps: job.fps,
      lengthMs: composer.length,
      audio: audio ?? undefined,
      onProgress: (done, n) => {
        if (done % 30 === 0 || done === n) step(`frame ${done}/${n} compose ${Math.round(composeMs)}ms`);
      },
      draw: (_i, ms) => {
        const a = performance.now();
        composer.draw(ctx, width, height, ms);
        if (brb(ms)) drawBrb(ctx, width, height);
        composeMs += performance.now() - a;
      },
    });
    audio = null;
    step(`encoded ${clip.codec} ${clip.audioCodec ?? "silent"}`);
    const drawMs = performance.now() - tDraw;
    const res = await fetch("/result", { method: "POST", body: clip.blob, headers: { "Content-Type": clip.mime } });
    if (!res.ok) throw new Error(`result ${res.status}`);
    return { bytes: clip.blob.size, ms: performance.now() - t0, codec: clip.codec, audio: clip.audioCodec ?? null, drawMs, frames: count, width, height };
  } finally {
    release();
    root.render(null);
  }
}

(window as unknown as { __rw: unknown }).__rw = { render };
