'use client';

import { useSyncExternalStore } from 'react';

import { DEFAULT_PICTURE, parsePicture, PICTURE_KEY, type PictureSettings } from '@/lib/spectate/pictureRules';

// The viewer's picture settings (lib/spectate/pictureRules), kept in this browser only: never sent
// anywhere, so the player and every other viewer never see what one viewer picked.

const listeners = new Set<() => void>();
let current: PictureSettings | null = null;

function read(): PictureSettings {
  if (current) return current;
  try {
    current = parsePicture(localStorage.getItem(PICTURE_KEY));
  } catch {
    current = DEFAULT_PICTURE;
  }
  return current;
}

export function getPicture(): PictureSettings {
  return typeof window === 'undefined' ? DEFAULT_PICTURE : read();
}

export function setPicture(patch: Partial<PictureSettings>): void {
  current = parsePicture({ ...read(), ...patch });
  try {
    localStorage.setItem(PICTURE_KEY, JSON.stringify(current));
  } catch {
    // Private mode or full: kept for this page only.
  }
  for (const l of listeners) l();
}

export function resetPicture(): void {
  current = DEFAULT_PICTURE;
  try {
    localStorage.removeItem(PICTURE_KEY);
  } catch {
    // Nothing kept.
  }
  for (const l of listeners) l();
}

function subscribe(on: () => void): () => void {
  listeners.add(on);
  const storage = (e: StorageEvent) => {
    if (e.key !== PICTURE_KEY) return;
    current = null;
    on();
  };
  window.addEventListener('storage', storage);
  return () => {
    listeners.delete(on);
    window.removeEventListener('storage', storage);
  };
}

const server = () => DEFAULT_PICTURE;

/** The settings, kept in step across this tab's players and other tabs. */
export function usePictureSettings(): PictureSettings {
  return useSyncExternalStore(subscribe, getPicture, server);
}
