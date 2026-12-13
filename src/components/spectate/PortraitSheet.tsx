'use client';
/* eslint-disable @next/next/no-img-element -- item sprites from our own asset path, drawn pixel-crisp */

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

import { itemIconUrl } from '@/lib/tileIcons';
import { portraitOrbs, stackLabel, wornItems, type PortraitHud } from '@/lib/spectate/portraitRules';

import { useItemNames } from './usePortraitHud';

type SheetTab = 'inv' | 'gear' | 'stats';
const TABS: { id: SheetTab; label: string }[] = [
  { id: 'inv', label: 'Inventory' },
  { id: 'gear', label: 'Gear' },
  { id: 'stats', label: 'Skills and stats' },
];

/** How far (px) a drag on the handle or the grabber must go to open or close the sheet. */
const SWIPE_PX = 28;

function useSwipe(dir: 'up' | 'down', act: () => void) {
  const start = useRef<number | null>(null);
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      start.current = e.clientY;
    },
    onPointerUp: (e: ReactPointerEvent) => {
      const s = start.current;
      start.current = null;
      if (s == null) return;
      const dy = e.clientY - s;
      if ((dir === 'up' && dy < -SWIPE_PX) || (dir === 'down' && dy > SWIPE_PX)) act();
    },
  };
}

/**
 * The portrait phone's inventory, gear and stats (canvas C5c): a handle under the game (a real button:
 * tap it, or swipe it up) opens a sheet over the lower page. The sheet is a dialog: focus goes into it,
 * Tab stays inside, Escape or the grabber closes it, and focus comes back to the handle. What it shows
 * is the tape at the tick on screen (usePortraitHud), so it is never ahead of the picture.
 */
export default function PortraitSheet({ hud, stats }: { hud: PortraitHud | null; stats?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SheetTab>('inv');
  const handle = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => handle.current?.focus());
  };
  const swipeOpen = useSwipe('up', () => setOpen(true));
  const swipeClose = useSwipe('down', close);
  useEffect(() => {
    if (open) dialog.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [open]);
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !dialog.current) return;
    const f = [...dialog.current.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute('disabled'));
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const tabKeys = (e: ReactKeyboardEvent, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    setTab(n.id);
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(`#${CSS.escape(`${id}-tab-${n.id}`)}`)?.focus());
  };

  return (
    <>
      <button
        ref={handle}
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-controls={`${id}-sheet`}
        aria-haspopup="dialog"
        className="flex h-[52px] w-full shrink-0 touch-none flex-col items-center justify-center gap-1 border-t border-card-border bg-card-bg"
        data-testid="portrait-sheet-handle"
        {...swipeOpen}
      >
        <span aria-hidden className="h-1 w-10 rounded-full bg-foreground/35" />
        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-foreground">
          <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 7h12l-1 13H7zM9 7V5a3 3 0 0 1 6 0v2" />
          </svg>
          Inventory, gear, stats
        </span>
      </button>
      {open && (
        <div className="fixed inset-0 z-[60]" data-testid="portrait-sheet">
          <div aria-hidden className="absolute inset-0 bg-black/35" onClick={close} />
          <div
            ref={dialog}
            id={`${id}-sheet`}
            role="dialog"
            aria-modal="true"
            aria-label="Inventory, gear and stats"
            onKeyDown={onKey}
            className="absolute inset-x-0 bottom-0 flex max-h-[78vh] min-h-[50vh] flex-col rounded-t-[18px] border-t border-card-border bg-card-bg shadow-[0_-20px_40px_rgba(0,0,0,.5)]"
          >
            <button type="button" onClick={close} aria-label="Close" className="flex h-8 shrink-0 touch-none items-center justify-center" {...swipeClose}>
              <span aria-hidden className="h-1 w-10 rounded-full bg-foreground/35" />
            </button>
            <div role="tablist" aria-label="Show" className="flex shrink-0 gap-1.5 px-3.5 pb-2.5">
              {TABS.map((t, i) => (
                <button
                  key={t.id}
                  id={`${id}-tab-${t.id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  aria-controls={`${id}-panel`}
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(e) => tabKeys(e, i)}
                  className={`h-10 flex-1 rounded-lg border text-[13px] font-semibold ${tab === t.id ? 'border-gold bg-gold/12 text-gold' : 'border-card-border text-foreground'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-4">
              {tab === 'inv' ? <Inventory hud={hud} /> : tab === 'gear' ? <Gear hud={hud} /> : <Stats hud={hud} extra={stats} />}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function ItemImg({ id, size = 30 }: { id: number; size?: number }) {
  return <img src={itemIconUrl(id)} alt="" width={size} height={size} className="object-contain [image-rendering:pixelated]" style={{ width: size, height: size }} />;
}

function Inventory({ hud }: { hud: PortraitHud | null }) {
  const names = useItemNames(hud?.inv.map((i) => i.id) ?? []);
  if (!hud) return <Empty>The pack shows once the game is in.</Empty>;
  const filled = hud.inv.filter((i) => i.id >= 0).length;
  return (
    <>
      <ul className="grid grid-cols-4 gap-1.5" aria-label={`Inventory, ${filled} of 28 slots filled`}>
        {hud.inv.map((it, i) => {
          const st = stackLabel(it.qty);
          const name = it.id >= 0 ? (names.get(it.id) ?? 'Item') : null;
          return (
            <li key={i} className="relative flex h-11 items-center justify-center rounded-md bg-tile-bg" aria-label={name ? `${name}${it.qty > 1 ? `, ${it.qty}` : ''}` : 'Empty slot'} title={name ?? undefined}>
              {it.id >= 0 && <ItemImg id={it.id} />}
              {st && (
                <span aria-hidden className="absolute left-1 top-0.5 font-mono text-[10px] leading-none [text-shadow:1px_1px_0_#000]" style={{ color: st.color }}>
                  {st.text}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2.5 text-xs text-text-muted">{filled} of 28 slots filled, as the game showed them a moment ago.</p>
    </>
  );
}

function Gear({ hud }: { hud: PortraitHud | null }) {
  const worn = hud ? wornItems(hud.eq) : [];
  const names = useItemNames(worn.map((w) => w.item.id));
  if (!hud) return <Empty>Their gear shows once the game is in.</Empty>;
  if (!worn.length) return <Empty>Nothing worn right now.</Empty>;
  return (
    <ul className="flex flex-col gap-1.5">
      {worn.map((w) => (
        <li key={w.slot} className="flex items-center gap-2.5 rounded-lg bg-tile-bg px-2.5 py-1.5">
          <ItemImg id={w.item.id} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold">{names.get(w.item.id) ?? 'Item'}</span>
            <span className="block text-[11.5px] text-text-muted">{w.label}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Stats({ hud, extra }: { hud: PortraitHud | null; extra?: ReactNode }) {
  const orbs = portraitOrbs(hud?.orbs ?? null);
  return (
    <div className="flex flex-col gap-3">
      {orbs.length > 0 && (
        <dl className="grid grid-cols-2 gap-1.5">
          {orbs.map((o) => (
            <div key={o.id} className="rounded-lg bg-tile-bg px-2.5 py-1.5">
              <dt className="text-[11px] uppercase tracking-[0.08em] text-text-muted">{o.label}</dt>
              <dd className="text-[15px] font-semibold tabular-nums">{o.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {extra}
      {!orbs.length && !extra && <Empty>Stats show once the game is in.</Empty>}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-text-muted">{children}</p>;
}
