'use client';

import { createContext, useContext, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * A place in the app rail that a page can fill with its own section.
 *
 * The rail is drawn once, by the root layout, and an event's pages are decided three layouts further
 * down. Rather than a second sidebar beside the first (which is what the admin area had: the clan's
 * menu, then an event's own menu replacing it), the event layout hands its section to the rail
 * through this slot, and it shows there, in the one menu, under the clan's pages. On a phone that is
 * the same drawer, so there is one menu button, not two.
 */
const Ctx = createContext<{ el: HTMLElement | null; setEl: (el: HTMLElement | null) => void }>({
  el: null,
  setEl: () => {},
});

export function RailSlotProvider({ children }: { children: React.ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  return <Ctx.Provider value={{ el, setEl }}>{children}</Ctx.Provider>;
}

/** The rail's own end: a ref callback for the element the sections render into. */
export function useRailSlotTarget(): (el: HTMLElement | null) => void {
  return useContext(Ctx).setEl;
}

/** Renders its children into the rail. Nothing until the rail has mounted. */
export function RailSection({ children }: { children: React.ReactNode }) {
  const { el } = useContext(Ctx);
  return el ? createPortal(children, el) : null;
}
