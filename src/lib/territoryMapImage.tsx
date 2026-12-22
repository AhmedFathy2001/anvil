// Territory war's map as one Discord image (lib/gameModes/territoryMapPost decides when it posts).
//
// The world map behind the board (the wiki's, through our image cache: lib/assetUrls WORLD_MAP_URL)
// with every region tinted in its holder's colour, a badge per region naming it and its holder, and a
// strip of the standings underneath. When the map art can't be had, the regions are drawn on their own
// over a plain sea: the shapes are ours (lib/gameModes/territoryShapes), so the picture still reads.
//
// Like the board-reveal image, the URL is purpose-signed: Discord fetches embed images anonymously, so
// knowing an event id is not enough to draw its map. The signed `v` is the instant the picture shows,
// so the image is the same whenever Discord (or anyone holding the link) fetches it.

import crypto from 'node:crypto';
import { ImageResponse } from 'next/og';

import { requireSecret } from '@/lib/env';
import { getAssetByPath } from '@/lib/assetCache';
import { WORLD_MAP_URL } from '@/lib/assetUrls';
import { BODY, C, DISPLAY, Mark, ogFonts } from '@/lib/ogKit';
import { BORDERS, MAP_VIEWBOX, REGIONS, type RegionKey } from '@/lib/gameModes/territoryMap';
import type { MapStanding } from '@/lib/gameModes/territoryMapPost';

const PURPOSE = 'territory-map-image:v1';

function secret(): string {
  return requireSecret('ADMIN_SESSION_SECRET', 'dev-admin-secret');
}

function signatureFor(eventId: number, atMs: number): string {
  return crypto.createHmac('sha256', secret()).update(`${PURPOSE}|${eventId}|${atMs}`).digest('base64url').slice(0, 22);
}

/** The query of one picture: this event, as it stood at `atMs`. */
export function territoryMapImageQuery(eventId: number, atMs: number): string {
  return new URLSearchParams({ e: String(eventId), t: String(atMs), s: signatureFor(eventId, atMs) }).toString();
}

export function verifyTerritoryMapImageQuery(params: URLSearchParams): { eventId: number; atMs: number } | null {
  const eventId = Number(params.get('e'));
  const atMs = Number(params.get('t'));
  const sig = params.get('s') ?? '';
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(atMs) || atMs <= 0 || !sig) return null;
  const expected = Buffer.from(signatureFor(eventId, atMs));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return { eventId, atMs };
}

// ── Layout ──────────────────────────────────────────────────────────────────────────────────────

const WIDTH = 1400;
const PAD = 34;
const MAP_W = WIDTH - PAD * 2;
const SCALE = MAP_W / MAP_VIEWBOX.w;
const MAP_H = Math.round(MAP_VIEWBOX.h * SCALE);
/** The whole drawing frame the region shapes are in (lib/gameModes/territoryMap). */
const FRAME = { w: 1152, h: 816 };
const BADGE_W = 138;
const SEA = '#2d3d57';
const LAND = '#5b5040';
/** satori drops `style` inside an svg; resvg reads the blend as a presentation attribute. */
const BLEND_COLOR = { 'mix-blend-mode': 'color' } as Record<string, string>;

let basePromise: Promise<string | null> | null = null;

/**
 * The world map cropped to the board's view, as a JPEG data URL, or null when the art can't be had
 * (the cache cold and the wiki unreachable). Kept per process once it loads; a miss is retried.
 */
export function territoryMapBase(): Promise<string | null> {
  if (!basePromise) {
    basePromise = (async () => {
      const asset = await getAssetByPath(WORLD_MAP_URL);
      if (!asset) return null;
      const sharp = (await import('sharp')).default;
      const img = sharp(asset.bytes);
      const meta = await img.metadata();
      if (!meta.width || !meta.height) return null;
      const kx = meta.width / FRAME.w;
      const ky = meta.height / FRAME.h;
      const out = await img
        .extract({
          left: Math.round(MAP_VIEWBOX.x * kx),
          top: Math.round(MAP_VIEWBOX.y * ky),
          width: Math.round(MAP_VIEWBOX.w * kx),
          height: Math.round(MAP_VIEWBOX.h * ky),
        })
        .resize(MAP_W, MAP_H, { fit: 'fill' })
        .jpeg({ quality: 82 })
        .toBuffer();
      return `data:image/jpeg;base64,${out.toString('base64')}`;
    })().catch(() => null);
    void basePromise.then((v) => {
      if (v == null) basePromise = null;
    });
  }
  return basePromise;
}

export interface TerritoryMapRegion {
  key: RegionKey;
  /** Null = unclaimed (or the standings are hidden). */
  holderTeamId: number | null;
  /** False = no tile decides it on this board: drawn dark, as on the board. */
  inPlay: boolean;
  /** The tile that decides it right now, shortened ("Most Vorkath kills"); null on the final map. */
  tile?: string | null;
}

