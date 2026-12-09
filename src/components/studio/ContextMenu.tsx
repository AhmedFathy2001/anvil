'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { Icon } from './icons';

export type MenuItem =
  | { label: string; onSelect: () => void; disabled?: boolean; checked?: boolean; hint?: string; danger?: boolean }
  | { heading: string }
  | 'separator';

export interface MenuState {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
}

const isAction = (m: MenuItem): m is Extract<MenuItem, { onSelect: () => void }> => typeof m === 'object' && 'onSelect' in m;

/**
 * The studio's right-click menu: one at a time, opened at the pointer (or under a focused element
 * from the keyboard), kept inside the window. Arrow keys, Home and End move, Enter or Space picks,
 * Escape, Tab, a click elsewhere, scrolling or resizing closes it. Focus goes back where it was.
 */
export default function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const actions = menu.items.map((m, i) => (isAction(m) && !m.disabled ? i : -1)).filter((i) => i >= 0);
  const [focus, setFocus] = useState(actions[0] ?? -1);
  const opener = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 6;
    setPos({
      left: Math.max(pad, Math.min(menu.x, window.innerWidth - r.width - pad)),
      top: Math.max(pad, menu.y + r.height > window.innerHeight - pad ? menu.y - r.height : menu.y),
    });
  }, [menu.x, menu.y, menu.items.length]);

  useEffect(() => {
    opener.current = document.activeElement;
    return () => {
      const o = opener.current as HTMLElement | null;
      if (o && document.contains(o)) o.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    box.current?.querySelector<HTMLElement>(`[data-i="${focus}"]`)?.focus({ preventScroll: true });
  }, [focus]);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const close = () => onClose();
    // Escape closes it even when focus has wandered out of it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', esc, true);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', close);
    };
  }, [onClose]);

  const move = (dir: 1 | -1) => {
    if (!actions.length) return;
    const at = actions.indexOf(focus);
    setFocus(actions[(at + dir + actions.length) % actions.length]);
  };

  const pick = (m: MenuItem) => {
    if (!isAction(m) || m.disabled) return;
    onClose();
    m.onSelect();
  };

  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={menu.label}
      data-studio-menu
      className="fixed z-[70] min-w-44 max-w-64 rounded-md border border-card-border bg-card-bg p-1 text-xs shadow-2xl shadow-black/60"
      style={pos}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'ArrowDown') move(1);
        else if (e.key === 'ArrowUp') move(-1);
        else if (e.key === 'Home') setFocus(actions[0] ?? -1);
        else if (e.key === 'End') setFocus(actions[actions.length - 1] ?? -1);
        else if (e.key === 'Escape' || e.key === 'Tab') onClose();
        else if (e.key === 'Enter' || e.key === ' ') {
          const m = menu.items[focus];
          if (m) pick(m);
        } else return;
        e.preventDefault();
      }}
    >
      {menu.items.map((m, i): ReactNode => {
        if (m === 'separator') return <div key={i} role="separator" className="my-1 h-px bg-card-border" />;
        if ('heading' in m)
          return (
            <div key={i} className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-text-dim">
              {m.heading}
            </div>
          );
        return (
          <button
            key={i}
            type="button"
            data-i={i}
            role={m.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={m.checked === undefined ? undefined : m.checked}
            aria-disabled={m.disabled || undefined}
            tabIndex={i === focus ? 0 : -1}
            onClick={() => pick(m)}
            onPointerEnter={() => !m.disabled && setFocus(i)}
            className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left outline-none ${
              m.disabled ? 'cursor-default text-text-dim' : m.danger ? 'text-foreground/85 focus:bg-accent-red/15 focus:text-accent-red' : m.checked ? 'text-gold focus:bg-white/[0.06]' : 'text-foreground/85 focus:bg-white/[0.06] focus:text-foreground'
            }`}
          >
            <span className="w-3 shrink-0">{m.checked && <Icon name="check" size={11} />}</span>
            <span className="min-w-0 flex-1 truncate">{m.label}</span>
            {m.hint && <span className="shrink-0 text-[10px] tabular-nums text-text-dim">{m.hint}</span>}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

/** Where to open a menu for a mouse right-click or the keyboard's menu key / Shift F10. */
export function menuPoint(e: { clientX: number; clientY: number; currentTarget: EventTarget }): { x: number; y: number } {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.left + 8, y: r.bottom };
}
