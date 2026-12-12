'use client';

import PluginsMenu from '@/components/replay3d/PluginsMenu';
import type { PluginEntry } from '@/lib/replay3d/overlays/catalog';
import type { LookChoice, PluginPrefs } from '@/lib/replay3d/pluginPrefs';
import { useState } from 'react';

import Input from '@/components/Input';
import Select from '@/components/Select';
import Slider from '@/components/Slider';
import Switch from '@/components/Switch';
import { EFFECT_LABELS, effectSpan, GRADE_PRESETS, GRADES, LETTERBOX_LABELS, LETTERBOXES, type Effect, type EffectKind, type GradeId, type Letterbox, type Look } from '@/lib/studio/effects';
import type { PathStyle } from '@/lib/studio/campath';
import { ASPECT_IDS, isBlend, TRANSITION_LABELS, TRANSITION_MS_MAX, TRANSITION_MS_MIN, TRANSITIONS, type AspectId, type SegmentCamera, type Transition } from '@/lib/studio/sequence';

import { REEL_FOCUS_MAX, REEL_ZOOM, REEL_ZOOM_MAX, REEL_ZOOM_MIN, type Reframe } from '@/lib/studio/reel';

import { formatClock } from './clock';
import EffectEditor, { ADD_ORDER, EFFECT_HINTS, EFFECT_ICONS, EFFECT_SHORT } from './EffectEditor';
import { Icon } from './icons';
import { ASPECT_NAMES, ASPECT_SHORT, SharePanel, type CameraChoice, type ShareInfo } from './panels';
import type { Mode } from './TopBar';
import { PanelHeader, Row, Section, Segmented, selectSm, toolBtn } from './ui';

/** The cinematic free camera and recorded camera paths (Camera mode). */
export interface CineControls {
  on: boolean;
  onToggle: (v: boolean) => void;
  /** The clip's path smoothing (or, with no path yet, the one the next recording gets). */
  smoothing: number;
  onSmoothing: (v: number) => void;
  recording: boolean;
  onRecord: () => void;
  /** The replay's speed while recording (the path keeps clip time: it plays back at full speed). */
  rate: '0.25' | '0.5' | '1';
  onRate: (r: '0.25' | '0.5' | '1') => void;
  /** Record over the whole clip, or from the playhead on (the rest of the path stays). */
  range: 'clip' | 'here';
  onRange: (r: 'clip' | 'here') => void;
  onAddKey: () => void;
  /** Keys in this clip's path (0: none). */
  keys: number;
  usingPath: boolean;
  onUsePath: () => void;
  onClearPath: () => void;
  selectedKey: number | null;
  onDeleteKey: () => void;
  style: PathStyle;
  onStyle: (patch: Partial<PathStyle>) => void;
  /** Who the subject lock keeps centred. */
  subjectLabel: string;
}