export interface TerritoryMapImageData {
  eventName: string;
  /** The day the picture follows, or null for the final picture. */
  day: number | null;
  regions: TerritoryMapRegion[];
  /** Every team, for the badges' colours and names; the strip shows `standings`. */
  teams: { id: number; name: string; color: string }[];
  /** Null when the standings are hidden: no holders are drawn and no strip, only a note. */
  standings: MapStanding[] | null;
  /** The base map (territoryMapBase), or null for the drawn-only map. */
  base: string | null;
}

/** Frame point → image point (inside the map box). */
function px(x: number, y: number): [number, number] {
  return [(x - MAP_VIEWBOX.x) * SCALE, (y - MAP_VIEWBOX.y) * SCALE];
}

function mapSvg(data: TerritoryMapImageData, colorOf: (id: number | null) => string | null) {
  const vb = MAP_VIEWBOX;
  const tinted = data.regions.filter((r) => r.inPlay && colorOf(r.holderTeamId) != null);
  const inPlay = new Set(data.regions.filter((r) => r.inPlay).map((r) => r.key));
  const at = new Map(REGIONS.map((r) => [r.key, r.at]));
  return (
    <svg width={MAP_W} height={MAP_H} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} style={{ position: 'absolute', left: 0, top: 0 }}>
      <defs>
        <filter id="soft" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      {data.base ? (
        // eslint-disable-next-line clan-scope/clan-prefix -- an svg picture (a data URL), not a link
        <image href={data.base} x={vb.x} y={vb.y} width={vb.w} height={vb.h} preserveAspectRatio="none" />
      ) : (
        <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill={SEA} />
      )}
      {!data.base && REGIONS.map((r) => <path key={r.key} d={r.path} fill={LAND} stroke="#2a231b" strokeWidth={1.5} strokeLinejoin="round" />)}
      <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="rgba(10,8,8,.22)" />
      {REGIONS.filter((r) => !inPlay.has(r.key)).map((r) => <path key={r.key} d={r.path} fill="rgba(12,10,10,.62)" />)}
      {tinted.map((r) => {
        const shape = REGIONS.find((x) => x.key === r.key)!.path;
        const color = colorOf(r.holderTeamId)!;
        return data.base ? (
          <g key={r.key}>
            <path d={shape} fill={color} opacity={0.7} filter="url(#soft)" {...BLEND_COLOR} />
            <path d={shape} fill={color} opacity={0.2} />
            <path d={shape} fill="none" stroke={color} strokeWidth={1.6} strokeOpacity={0.85} strokeLinejoin="round" />
          </g>
        ) : (
          <g key={r.key}>
            <path d={shape} fill={color} opacity={0.62} />
            <path d={shape} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          </g>
        );
      })}
      {BORDERS.filter((b) => inPlay.has(b.a) && inPlay.has(b.b)).map(({ a, b, sea }) => {
        const A = at.get(a)!;
        const B = at.get(b)!;
        return <line key={`${a}-${b}`} x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} stroke="rgba(20,16,16,.55)" strokeWidth={3} strokeDasharray={sea ? '3 9' : '8 8'} strokeLinecap="round" />;
      })}
    </svg>
  );
}

function Badge({ name, holder, color, x, y, dim, hidden, tile }: { name: string; holder: string | null; color: string | null; x: number; y: number; dim: boolean; hidden: boolean; tile: string | null }) {
  const edge = color ?? '#6b5d49';
  return (
    <div
      style={{
        position: 'absolute',
        left: x - BADGE_W / 2,
        top: y - 30,
        width: BADGE_W,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        background: 'rgba(28,23,20,.92)',
        border: `2px ${color ? 'solid' : 'dashed'} ${edge}`,
        borderRadius: 9,
        overflow: 'hidden',
        opacity: dim ? 0.55 : 1,
        boxShadow: '0 4px 12px rgba(0,0,0,.5)',
      }}
    >
      <div style={{ display: 'flex', alignSelf: 'stretch', height: 5, background: color ?? 'transparent' }} />
      <div style={{ display: 'flex', marginTop: 4, fontSize: 17, fontWeight: 700, color: C.text }}>{name}</div>
      <div style={{ display: 'flex', marginBottom: 6, maxWidth: BADGE_W - 12, overflow: 'hidden', whiteSpace: 'nowrap', fontSize: 14, color: color ?? C.muted }}>
        {holder ?? (dim ? 'Not in play' : hidden ? 'Holder hidden' : 'Unclaimed')}
      </div>
      {tile && (
        <div style={{ display: 'flex', alignSelf: 'stretch', justifyContent: 'center', marginTop: -2, marginBottom: 6, padding: '0 6px', fontSize: 12, color: C.muted }}>
          <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{tile}</span>
        </div>
      )}
    </div>
  );
}

