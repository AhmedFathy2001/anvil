/** The studio's glyphs: one 24-unit grid, filled shapes, drawn for this page. */
const PATHS = {
  play: 'M7 4.5v15l12.5-7.5z',
  pause: 'M6 4.5h4v15H6zM14 4.5h4v15h-4z',
  stepBack: 'M6 5h2v14H6zM19 5v14L9.5 12z',
  stepFwd: 'M16 5h2v14h-2zM5 5v14l9.5-7z',
  prevEvent: 'M5 5h2v14H5zM13 12l7-6v12zM8 12l5-4.3v8.6z',
  nextEvent: 'M17 5h2v14h-2zM11 12 4 6v12zM16 12l-5-4.3v8.6z',
  fullscreen: 'M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z',
  exitFullscreen: 'M8 4h2v6H4V8h4zM14 4h2v4h4v2h-6zM4 14h6v6H8v-4H4zM14 14h6v2h-4v4h-2z',
  loop: 'M7 7h10l-2-2 1.4-1.4L21 8l-4.6 4.4L15 11l2-2H7a3 3 0 0 0-3 3H2a5 5 0 0 1 5-5zm10 10H7l2 2-1.4 1.4L3 16l4.6-4.4L9 13l-2 2h10a3 3 0 0 0 3-3h2a5 5 0 0 1-5 5z',
  hud: 'M3 5h18v14H3zm2 2v10h10V7zm12 0v10h2V7z',
  camera: 'M4 7h3l2-2h6l2 2h3v12H4zm8 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  scissors: 'M9.6 7.4A3 3 0 1 0 8 9.9l2.4 2.1L8 14.1a3 3 0 1 0 1.6 2.5l2.4-2.3 6.6 6 1.4-1.4L9.6 7.4zM6 8a1.2 1.2 0 1 1 0-2.4A1.2 1.2 0 0 1 6 8zm0 10.4A1.2 1.2 0 1 1 6 16a1.2 1.2 0 0 1 0 2.4zM20 3.7 13.4 9.6l1.5 1.4L21.4 5z',
  sparkle: 'M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z',
  palette: 'M12 3a9 9 0 0 0 0 18c1.1 0 1.6-.7 1.6-1.5 0-.9-.7-1.2-.7-2 0-.9.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4c0-5-4-9-9-9zM7 13a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm4 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
  stack: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5-2.2-1.1L12 14.8 4.2 10.9zm0 5 10 5 10-5-2.2-1.1L12 19.8l-7.8-3.9z',
  share: 'M18 16a3 3 0 0 0-2.4 1.2l-6.7-3.4a3 3 0 0 0 0-1.6l6.7-3.4A3 3 0 1 0 15 7l-6.7 3.4a3 3 0 1 0 0 3.2l6.7 3.4A3 3 0 1 0 18 16z',
  download: 'M11 3h2v9.2l3.3-3.3 1.4 1.4L12 16l-5.7-5.7 1.4-1.4 3.3 3.3zM4 18h16v2H4z',
  link: 'M10.6 13.4a1 1 0 0 1 0-1.4l3.4-3.4a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0zM8.5 19a4.5 4.5 0 0 1-3.2-7.7l2.1-2.1 1.4 1.4-2.1 2.1a2.5 2.5 0 0 0 3.5 3.5l2.1-2.1 1.4 1.4-2.1 2.1A4.5 4.5 0 0 1 8.5 19zm8.1-4.8-1.4-1.4 2.1-2.1a2.5 2.5 0 0 0-3.5-3.5l-2.1 2.1-1.4-1.4 2.1-2.1a4.5 4.5 0 0 1 6.4 6.4z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  cross: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z',
  up: 'M12 6l6 7h-4v5h-4v-5H6z',
  down: 'M12 18l-6-7h4V6h4v5h4z',
  keyboard: 'M2 6h20v12H2zm2 2v2h2V8zm3 0v2h2V8zm3 0v2h2V8zm3 0v2h2V8zm3 0v2h2V8zM4 11v2h2v-2zm3 0v2h2v-2zm3 0v2h2v-2zm3 0v2h2v-2zm3 0v2h2v-2zM6 14v2h12v-2z',
  inPoint: 'M6 4h3v16H6zM11 8l7 4-7 4z',
  outPoint: 'M15 4h3v16h-3zM6 8l7 4-7 4z',
  slow: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 0 1 7 7h-7z',
  freeze: 'M11 2h2v4.6l2.6-2.6 1.4 1.4-4 4V11h1.6l4-4 1.4 1.4-2.6 2.6H22v2h-4.6l2.6 2.6-1.4 1.4-4-4H13v1.6l4 4-1.4 1.4-2.6-2.6V22h-2v-4.6L8.4 20 7 18.6l4-4V13H9.4l-4 4L4 15.6 6.6 13H2v-2h4.6L4 8.4 5.4 7l4 4H11V9.4l-4-4L8.4 4 11 6.6z',
  zoom: 'M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM9 7h2v2h2v2h-2v2H9v-2H7V9h2z',
  caption: 'M3 5h18v14H3zm2 2v10h14V7zm2 6h4v2H7zm6 0h4v2h-4zm-6-3h10v2H7z',
  chevronDown: 'M6.4 8.6 12 14.2l5.6-5.6L19 10l-7 7-7-7z',
  chevronRight: 'M9.4 5 16.4 12l-7 7L8 17.6 13.6 12 8 6.4z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
  undo: 'M8 7V3L2 9l6 6v-4h5a4 4 0 0 1 0 8h-2v2h2a6 6 0 0 0 0-12H8z',
  redo: 'M16 7V3l6 6-6 6v-4h-5a4 4 0 0 0 0 8h2v2h-2a6 6 0 0 1 0-12h5z',
  help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 11h2v2h-2zm1-9a3.5 3.5 0 0 1 1.7 6.6c-.5.3-.7.6-.7 1.1V13h-2v-.3c0-1.3.6-2.1 1.6-2.7A1.5 1.5 0 1 0 10.5 9h-2A3.5 3.5 0 0 1 12 6z',
  mouse: 'M12 2a6 6 0 0 0-6 6v8a6 6 0 0 0 12 0V8a6 6 0 0 0-6-6zm0 2a4 4 0 0 1 4 4v8a4 4 0 0 1-8 0V8a4 4 0 0 1 4-4zm-1 2h2v4h-2z',
  film: 'M3 4h18v16H3zm2 2v2h2V6zm12 0v2h2V6zM9 6v2h6V6zm-4 4v4h14v-4zm0 6v2h2v-2zm4 0v2h6v-2zm8 0v2h2v-2z',
  moments: 'M4 4h2v16H4zm5 6h2v10H9zm5-4h2v14h-2zm5 8h2v6h-2z',
  check: 'M9.5 16.2 4.8 11.5 3.4 12.9l6.1 6.1L21 7.5l-1.4-1.4z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zm-7 9h2a5 5 0 0 0 10 0h2a7 7 0 0 1-6 6.9V21h-2v-2.1A7 7 0 0 1 5 12z',
  stop: 'M6 6h12v12H6z',
  ramp: 'M3 17h4c3.5 0 5.5-10 10-10h4v2h-4c-3.2 0-5 10-10 10H3z',
  shake: 'M2 11h3.4L7 6.6l3 11 3-11 3 11 1.6-4.6H22v2h-3L16 22l-3-11-3 11-3-11-.6 2H2z',
  tilt: 'M6.3 3.1 21 6.3l-3.3 14.6L3 17.7zm1.5 2.4-2.4 10.6 10.8 2.4 2.4-10.6z',
  dolly: 'M3 3h6v2H6.4l3.3 3.3-1.4 1.4L5 6.4V9H3zm18 0v6h-2V6.4l-3.3 3.3-1.4-1.4L17.6 5H15V3zM3 21v-6h2v2.6l3.3-3.3 1.4 1.4L6.4 19H9v2zm18 0h-6v-2h2.6l-3.3-3.3 1.4-1.4 3.3 3.3V15h2z',
  pan: 'M2 12l5-5v4h10V7l5 5-5 5v-4H7v4z',
  flash: 'M13 2 4 14h6l-1 8 9-12h-6z',
  focus: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  bars: 'M2 3h20v4H2zm0 14h20v4H2zm2-7h16v4H4z',
  record: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden className={className}>
      <path d={PATHS[name]} fillRule="evenodd" />
    </svg>
  );
}