export interface InspectorProps {
  mode: Mode;
  ready: boolean;
  // Clip
  inMs: number;
  outMs: number;
  duration: number;
  clipLength: number;
  onSetIn: () => void;
  onSetOut: () => void;
  onGo: (ms: number) => void;
  onWhole: () => void;
  onSuggest: (() => void) | null;
  loop: boolean;
  onLoop: (v: boolean) => void;
  // Camera
  camera: SegmentCamera;
  onCamera: (c: SegmentCamera) => void;
  cameraChoices: CameraChoice[];
  freeCamera: boolean;
  onOwnView: (() => void) | null;
  /** Who the shots follow, and who they may follow. */
  subject: string;
  subjects: { value: string; label: string }[];
  onSubject: (key: string) => void;
  // Effects
  effects: Effect[];
  selectedFx: string | null;
  onSelectFx: (id: string | null) => void;
  onAddFx: (k: EffectKind) => void;
  onChangeFx: (e: Effect) => void;
  onRemoveFx: (id: string) => void;
  playhead: () => number;
  onCentreOnYou: (() => { x: number; y: number } | null) | null;
  presets: readonly { name: string; kind: EffectKind }[];
  onApplyPreset: (name: string) => void;
  onSavePreset: (fx: Effect) => void;
  onDeletePreset: (name: string) => void;
  // Cinematic camera
  cine: CineControls | null;
  // Look
  look: Look;
  onLook: (l: Look) => void;
  // Interface
  hasUi: boolean;
  hud: boolean;
  onHud: (v: boolean) => void;
  /** The compact interface (under the studio's own cameras). */
  compact: boolean;
  onCompact: (v: boolean) => void;
  /** Why the game interface isn't drawn now despite its switch (null: it is). */
  hudHiddenBy: string | null;
  /** A tall or square video's framing of this segment (null in 16:9). */
  reel: Reframe | null;
  onReel: (r: Reframe) => void;
  /** The replay recorded the player's RuneLite plugin settings (ground markers, NPC and tile indicators). */
  hasPlugins: boolean;
  plugins: boolean;
  onPlugins: (v: boolean) => void;
  /** The plugins the replay had on, and those this segment hides, and its Look (the export follows them). */
  pluginsPresent: readonly PluginEntry[];
  hiddenPlugins: readonly string[];
  clientLook: LookChoice;
  onPluginChoice: (p: PluginPrefs) => void;
  mouse: boolean;
  onMouse: (v: boolean) => void;
  hasPointer: boolean;
  /** Why the mouse is hidden right now despite the switch (null: it isn't). */
  mouseHiddenBy: string | null;
  // Output and branding
  aspect: AspectId;
  onAspect: (a: AspectId) => void;
  quality: '720p' | '1080p';
  onQuality: (q: '720p' | '1080p') => void;
  outLength: number;
  titleOn: boolean;
  onTitleOn: (v: boolean) => void;
  title: string;
  onTitle: (v: string) => void;
  endOn: boolean;
  onEndOn: (v: boolean) => void;
  // Share
  replayId: number;
  share: ShareInfo | null;
  /** The voice clip selected on the timeline (null: none). */
  voice: {
    name: string;
    at: number;
    length: number;
    volume: number;
    onVolume: (v: number) => void;
    onToPlayhead: () => void;
    onRemove: () => void;
    onClose: () => void;
  } | null;
  /** The transition marker selected on the timeline (null: none). */
  transition: {
    index: number;
    kind: Transition;
    ms: number;
    onKind: (t: Transition) => void;
    onMs: (ms: number) => void;
    onClose: () => void;
  } | null;
}

const TRANSITION_HINTS: Record<Transition, string> = {
  cut: 'Straight from one clip to the next.',
  fade: 'Out to black over the end of the clip before, in over the start of this one.',
  flash: 'A burst of white across the cut.',
  crossfade: 'The clip before’s last frame dissolves into this one.',
  wipeLeft: 'A soft edge sweeps right to left, uncovering this clip.',
  wipeRight: 'A soft edge sweeps left to right, uncovering this clip.',
  slide: 'The clip before’s last frame slides away to the left.',
  zoom: 'The clip before rushes at you, blurring, as this one appears.',
};

function VoiceSection({ v }: { v: NonNullable<InspectorProps['voice']> }) {
  return (
    <Section
      title="Voice clip"
      icon="mic"
      aside={
        <button type="button" aria-label="Done with the voice clip" onClick={v.onClose} className="rounded p-1 text-text-muted hover:text-foreground">
          <Icon name="cross" size={11} />
        </button>
      }
    >
      <Row label="Name">
        <span className="truncate text-xs text-foreground/90">{v.name}</span>
      </Row>
      <Row label="Starts at">
        <span className="text-xs tabular-nums text-foreground/90">{formatClock(v.at)}</span>
        <button type="button" onClick={v.onToPlayhead} className={`${toolBtn} h-6 px-1.5`}>
          To playhead
        </button>
      </Row>
      <Row label="Length">
        <span className="text-xs tabular-nums text-foreground/90">{formatClock(v.length)}</span>
      </Row>
      <Row label="Volume" hint={`${Math.round(v.volume * 100)}%`}>
        <Slider ariaLabel="Voice clip volume" min={0} max={1.5} step={0.05} value={v.volume} onChange={v.onVolume} className="w-full" />
      </Row>
      <div className="flex items-center gap-2">
        <button type="button" onClick={v.onRemove} className={`${toolBtn} hover:border-accent-red/60 hover:text-accent-red`}>
          <Icon name="cross" size={11} />
          Remove
        </button>
        <p className="text-[11px] leading-snug text-text-dim">Drag it on the timeline; drag its ends to trim. Kept in this browser only.</p>
      </div>
    </Section>
  );
}

