'use client';

import { useState, type ReactNode } from 'react';

import { overlayPalette, type ColourChoice } from '@/lib/spectate/pictureRules';
import { portraitOrbs, type PortraitHud as Hud, type PortraitOrb } from '@/lib/spectate/portraitRules';

const ORB_BG: Record<PortraitOrb['id'], string> = { hp: '#7a1f17', prayer: '#1d3b5c', run: '#5a4a12', spec: '#1f4a4f' };

function OrbIcon({ id }: { id: PortraitOrb['id'] }) {
  const p = { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true as const };
  if (id === 'hp')
    return (
      <svg {...p} fill="#ff8a7a">
        <path d="M12 21s-7.5-4.6-9.3-9.2C1.4 8.4 3.6 5 7 5c2 0 3.3 1.1 5 3 1.7-1.9 3-3 5-3 3.4 0 5.6 3.4 4.3 6.8C19.5 16.4 12 21 12 21z" />
      </svg>
    );
  if (id === 'prayer')
    return (
      <svg {...p} fill="#9fd0ff">
        <path d="M12 2l2.6 6.4L21 9l-5 4.4L17.5 20 12 16.6 6.5 20 8 13.4 3 9l6.4-.6z" />
      </svg>
    );
  if (id === 'run')
    return (
      <svg {...p} fill="none" stroke="#f3d77a" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 4a1.6 1.6 0 1 0 0 .01M9 20l3-6 3 2v5M6 12l3-3 4 1 3 3h3" />
      </svg>
    );
  return (
    <svg {...p} fill="none" stroke="#8fe3e8" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 4l6 6-9 9H5v-6zM12 6l6 6" />
    </svg>
  );
}

/** One orb along the top: its icon on a ring filled as far as the number goes, and the number. */
function Orb({ o, colour }: { o: PortraitOrb; colour: ColourChoice }) {
  const pal = overlayPalette(colour);
  const ring = o.low ? pal.bad : o.poison === 'venom' ? '#2f6b4f' : o.poison === 'poison' ? '#3f8a3a' : 'rgba(255,255,255,.55)';
  const extra = o.poison ? `, ${o.poison === 'venom' ? 'venomed' : 'poisoned'}` : o.low ? ', low' : '';
  return (
    <span
      role="img"
      aria-label={`${o.label} ${o.value}${extra}`}
      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-white/20 bg-[rgba(10,8,7,.78)] pl-1 pr-2"
      data-testid={`portrait-orb-${o.id}`}
    >
      <span
        aria-hidden
        className="relative inline-flex h-7 w-7 items-center justify-center rounded-full"
        style={{ background: `conic-gradient(${ring} ${Math.round(o.share * 360)}deg, rgba(255,255,255,.08) 0)` }}
      >
        <span className="absolute inset-[3px] rounded-full" style={{ background: ORB_BG[o.id] }} />
        <span className="relative">
          <OrbIcon id={o.id} />
        </span>
      </span>
      <span className="text-sm font-semibold tabular-nums text-white" style={o.low ? { color: pal.bad } : undefined}>
        {o.value}
      </span>
    </span>
  );
}

/**
 * The portrait phone's interface over the game (canvas C5b): HP, prayer, run and special attack as orbs
 * pinned to the top edge (from the tape at the tick on screen), the quality badge beside them, who is
 * shown and how the camera works under them, and the hint to turn sideways. Drawn by Anvil, laid out for
 * a phone: not the player's landscape client shrunk.
 */
export default function PortraitHud({
  hud,
  rsn,
  camera,
  badge,
  colour,
  size,
  back,
  extra,
}: {
  hud: Hud | null;
  rsn: string;
  /** "Camera follows", "Free camera". */
  camera: string;
  /** The quality badge (opens the quality sheet); null hides it. */
  badge: ReactNode;
  colour: ColourChoice;
  /** Anvil's interface size, per cent. */
  size: number;
  /** The way back (a link or a button), drawn round. */
  back?: ReactNode;
  /** Pinned bottom-left over the game (the fight now, a moment). */
  extra?: ReactNode;
}) {
  const [hint, setHint] = useState(true);
  const orbs = portraitOrbs(hud?.orbs ?? null);
  const scale = size / 100;
  return (
    <div className="pointer-events-none absolute inset-0 z-[12]" data-testid="portrait-hud">
      <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-2.5 pb-6 pt-2.5">
        <div className="flex origin-top-left items-center gap-1" style={{ transform: scale !== 1 ? `scale(${scale})` : undefined, width: scale !== 1 ? `${100 / scale}%` : undefined }}>
          {orbs.length ? orbs.map((o) => <Orb key={o.id} o={o} colour={colour} />) : <span className="rounded-full bg-black/60 px-2.5 py-1 text-[11.5px] text-white/80">Waiting for {rsn}&rsquo;s orbs</span>}
          <span className="pointer-events-auto ml-auto shrink-0">{badge}</span>
        </div>
      </div>
      <div className="absolute left-2.5 top-[58px] flex items-center gap-1.5">
        {back && <span className="pointer-events-auto">{back}</span>}
        <span className="max-w-[9rem] truncate rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">{rsn}</span>
        <span className="rounded-full bg-black/60 px-2.5 py-1 text-[11.5px] text-white/85">{camera}</span>
      </div>
      {hint && (
        <button
          type="button"
          onClick={() => setHint(false)}
          className="pointer-events-auto absolute right-2.5 top-[104px] inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1.5 text-[11.5px] text-white"
          aria-label="Turn sideways for the full view. Dismiss"
          data-testid="portrait-rotate-hint"
        >
          <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="7" y="2" width="10" height="20" rx="2" />
            <path d="M3 9a9 9 0 0 1 3-4M21 15a9 9 0 0 1-3 4" />
          </svg>
          Turn sideways for the full view
        </button>
      )}
      {extra && <div className="absolute bottom-2.5 left-2.5">{extra}</div>}
    </div>
  );
}
