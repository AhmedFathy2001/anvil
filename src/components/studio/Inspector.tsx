'use client';

import Input from '@/components/Input';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { EFFECT_LABELS, effectSpan, GRADE_PRESETS, GRADES, LETTERBOX_LABELS, LETTERBOXES, type Effect, type EffectKind, type GradeId, type Letterbox, type Look } from '@/lib/studio/effects';
import { ASPECT_IDS, type AspectId, type SegmentCamera } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import EffectEditor, { EFFECT_HINTS, EFFECT_ICONS } from './EffectEditor';
import { Icon } from './icons';
import { ASPECT_NAMES, SharePanel, type CameraChoice, type ShareInfo } from './panels';
import type { Mode } from './TopBar';
import { PanelHeader, Row, Section, Segmented, selectSm, toolBtn } from './ui';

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
  // Effects
  effects: Effect[];
  selectedFx: string | null;
  onSelectFx: (id: string | null) => void;
  onAddFx: (k: EffectKind) => void;
  onChangeFx: (e: Effect) => void;
  onRemoveFx: (id: string) => void;
  playhead: () => number;
  onCentreOnYou: (() => { x: number; y: number } | null) | null;
  // Look
  look: Look;
  onLook: (l: Look) => void;
  // Interface
  hasUi: boolean;
  hud: boolean;
  onHud: (v: boolean) => void;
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
        <span className="text-xs text-foreground/85">{p.camera === 'game' ? (p.freeCamera ? 'Steered by you' : 'Your own view') : 'You'}</span>
      </Row>
      {p.camera === 'game' && p.freeCamera && p.onOwnView && (
        <div className="flex justify-end">
          <button type="button" onClick={p.onOwnView} className={toolBtn}>
            Back to your own view
          </button>
        </div>
      )}
      <p className="text-[11px] leading-snug text-text-dim">Keys 1 to 6 pick a shot, C cycles. In the viewport: drag to turn, scroll to zoom, double-click someone to follow them.</p>
    </Section>
  );
}

function EffectsSection(p: InspectorProps) {
  const sel = p.effects.find((e) => e.id === p.selectedFx) ?? null;
  return (
    <Section title="Effects" icon="sparkle" aside={p.effects.length ? <span className="text-[11px] tabular-nums text-text-dim">{p.effects.length}</span> : null}>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label="Add an effect at the playhead">
        {(['slow', 'freeze', 'zoom', 'caption'] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => p.onAddFx(k)}
            title={`${EFFECT_HINTS[k]}, added at the playhead`}
            data-testid={`add-${k}`}
            className="flex flex-col items-center gap-1 rounded border border-card-border py-1.5 text-[10px] text-text-muted transition-colors hover:border-gold/50 hover:text-foreground"
          >
            <Icon name={EFFECT_ICONS[k]} size={14} className="text-gold/90" />
            {EFFECT_LABELS[k]}
          </button>
        ))}
      </div>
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
      {sel && <EffectEditor fx={sel} onChange={p.onChangeFx} onRemove={p.onRemoveFx} playhead={p.playhead} onCentreOnYou={p.onCentreOnYou} aspect={p.aspect} />}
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
        <Select
          ariaLabel="Letterbox"
          value={String(look.letterbox)}
          onChange={(v) => p.onLook({ ...look, letterbox: Number(v) as Letterbox })}
          options={LETTERBOXES.map((l) => ({ value: String(l), label: LETTERBOX_LABELS[String(l)] }))}
          className={selectSm}
        />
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
      <Row label="Game interface">{p.hasUi ? <Switch checked={p.hud} onChange={p.onHud} /> : <span className="text-[11px] text-text-dim">Not recorded</span>}</Row>
      <Row label="Mouse and clicks">{p.hasPointer ? <Switch checked={p.mouse} onChange={p.onMouse} /> : <span className="text-[11px] text-text-dim">Not recorded</span>}</Row>
      {p.hasPointer && p.mouse && p.mouseHiddenBy && <p className="text-[11px] leading-snug text-text-dim">Hidden now: {p.mouseHiddenBy}. They only line up with your own view.</p>}
    </Section>
  );
}

function OutputSection(p: InspectorProps) {
  return (
    <Section title="Output" icon="film">
      <Row label="Shape">
        <Segmented label="Shape" value={p.aspect} onChange={p.onAspect} options={ASPECT_IDS.map((a) => ({ value: a, label: a, title: ASPECT_NAMES[a] }))} />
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