function TransitionSection({ t }: { t: NonNullable<InspectorProps['transition']> }) {
  return (
    <Section
      title={`Transition into clip ${t.index + 1}`}
      icon="sparkle"
      aside={
        <button type="button" aria-label="Done with the transition" onClick={t.onClose} className="rounded p-1 text-text-muted hover:text-foreground">
          <Icon name="cross" size={11} />
        </button>
      }
    >
      <div role="radiogroup" aria-label="Transition" className="grid grid-cols-2 gap-1">
        {TRANSITIONS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={t.kind === k}
            onClick={() => t.onKind(k)}
            className={`h-7 rounded border px-2 text-left text-[11px] transition-colors ${t.kind === k ? 'border-gold/60 bg-gold/15 text-gold' : 'border-card-border text-foreground/80 hover:border-gold/40 hover:text-foreground'}`}
          >
            {TRANSITION_LABELS[k]}
          </button>
        ))}
      </div>
      <Row label="Length" hint={t.kind === 'cut' ? undefined : `${(t.ms / 1000).toFixed(1)} s`}>
        <Slider ariaLabel="Transition length" min={TRANSITION_MS_MIN} max={TRANSITION_MS_MAX} step={100} value={t.ms} onChange={t.onMs} disabled={t.kind === 'cut'} className="w-full" />
      </Row>
      <p className="text-[11px] leading-snug text-text-dim">
        {TRANSITION_HINTS[t.kind]}
        {isBlend(t.kind) ? ' It plays over the start of this clip.' : ''}
      </p>
    </Section>
  );
}

function ClipSection(p: InspectorProps) {
  return (
    <Section title="Clip" icon="scissors">
      <Row label="In point">
        <button type="button" onClick={() => p.onGo(p.inMs)} className="text-xs tabular-nums hover:text-gold" title="Go to the in point">
          {formatClock(p.inMs)}
        </button>
        <button type="button" onClick={p.onSetIn} className={`${toolBtn} h-6 px-1.5`} title="Set to the playhead (I)">
          <Icon name="inPoint" size={11} />
          Set
        </button>
      </Row>
      <Row label="Out point">
        <button type="button" onClick={() => p.onGo(p.outMs)} className="text-xs tabular-nums hover:text-gold" title="Go to the out point">
          {formatClock(p.outMs)}
        </button>
        <button type="button" onClick={p.onSetOut} className={`${toolBtn} h-6 px-1.5`} title="Set to the playhead (O)">
          <Icon name="outPoint" size={11} />
          Set
        </button>
      </Row>
      <Row label="Length">
        <span className="text-xs tabular-nums text-foreground/90">{formatClock(p.outMs - p.inMs)}</span>
        {p.clipLength !== p.outMs - p.inMs && <span className="text-[11px] tabular-nums text-text-dim">plays {formatClock(p.clipLength)}</span>}
      </Row>
      <Row label="Loop the clip">
        <Switch checked={p.loop} onChange={p.onLoop} />
      </Row>
      <div className="flex gap-1.5 pt-1">
        {p.onSuggest && (
          <button type="button" onClick={p.onSuggest} className={`${toolBtn} flex-1`} title="Trims to the busiest few seconds">
            <Icon name="sparkle" size={12} />
            Find the best bit
          </button>
        )}
        <button type="button" onClick={p.onWhole} className={`${toolBtn} flex-1`} disabled={p.inMs === 0 && p.outMs === p.duration}>
          Whole replay
        </button>
      </div>
    </Section>
  );
}

