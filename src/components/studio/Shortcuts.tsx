'use client';

import { Icon } from './icons';

const SHORTCUTS: [string, string][] = [
  ['Space or K', 'Play or pause'],
  ['← →', 'One tick back or on (shift: a second)'],
  ['[ ]', 'Previous or next moment'],
  ['I  O', 'Set the clip’s start or end at the playhead'],
  ['Home  End', 'Go to the clip’s start or end'],
  ['L', 'Loop the clip'],
  ['1 to 9', 'Pick a camera (the last: your recorded camera path)'],
  ['W A S D  Q E', 'Fly the cinematic camera (when it is on: arrows move too, Space goes up, drag to look, wheel sets the speed, Shift faster, Alt slower; the other keys wait until you stop)'],
  ['Enter', 'While flying: a camera keyframe at the playhead'],
  ['Esc', 'While flying: stop recording, or stop flying'],
  ['C', "Next camera (back to the player's camera while you steer it)"],
  ['- =', 'Slower or faster'],
  ['H', 'Game interface on or off'],
  ['M', 'Mouse and clicks on or off'],
  ['Delete', 'Remove the selected effect, voice clip or camera key'],
  ['Right-click', 'Options for a clip, transition, effect, voice clip or replay'],
  ['Ctrl Z', 'Undo (shift: redo)'],
  ['F', 'Fullscreen'],
  ['?', 'This list'],
];

export default function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-md border border-card-border bg-card-bg p-4 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">Keyboard</h2>
          <button type="button" aria-label="Close" className="ml-auto text-text-muted hover:text-foreground" onClick={onClose}>
            <Icon name="cross" size={14} />
          </button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt>
                <kbd className="rounded border border-card-border bg-black/30 px-1.5 py-0.5 font-mono text-[11px] text-gold">{k}</kbd>
              </dt>
              <dd className="text-foreground/85">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[11px] text-text-muted">In the viewport: drag to turn, scroll to zoom, right-drag to pan, double-click someone to follow them.</p>
      </div>
    </div>
  );
}