/** Teams the strip draws, best first: four rows. A solo war can have hundreds. */
const STRIP_MAX = 16;

function Strip({ standings: all }: { standings: MapStanding[] }) {
  const standings = all.slice(0, STRIP_MAX);
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
      {standings.map((s, i) => (
        <div
          key={s.teamId}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            width: standings.length <= 4 ? (MAP_W - 10 * (standings.length - 1)) / standings.length : (MAP_W - 30) / 4,
            padding: '10px 14px',
            background: C.card,
            border: `1px solid ${C.border}`,
            borderRadius: 10,
          }}
        >
          <div style={{ display: 'flex', fontSize: 20, fontWeight: 700, color: i === 0 ? C.goldLight : C.muted, width: 22 }}>{i + 1}</div>
          <div style={{ display: 'flex', width: 6, height: 38, borderRadius: 3, background: s.color }} />
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', fontSize: 19, fontWeight: 700, color: C.text, overflow: 'hidden', whiteSpace: 'nowrap' }}>{s.name}</div>
            <div style={{ display: 'flex', fontSize: 15, color: C.muted }}>{`${s.regions} ${s.regions === 1 ? 'region' : 'regions'}`}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
            <div style={{ display: 'flex', fontSize: 24, fontWeight: 700, color: C.goldLight }}>{s.points.toLocaleString('en-US')}</div>
            <div style={{ display: 'flex', fontSize: 14, color: C.muted }}>pts</div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Rows the strip takes, for the image's height. */
function stripRows(n: number): number {
  return n <= 4 ? 1 : Math.ceil(Math.min(n, STRIP_MAX) / 4);
}

export async function territoryMapImage(data: TerritoryMapImageData): Promise<ImageResponse> {
  const teamOf = new Map(data.teams.map((t) => [t.id, t]));
  const colorOf = (id: number | null) => (id != null && data.standings ? teamOf.get(id)?.color ?? null : null);
  const header = 104;
  const strip = data.standings && data.standings.length ? 16 + stripRows(data.standings.length) * 70 : 58;
  const footer = 44;
  const height = PAD * 2 + header + MAP_H + strip + footer;
  const regionOf = new Map(data.regions.map((r) => [r.key, r]));
  const eyebrow = data.day == null ? 'Territory war, the final map' : `Territory war, after day ${data.day}`;

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: C.bg, padding: PAD, fontFamily: BODY }}>
        <div style={{ height: header, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ display: 'flex', width: 4, height: 20, borderRadius: 2, background: C.gold }} />
            <div style={{ display: 'flex', color: C.muted, fontSize: 18, textTransform: 'uppercase', letterSpacing: 2 }}>{eyebrow}</div>
          </div>
          <div style={{ display: 'flex', color: C.text, fontFamily: DISPLAY, fontSize: 42, fontWeight: 700, marginTop: 6, maxWidth: MAP_W, overflow: 'hidden', whiteSpace: 'nowrap' }}>{data.eventName}</div>
        </div>

        <div style={{ position: 'relative', display: 'flex', width: MAP_W, height: MAP_H, borderRadius: 14, overflow: 'hidden', border: '1px solid #5a4526' }}>
          {/* Called, not mounted: satori loads an svg's images before it expands components. */}
          {mapSvg(data, colorOf)}
          {REGIONS.map((r) => {
            const v = regionOf.get(r.key);
            const holder = v && data.standings && v.holderTeamId != null ? teamOf.get(v.holderTeamId) ?? null : null;
            const [x, y] = px(r.at[0], r.at[1]);
            return <Badge key={r.key} name={r.name} holder={holder?.name ?? null} color={holder?.color ?? null} x={x} y={y} dim={!v?.inPlay} hidden={!data.standings} tile={v?.tile ?? null} />;
          })}
        </div>

        {data.standings && data.standings.length ? (
          <Strip standings={data.standings} />
        ) : (
          <div style={{ display: 'flex', height: strip, alignItems: 'flex-end', color: C.muted, fontSize: 18 }}>
            {data.standings ? 'No teams yet.' : 'The standings are hidden for now, so this map shows no holders.'}
          </div>
        )}

        <div style={{ height: footer, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', color: C.muted, fontSize: 16 }}>
          <div style={{ display: 'flex' }}>Open the board for every region and result</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.gold, fontWeight: 700, fontSize: 20 }}>
            <Mark size={26} />
            Anvil
          </div>
        </div>
      </div>
    ),
    { width: WIDTH, height, fonts: await ogFonts() },
  );
}