function CameraSection(p: InspectorProps) {
  const choice = p.cameraChoices.find((c) => c.value === p.camera);
  return (
    <Section title="Camera" icon="camera">
      <Row label="Shot">
        <Select
          ariaLabel="Camera"
          value={p.camera}
          onChange={(v) => p.onCamera(v as SegmentCamera)}
          options={p.cameraChoices.map((c, i) => ({ value: c.value, label: `${c.label}  (${i + 1})` }))}
          className={selectSm}
        />
      </Row>
      {choice && <p className="pl-[7rem] text-[11px] leading-snug text-text-dim">{choice.hint}</p>}
      <Row label="Follows">
        {p.camera === 'game' && !(p.reel && !p.reel.fit) ? (
          <span className="text-xs text-foreground/85">{p.freeCamera ? 'Steered by you' : 'The player\'s own view'}</span>
        ) : (
          <Select ariaLabel="Who the camera follows" value={p.subject} onChange={p.onSubject} options={p.subjects.some((c) => c.value === p.subject) ? p.subjects : [...p.subjects, { value: p.subject, label: 'Someone in the replay' }]} className={selectSm} />
        )}
      </Row>
      {p.camera === 'game' && p.freeCamera && p.onOwnView && (
        <div className="flex justify-end">
          <button type="button" onClick={p.onOwnView} className={toolBtn}>
            Player&apos;s camera
          </button>
        </div>
      )}
      {p.reel && <ReelRows p={p} reel={p.reel} />}
      <p className="text-[11px] leading-snug text-text-dim">Keys 1 to 9 pick a shot, C cycles (or, while you steer, goes back to the player&apos;s camera). In the viewport: drag to turn, scroll to zoom, double-click someone to follow them.</p>
    </Section>
  );
}

/** A tall or square video: fill the frame with the scene around the character (zoom, where they sit), or fit the whole client. */
function ReelRows({ p, reel }: { p: InspectorProps; reel: Reframe }) {
  const filled = !reel.fit;
  return (
    <>
      <Row label="Framing">
        <Segmented
          label="Framing"
          value={filled ? 'fill' : 'fit'}
          onChange={(v) => p.onReel({ fit: v === 'fit' ? true : undefined })}
          options={[
            { value: 'fill', label: 'Crop', title: 'Your own camera, cropped round you and what you fight or loot' },
            { value: 'fit', label: 'Fit', title: 'The whole game window, black above and below' },
          ]}
        />
      </Row>
      {filled && p.camera === 'game' && (
        <>
          <Row label="Zoom">
            <Slider ariaLabel="Zoom" min={REEL_ZOOM_MIN} max={REEL_ZOOM_MAX} step={0.05} value={reel.zoom ?? REEL_ZOOM} onChange={(v) => p.onReel({ zoom: v })} className="w-full" />
          </Row>
          <Row label="Across">
            <Slider ariaLabel="Where you sit across the frame" min={-REEL_FOCUS_MAX} max={REEL_FOCUS_MAX} step={0.01} value={reel.focusX ?? 0} onChange={(v) => p.onReel({ focusX: v })} className="w-full" />
          </Row>
          <Row label="Down">
            <Slider ariaLabel="Where you sit down the frame" min={-REEL_FOCUS_MAX} max={REEL_FOCUS_MAX} step={0.01} value={reel.focusY ?? 0} onChange={(v) => p.onReel({ focusY: v })} className="w-full" />
          </Row>
          {(reel.zoom !== undefined || reel.focusX || reel.focusY) && (
            <div className="flex justify-end">
              <button type="button" onClick={() => p.onReel({ zoom: undefined, focusX: undefined, focusY: undefined })} className={toolBtn}>
                Centre on you
              </button>
            </div>
          )}
        </>
      )}
      {filled && <p className="text-[11px] leading-snug text-text-dim">The camera follows you gently and widens to keep who you fight in shot. The game interface is left out (pick Fit to show the whole window).</p>}
    </>
  );
}

function PresetRow({ presets, onApply, onDelete }: { presets: InspectorProps['presets']; onApply: (name: string) => void; onDelete: (name: string) => void }) {
  const [picked, setPicked] = useState(presets[0]?.name ?? '');
  const has = presets.some((x) => x.name === picked);
  const name = has ? picked : (presets[0]?.name ?? '');
  return (
    <Row label="Presets">
      <Select ariaLabel="Saved effect presets" value={name} onChange={setPicked} options={presets.map((x) => ({ value: x.name, label: `${x.name} (${EFFECT_LABELS[x.kind]})` }))} className={selectSm} />
      <button type="button" className={`${toolBtn} h-7 shrink-0`} title="Add this preset at the playhead" onClick={() => name && onApply(name)}>
        Add
      </button>
      <button type="button" className={`${toolBtn} h-7 w-7 shrink-0 px-0 hover:text-accent-red`} aria-label={`Delete the preset ${name}`} title="Delete this preset" onClick={() => name && onDelete(name)}>
        <Icon name="cross" size={11} />
      </button>
    </Row>
  );
}

