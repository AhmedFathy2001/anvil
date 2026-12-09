// The picture a link to a scene replay (/replay/:id) becomes: what the clip was, who recorded it
// and in which clan, beside a play button over a timeline strip. Only drawn for a replay anyone may
// watch (the route decides); everything else gets the site's own card. No caller-supplied text: the
// route looks the clip up itself (see lib/ogCard).

import { C, Eyebrow, Frame, Title, backdrop, clip, renderCard, titleSize } from '@/lib/ogKit';

export interface ReplayCardData {
  title: string;
  rsn: string | null;
  clanName: string | null;
  /** Ticks recorded (each 0.6 s). */
  ticks: number | null;
}

const PANE = { display: 'flex', position: 'absolute' as const };

/** Marker spots along the strip (fractions), a fixed pattern so every card reads as one family. */
const MARKS = [0.08, 0.17, 0.21, 0.36, 0.44, 0.47, 0.58, 0.71, 0.76, 0.9];

export async function replayCard(d: ReplayCardData): Promise<Response> {
  const title = clip(d.title, 70);
  const secs = d.ticks ? Math.round(d.ticks * 0.6) : null;
  const who = [d.rsn, d.clanName ? `in ${d.clanName}` : null].filter(Boolean).join(' ');
  return renderCard(['replay', d], async () => (
    <Frame backdrop={await backdrop({ glow: '76% 46%', seed: 11, sparkCount: 14 })}>
      {/* The strip: a dark lane with event marks and a gold played part, under a big play disc. */}
      <div style={{ ...PANE, left: 690, top: 150, width: 430, height: 300, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <div
          style={{
            display: 'flex',
            width: 168,
            height: 168,
            borderRadius: 168,
            background: 'rgba(224,170,30,0.14)',
            border: `4px solid ${C.gold}`,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="70" height="78" viewBox="0 0 70 78">
            <path d="M10 6 L64 39 L10 72 Z" fill={C.goldLight} />
          </svg>
        </div>
        <div style={{ display: 'flex', position: 'relative', width: 430, height: 34, marginTop: 44, borderRadius: 10, background: C.card, border: `2px solid ${C.border}` }}>
          <div style={{ display: 'flex', position: 'absolute', left: 0, top: 0, width: 180, height: 30, borderRadius: 8, background: 'rgba(224,170,30,0.35)' }} />
          {MARKS.map((m, i) => (
            <div key={i} style={{ display: 'flex', position: 'absolute', left: Math.round(m * 420), top: 8, width: 6, height: 14, borderRadius: 3, background: i % 3 === 0 ? C.live : C.goldLight }} />
          ))}
          <div style={{ display: 'flex', position: 'absolute', left: 178, top: -8, width: 4, height: 46, background: C.text }} />
        </div>
      </div>
      <div style={{ ...PANE, left: 76, top: 84, width: 580, height: 440, flexDirection: 'column', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          <Eyebrow dot={C.live}>Scene replay</Eyebrow>
          <Title size={titleSize(title, [[24, 76], [40, 64], [56, 54]], 46)} maxLines={3}>
            {title}
          </Title>
          {who ? <div style={{ display: 'flex', fontSize: 32, color: C.muted }}>{clip(who, 48)}</div> : null}
        </div>
        <div style={{ display: 'flex', fontSize: 24, color: C.muted, letterSpacing: 2, textTransform: 'uppercase' }}>
          {secs ? `${secs} seconds, watch it in 3D` : 'Watch it in 3D'}
        </div>
      </div>
    </Frame>
  ));
}
