'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { METAL_LOOK, type Metal } from '@/lib/accountTiers';

// The small pieces every profile tab draws with: the metal shield, a tier bar, a number that
// counts up when it scrolls into view, and the section heading.

export function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2)}b`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 100_000_000 ? 0 : abs >= 10_000_000 ? 1 : 2)}m`;
  if (abs >= 10_000) return `${Math.round(n / 1000)}k`;
  return Math.round(n).toLocaleString();
}

/** The game's armour metals as a heraldic shield. `shine` sweeps a highlight across it. */
export function MetalShield({
  metal,
  size = 40,
  shine = false,
  children,
  className = '',
  title,
}: {
  metal: Metal;
  size?: number;
  shine?: boolean;
  children?: ReactNode;
  className?: string;
  title?: string;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const look = METAL_LOOK[metal];
  const h = size * (68 / 64);
  return (
    <span className={`relative inline-block shrink-0 ${className}`} style={{ width: size, height: h }} title={title}>
      <svg viewBox="0 0 64 68" width={size} height={h} aria-hidden className="absolute inset-0 drop-shadow-[0_3px_6px_rgba(0,0,0,.5)]">
        <defs>
          <linearGradient id={`f${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={look.light} />
            <stop offset=".45" stopColor={look.color} />
            <stop offset="1" stopColor={look.dark} />
          </linearGradient>
          <clipPath id={`c${id}`}>
            <path d="M32 2 L60 10 V34 C60 50 47 60 32 66 C17 60 4 50 4 34 V10 Z" />
          </clipPath>
        </defs>
        <path d="M32 2 L60 10 V34 C60 50 47 60 32 66 C17 60 4 50 4 34 V10 Z" fill={`url(#f${id})`} stroke={look.dark} strokeWidth="2" strokeLinejoin="round" />
        <path d="M32 8 L54 14.5 V34 C54 46.5 44 54.5 32 59.5 C20 54.5 10 46.5 10 34 V14.5 Z" fill="none" stroke={look.light} strokeOpacity=".55" strokeWidth="1.4" />
        {shine && (
          <g clipPath={`url(#c${id})`}>
            <rect className="arc-shine" x="0" y="0" width="18" height="68" fill="white" fillOpacity=".38" />
          </g>
        )}
      </svg>
      {children != null && (
        <span className="absolute inset-0 flex items-center justify-center pb-[8%] font-black tabular-nums text-black/80" style={{ fontSize: size * 0.3 }}>
          {children}
        </span>
      )}
    </span>
  );
}

/** A progress bar in a metal's colour that fills in on first paint. */
export function TierBar({ progress, metal, height = 6, className = '', delay = 0 }: { progress: number; metal: Metal; height?: number; className?: string; delay?: number }) {
  const look = METAL_LOOK[metal];
  return (
    <div className={`overflow-hidden rounded-full bg-black/40 ring-1 ring-white/5 ${className}`} style={{ height }}>
      <div
        className="arc-fill h-full rounded-full"
        style={{
          width: `${Math.max(2, Math.min(100, progress * 100))}%`,
          background: `linear-gradient(90deg, ${look.dark}, ${look.color} 60%, ${look.light})`,
          animationDelay: `${delay}ms`,
        }}
      />
    </div>
  );
}

const CA_NAMES = ['None', 'Easy', 'Medium', 'Hard', 'Elite', 'Master', 'Grandmaster'];

/** How a counted number is written — a name, not a function, so a server component can pass it. */
export type NumberFormat = 'int' | 'hours' | 'compact' | 'ca';

const FORMATS: Record<NumberFormat, (n: number) => string> = {
  int: (n) => Math.round(n).toLocaleString(),
  hours: (n) => `${Math.round(n).toLocaleString()}h`,
  compact: fmtCompact,
  ca: (n) => CA_NAMES[Math.round(n)] ?? 'None',
};

/** A number that counts up from zero the first time it is on screen. */
export function CountUp({ value, format = 'int', ms = 1100 }: { value: number; format?: NumberFormat; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / ms);
        setShown(value * (1 - Math.pow(1 - t, 3)));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      setShown(0);
      frame = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [value, ms]);
  return (
    <span ref={ref} className="tabular-nums">
      {FORMATS[format](shown)}
    </span>
  );
}

export function SectionHead({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-lg font-black uppercase tracking-[0.08em] text-foreground">{title}</h2>
        {aside && <span className="text-xs text-text-muted">{aside}</span>}
      </div>
      {children}
    </div>
  );
}

/** A segmented switch (sort orders, feed filters). */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 rounded-lg border border-card-border bg-brown-dark p-1">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${value === key ? 'bg-gold text-brown-dark' : 'text-text-muted hover:text-foreground'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** A game sprite, pixel-crisp, with an empty box when there is none. */
export function Sprite({ src, size = 28, className = '', style }: { src: string | null; size?: number; className?: string; style?: CSSProperties }) {
  if (!src) return <span className={`inline-block shrink-0 ${className}`} style={{ width: size, height: size, ...style }} aria-hidden />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- remote game sprites, tiny and cached
    <img src={src} alt="" loading="lazy" className={`arc-sprite shrink-0 object-contain ${className}`} style={{ width: size, height: size, ...style }} />
  );
}

/** The streak's flame. */
export function Flame({ size = 18, lit = true }: { size?: number; lit?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className={lit ? 'arc-flicker' : ''}>
      <path d="M12 2c1 3.5 5 5.5 5 11a5 5 0 0 1-10 0c0-2.4 1.1-3.8 2.3-5 .3 1.6 1 2.7 2.2 3.2C11 8.6 11 5 12 2Z" fill={lit ? '#ff8a3d' : '#4a3d30'} />
      <path d="M12 12.5c.7 1.4 2.2 2.2 2.2 4a2.2 2.2 0 0 1-4.4 0c0-1.2.6-2 1.2-2.6.2.7.6 1 1 1.1-.3-.9-.3-1.6 0-2.5Z" fill={lit ? '#ffd35c' : '#5c4c3c'} />
    </svg>
  );
}