function CineSection({ c }: { c: CineControls }) {
  return (
    <Section title="Cinematic camera" icon="film">
      <Row label="Fly the camera" hint={c.on ? 'Esc' : undefined}>
        <Switch checked={c.on} onChange={c.onToggle} />
      </Row>
      {c.on && <p className="text-[11px] leading-snug text-text-dim">W A S D or the arrows fly along the view, Q and E (or Space) go down and up, drag to look, the wheel sets the speed. Hold Shift to go faster, Alt for fine moves. The studio’s shortcuts wait until you stop.</p>}

      <div className="space-y-2 rounded border border-card-border bg-white/[0.015] p-2">
        <Row label="Record at">
          <Segmented
            label="Replay speed while recording"
            value={c.rate}
            onChange={c.onRate}
            options={[
              { value: '0.25', label: '0.25x', title: 'A quarter speed: the most time to steer' },
              { value: '0.5', label: '0.5x', title: 'Half speed' },
              { value: '1', label: '1x', title: 'Full speed' },
            ]}
          />
        </Row>
        <Row label="Record over">
          <Segmented
            label="What a recording replaces"
            value={c.range}
            onChange={c.onRange}
            options={[
              { value: 'clip', label: 'Whole clip', title: 'From the start of the clip' },
              { value: 'here', label: 'From here', title: 'From the playhead until you stop: the path before and after stays' },
            ]}
          />
        </Row>
        <button type="button" onClick={c.onRecord} className={`${toolBtn} w-full ${c.recording ? 'border-accent-red/70 text-accent-red' : ''}`} data-testid="record-path" title="Plays the clip slowed down and records the camera you fly">
          <Icon name={c.recording ? 'stop' : 'record'} size={11} className={c.recording ? '' : 'text-accent-red'} />
          {c.recording ? 'Stop recording (Esc)' : 'Record camera path'}
        </button>
        <p className="text-[11px] leading-snug text-text-dim">Slow and careful while you record turns into a smooth move at full speed.</p>
      </div>

      <div className="flex gap-1.5">
        <button type="button" onClick={c.onAddKey} disabled={c.recording} className={`${toolBtn} flex-1`} data-testid="add-camera-key" title="A keyframe at the playhead where the camera is now (Enter while flying)">
          <Icon name="plus" size={11} />
          Add keyframe here
        </button>
      </div>

      {c.keys > 0 && (
        <>
          <Row label="Camera path">
            <span className="text-xs tabular-nums text-foreground/85">
              {c.keys} {c.keys === 1 ? 'key' : 'keys'}
            </span>
            {!c.usingPath && (
              <button type="button" className={`${toolBtn} h-6 px-1.5`} onClick={c.onUsePath}>
                Use it
              </button>
            )}
          </Row>
          <Row label="Smoothing" hint={`${Math.round(c.smoothing * 100)}%`}>
            <Slider ariaLabel="Path smoothing" min={0} max={1} step={0.05} value={c.smoothing} onChange={c.onSmoothing} className="w-full" />
          </Row>
          <Row label="Ease in and out">
            <Switch checked={c.style.ease} onChange={(v) => c.onStyle({ ease: v })} />
          </Row>
          <Row label="Even speed">
            <Switch checked={c.style.even} onChange={(v) => c.onStyle({ even: v })} />
          </Row>
          <Row label={`Keep ${c.subjectLabel === 'You' ? 'you' : c.subjectLabel} centred`}>
            <Switch checked={c.style.lookAt} onChange={(v) => c.onStyle({ lookAt: v })} />
          </Row>
          <div className="flex gap-1.5">
            <button type="button" className={`${toolBtn} flex-1`} disabled={c.selectedKey == null} onClick={c.onDeleteKey} title="Delete the key selected on the Camera lane (Delete)">
              Delete key
            </button>
            <button type="button" className={`${toolBtn} flex-1 hover:border-accent-red/60 hover:text-accent-red`} onClick={c.onClearPath}>
              Clear path
            </button>
          </div>
          <p className="text-[11px] leading-snug text-text-dim">Keys sit on the Camera lane: click one to go to it, drag it to retime it. The camera glides through them on a smooth curve, here and in the video.</p>
        </>
      )}
      {!c.keys && (
        <Row label="Smoothing" hint={`${Math.round(c.smoothing * 100)}%`}>
          <Slider ariaLabel="Camera smoothing" min={0} max={1} step={0.05} value={c.smoothing} onChange={c.onSmoothing} className="w-full" />
        </Row>
      )}
    </Section>
  );
}

