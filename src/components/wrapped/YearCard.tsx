/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text */

import type { CSSProperties, ReactNode } from 'react';

/** The card's own size. The slide shows the same drawing scaled down. */
export const YEAR_CARD = { width: 1080, height: 1350 } as const;

export interface YearCardProps {
  name: string;
  year: string;
  title: { name: string; color: string };
  /** What earned the title, in the player's own numbers. */
  proof: string;
  stats: { value: string; label: string }[];
}

/**
 * The closing Wrapped card: the year's cast (top boss, best drop, pet) standing where that boss lives,
 * over the title it earned. ONE drawing for both the last slide and the saved picture, so the two can
 * never differ: the slide passes a `u` in container units and <img> tags, the picture route passes
 * pixels and data URLs. Inline styles and flex boxes only, which is all the picture renderer knows.
 */
export function YearCard({
  d,
  u,
  scene,
  cast,
  serif,
  sans,
  brand,
}: {
  d: YearCardProps;
  /** A length in card pixels, as the place drawing it wants it. */
  u: (px: number) => string | number;
  scene: ReactNode;
  /** The middle one first, then the ones at its feet: left, right. */
  cast: ReactNode[];
  serif: string;
  sans: string;
  brand: ReactNode;
}) {
  const full: CSSProperties = { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', display: 'flex' };
  const box = (left: number, top: number, size: number): CSSProperties => ({ position: 'absolute', left: u(left), top: u(top), width: u(size), height: u(size), display: 'flex' });
  const display: CSSProperties = { display: 'flex', fontFamily: serif, fontWeight: 700 };
  const spots = [box(190, 120, 690), box(50, 455, 325), box(705, 455, 325)];
  return (
    <div style={{ position: 'relative', display: 'flex', width: '100%', height: '100%', overflow: 'hidden', background: '#120d0a', color: '#f7f0e2', fontFamily: sans }}>
      <div style={full}>{scene}</div>
      <div style={{ ...full, backgroundImage: 'linear-gradient(180deg, rgba(18,13,10,0.85) 0%, rgba(18,13,10,0.25) 22%, rgba(18,13,10,0) 42%, rgba(18,13,10,0.9) 66%, rgba(18,13,10,1) 80%)' }} />
      {cast.slice(0, 3).map((c, i) => (
        <div key={i} style={spots[i]}>{c}</div>
      ))}
      {/* The cast stands behind the words, never under them. */}
      <div style={{ ...full, backgroundImage: 'linear-gradient(180deg, rgba(18,13,10,0) 56%, rgba(18,13,10,0.92) 65%, rgba(18,13,10,1) 74%)' }} />
      <div style={{ position: 'absolute', left: u(60), right: u(60), top: u(50), display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ ...display, fontSize: u(58), lineHeight: 1.1 }}>{d.name}</div>
        <div style={{ display: 'flex', fontSize: u(32), fontWeight: 600, color: '#e0aa1e' }}>{`Wrapped ${d.year}`}</div>
      </div>
      <div style={{ position: 'absolute', left: u(60), right: u(60), bottom: u(50), display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', fontSize: u(34), fontWeight: 600, lineHeight: 1.2, color: '#d3c6b0' }}>This year you were</div>
        <div style={{ ...display, fontSize: u(d.title.name.length <= 10 ? 164 : 128), lineHeight: 1.08, letterSpacing: u(-3), color: d.title.color }}>{d.title.name}</div>
        <div style={{ display: 'flex', fontSize: u(34), lineHeight: 1.25, marginTop: u(8) }}>{d.proof}</div>
        <div style={{ display: 'flex', width: '100%', height: u(2), background: 'rgba(255,255,255,0.2)', marginTop: u(32), marginBottom: u(28) }} />
        <div style={{ display: 'flex' }}>
          {d.stats.slice(0, 4).map((st) => (
            <div key={st.label} style={{ display: 'flex', flexDirection: 'column', width: u(d.stats.length > 3 ? 240 : 310) }}>
              {/* "45,092" fills its column at full size and would run into the next number. */}
              <div style={{ ...display, fontSize: u(d.stats.length > 3 && st.value.length > 5 ? 54 : 62), lineHeight: 1 }}>{st.value}</div>
              <div style={{ display: 'flex', fontSize: u(27), lineHeight: 1.2, marginTop: u(8), color: '#d3c6b0' }}>{st.label}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: u(34) }}>
          {brand}
          <div style={{ display: 'flex', fontSize: u(26), color: '#a89b86' }}>anvilosrs.com</div>
        </div>
      </div>
    </div>
  );
}
