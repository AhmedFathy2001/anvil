'use client';

import { useEffect, useRef, useState } from 'react';

import Switch from '@/components/Switch';
import type { PluginEntry } from '@/lib/replay3d/overlays/catalog';
import { toggleHidden, type LookChoice, type PluginPrefs } from '@/lib/replay3d/pluginPrefs';

/**
 * "Plugins": every plugin overlay at once, then one switch per plugin the recording had on (RuneLite's
 * own, then the Plugin Hub's), and the Look. Only hides: a plugin the player's client had off is never
 * listed or drawn.
 */
export default function PluginsMenu({ present, value, onChange, label = 'Plugins' }: { present: readonly PluginEntry[]; value: PluginPrefs; onChange: (next: PluginPrefs) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const hidden = new Set(value.hidden);
  const shown = present.filter((p) => !hidden.has(p.id)).length;
  const core = present.filter((p) => p.kind === 'core');
  const hub = present.filter((p) => p.kind === 'hub');
  const list = (title: string, items: readonly PluginEntry[]) =>
    items.length > 0 && (
      <div className="mt-3">
        <p className="mb-1 text-[11px] uppercase tracking-wide text-white/40">{title}</p>
        <ul className="space-y-1">
          {items.map((p) => (
            <li key={p.id}>
              <Switch checked={!hidden.has(p.id)} disabled={!value.on} onChange={(on) => onChange(toggleHidden(value, p.id, on))}>
                {p.label}
              </Switch>
            </li>
          ))}
        </ul>
      </div>
    );
  const look = (l: LookChoice, text: string) => (
    <button
      type="button"
      aria-pressed={value.look === l}
      onClick={() => onChange({ ...value, look: l })}
      className={`px-2 py-1 ${value.look === l ? 'bg-gold/20 text-gold' : 'text-white/60 hover:text-white'}`}
    >
      {text}
    </button>
  );
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className={`rounded-md border px-3 py-1 text-sm ${open ? 'border-gold text-gold' : 'border-card-border hover:border-gold'}`}
      >
        {label}
        {present.length > 0 && <span className="ml-1.5 text-xs text-white/50">{value.on ? `${shown}/${present.length}` : 'off'}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Plugins and look" className="absolute bottom-full left-0 z-30 mb-2 max-h-[70vh] w-72 overflow-y-auto rounded-lg border border-card-border bg-card-bg p-3 shadow-lg">
          {present.length > 0 ? (
            <>
              <Switch checked={value.on} onChange={(on) => onChange({ ...value, on })}>
                <span className="text-sm text-white">Plugin overlays</span>
              </Switch>
              {list('RuneLite', core)}
              {list('Plugin Hub', hub)}
              <p className="mt-3 text-[11px] text-white/40">Only plugins the player had on are listed. Hiding one changes your view only.</p>
            </>
          ) : (
            <p className="text-xs text-white/50">This recording has no plugin overlays.</p>
          )}
          <div className="mt-3 border-t border-card-border pt-3">
            <p className="mb-1 text-[11px] uppercase tracking-wide text-white/40">Look</p>
            <div className="flex overflow-hidden rounded-md border border-card-border text-xs">
              {look('recorded', 'As recorded')}
              {look('standard', 'Standard')}
            </div>
            <p className="mt-2 text-[11px] text-white/40">
              As recorded uses the player&apos;s draw distance, fog, brightness, anti-aliasing and interface scaling. 117 HD&apos;s lighting and resource packs are not redrawn.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