function EffectsSection(p: InspectorProps) {
  const sel = p.effects.find((e) => e.id === p.selectedFx) ?? null;
  return (
    <Section title="Effects" icon="sparkle" aside={p.effects.length ? <span className="text-[11px] tabular-nums text-text-dim">{p.effects.length}</span> : null}>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label="Add an effect at the playhead">
        {/* Bars only show on wide videos (studio/draw2d letterboxBar). */}
        {ADD_ORDER.filter((k) => !(k === 'bars' && p.reel)).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => p.onAddFx(k)}
            title={`${EFFECT_LABELS[k]}: ${EFFECT_HINTS[k].toLowerCase()}. Added at the playhead.`}
            data-testid={`add-${k}`}
            className="flex h-12 flex-col items-center justify-center gap-1 rounded border border-card-border bg-white/[0.02] text-[10px] leading-none text-text-muted transition-colors hover:border-gold/50 hover:text-foreground"
          >
            <Icon name={EFFECT_ICONS[k]} size={14} className="text-gold/90" />
            <span className="max-w-full truncate px-0.5">{EFFECT_SHORT[k]}</span>
          </button>
        ))}
      </div>
      {p.presets.length > 0 && <PresetRow presets={p.presets} onApply={p.onApplyPreset} onDelete={p.onDeletePreset} />}
      {p.effects.length > 0 && (
        <ul className="divide-y divide-card-border overflow-hidden rounded border border-card-border">
          {p.effects.map((e) => {
            const s = effectSpan(e);
            const on = e.id === p.selectedFx;
            return (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => {
                    p.onSelectFx(on ? null : e.id);
                    p.onGo(s.from);
                  }}
                  className={`flex h-7 w-full items-center gap-2 px-2 text-left text-[11px] ${on ? 'bg-gold/10 text-gold' : 'text-foreground/85 hover:bg-white/[0.03]'}`}
                >
                  <Icon name={EFFECT_ICONS[e.kind]} size={12} />
                  <span className="min-w-0 flex-1 truncate">{e.kind === 'caption' ? `“${e.text}”` : EFFECT_LABELS[e.kind]}</span>
                  <span className="tabular-nums text-text-dim">{e.kind === 'freeze' ? formatClock(e.at) : `${formatClock(s.from)} to ${formatClock(s.to)}`}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {sel && <EffectEditor key={sel.id} fx={sel} onChange={p.onChangeFx} onRemove={p.onRemoveFx} playhead={p.playhead} onCentreOnYou={p.onCentreOnYou} aspect={p.aspect} onSavePreset={p.onSavePreset} />}
      {!p.effects.length && <p className="text-[11px] leading-snug text-text-dim">Effects play in the viewport as you place them and go into the video as you see them. Drag a selected effect’s ends on the timeline.</p>}
    </Section>
  );
}

function LookSection(p: InspectorProps) {
  const { look } = p;
  return (
    <Section title="Look" icon="palette">
      <Row label="Grade">
        <Select ariaLabel="Colour grade" value={look.grade} onChange={(v) => p.onLook({ ...look, grade: v as GradeId })} options={GRADES.map((g) => ({ value: g, label: GRADE_PRESETS[g].label }))} className={selectSm} />
      </Row>
      <Row label="Letterbox">
        {p.reel ? (
          <span className="text-[11px] text-text-dim">{look.letterbox ? 'Off in tall and square videos' : 'Only for wide videos'}</span>
        ) : (
          <Select
            ariaLabel="Letterbox"
            value={String(look.letterbox)}
            onChange={(v) => p.onLook({ ...look, letterbox: Number(v) as Letterbox })}
            options={LETTERBOXES.map((l) => ({ value: String(l), label: LETTERBOX_LABELS[String(l)] }))}
            className={selectSm}
          />
        )}
      </Row>
      <Row label="Vignette">
        <Switch checked={look.vignette} onChange={(v) => p.onLook({ ...look, vignette: v })} />
      </Row>
    </Section>
  );
}

function InterfaceSection(p: InspectorProps) {
  return (
    <Section title="Interface" icon="hud">
      <Row label="Game interface">{!p.hasUi ? <span className="text-[11px] text-text-dim">Not recorded</span> : p.hudHiddenBy ? <span className="text-[11px] text-text-dim">{p.hudHiddenBy}</span> : <Switch checked={p.hud} onChange={p.onHud} />}</Row>
      {p.hasUi && p.hudHiddenBy && (
        <Row label="Compact interface">
          <Switch checked={p.compact} onChange={p.onCompact} />
        </Row>
      )}
      <Row label="Plugins and look">
        <PluginsMenu label="Choose" present={p.hasPlugins ? p.pluginsPresent : []} value={{ on: p.plugins, hidden: [...p.hiddenPlugins], look: p.clientLook }} onChange={p.onPluginChoice} />
      </Row>
      <Row label="Mouse and clicks">{p.hasPointer ? <Switch checked={p.mouse} onChange={p.onMouse} /> : <span className="text-[11px] text-text-dim">Not recorded</span>}</Row>
      {p.hasPointer && p.mouse && p.mouseHiddenBy && <p className="text-[11px] leading-snug text-text-dim">{p.mouseHiddenBy}</p>}
    </Section>
  );
}

function OutputSection(p: InspectorProps) {
  return (
    <Section title="Output" icon="film">
      <Row label="Shape">
        <Segmented label="Shape" value={p.aspect} onChange={p.onAspect} options={ASPECT_IDS.map((a) => ({ value: a, label: ASPECT_SHORT[a], title: ASPECT_NAMES[a] }))} />
      </Row>
      <Row label="Quality">
        <Segmented label="Quality" value={p.quality} onChange={p.onQuality} options={(['720p', '1080p'] as const).map((q) => ({ value: q, label: q }))} />
      </Row>
      <Row label="Video length">
        <span className="text-xs tabular-nums text-foreground/90">{formatClock(p.outLength)}</span>
      </Row>
    </Section>
  );
}

function BrandingSection(p: InspectorProps) {
  return (
    <Section title="Branding" icon="stack">
      <Row label="Title card">
        <Switch checked={p.titleOn} onChange={p.onTitleOn} />
      </Row>
      {p.titleOn && (
        <Row label="Title">
          <Input aria-label="Title card words" placeholder="Words for the opening card" value={p.title} maxLength={60} onChange={(e) => p.onTitle(e.target.value)} className="h-7 px-2 py-0 text-xs" />
        </Row>
      )}
      <Row label="End card">
        <Switch checked={p.endOn} onChange={p.onEndOn} />
      </Row>
      <p className="text-[11px] leading-snug text-text-dim">A sequence gets one title card at its start and one end card after its last clip.</p>
    </Section>
  );
}

/** The right panel: the settings for the current mode, in collapsible sections of label and control rows. */
export default function Inspector(p: InspectorProps) {
  const heading = p.mode === 'edit' ? 'Inspector' : p.mode === 'camera' ? 'Camera' : 'Export';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={heading} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {p.ready && p.voice && <VoiceSection v={p.voice} />}
        {p.ready && p.transition && <TransitionSection t={p.transition} />}
        {!p.ready ? (
          <p className="p-3 text-xs text-text-muted">The settings open once the replay has loaded.</p>
        ) : p.mode === 'edit' ? (
          <>
            <ClipSection {...p} />
            <EffectsSection {...p} />
            <LookSection {...p} />
            <InterfaceSection {...p} />
          </>
        ) : p.mode === 'camera' ? (
          <>
            <CameraSection {...p} />
            {p.cine && <CineSection c={p.cine} />}
            <InterfaceSection {...p} />
          </>
        ) : (
          <>
            <OutputSection {...p} />
            <BrandingSection {...p} />
            <Section title="Share" icon="share">
              <SharePanel replayId={p.replayId} info={p.share} playhead={p.playhead} />
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
