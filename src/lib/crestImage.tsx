import { ImageResponse } from 'next/og';

import { OG_CACHE_CONTROL } from '@/lib/ogCard';
import { configuredOrigin } from '@/lib/request-origin';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';

/**
 * A clan's crest as a raster image — the mark the embeds hang on the author line.
 *
 * The SAME deterministic monogram the site draws in <ClanCrest>: the initials on a hue derived from
 * the name, fixed saturation and lightness. Redrawn to a PNG because Discord will not render an SVG
 * or a data: URI as an author/thumbnail icon, so the CSS box the site uses can't be handed over.
 * Shared by both crest routes (by-host for a clan's own request context, by-slug for the webhook
 * senders that only know a clan id on the apex base).
 */
export function crestImage(name: string): ImageResponse {
  const clean = (name ?? '').trim() || 'Anvil';
  const initials =
    clean
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || 'A';

  // The same hue walk as <ClanCrest>: deterministic, only the hue moves.
  let h = 0;
  for (const ch of clean) h = (h * 31 + ch.charCodeAt(0)) % 360;

  const size = 128;
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: `hsl(${h} 34% 44%)`,
          color: '#1c1512',
          fontFamily: 'sans-serif',
          fontSize: initials.length > 1 ? 56 : 74,
          fontWeight: 700,
          letterSpacing: -2,
        }}
      >
        {initials}
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': OG_CACHE_CONTROL } },
  );
}

/**
 * The clan's mark for an embed icon: its uploaded logo when it has one, else the generated crest.
 *
 * The logo is fetched and re-encoded as a 128px PNG rather than redirected to, so the icon Discord
 * caches is always a small square raster whatever was uploaded (a 4MB photo, a transparent WebP).
 * Any failure falls back to the crest — an embed pointing here never shows a broken image.
 *
 * The server fetches this, so it only ever fetches OUR media: the S3 public base, or a path on the
 * configured site origin (never the request's Host header, which a caller controls). The profile
 * route already refuses anything else on write; this re-checks on read, and refuses redirects.
 */
export function logoFetchUrl(logoUrl: string): URL | null {
  const base = (process.env.S3_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (base && logoUrl.startsWith(`${base}/`)) return new URL(logoUrl);
  const origin = configuredOrigin();
  if (logoUrl.startsWith('/') && !logoUrl.startsWith('//') && origin) return new URL(logoUrl, origin);
  return null;
}

/**
 * The per-IP budget the mark routes share. Each request fetches and re-encodes a logo (or draws a
 * crest) with no cache of its own, so it is not free; Cloudflare caches the answer (OG_CACHE_CONTROL)
 * and Discord's media proxy fetches a mark once, so a real client never comes near this. Past it, a
 * fast no-store 429 rather than more image work.
 */
export async function markRateLimited(request: Request, scope: string): Promise<Response | null> {
  const rl = await rateLimit(request, `og-mark:${scope}`, { limit: 120, windowMs: 60_000 });
  if (rl.ok) return null;
  return new Response('Too many requests', {
    status: 429,
    headers: { ...rateLimitHeaders(rl), 'Cache-Control': 'no-store' },
  });
}

export async function clanMark(name: string, logoUrl: string | null | undefined): Promise<Response> {
  const target = logoUrl ? logoFetchUrl(logoUrl) : null;
  if (target) {
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
      if (res.ok) {
        const { default: sharp } = await import('sharp');
        const input = Buffer.from(await res.arrayBuffer());
        // An animated logo stays animated in Discord, which plays a GIF thumbnail (not reliably a
        // WebP one) — every frame, at the same 128px. A still logo stays a PNG.
        if (((await sharp(input).metadata()).pages ?? 1) > 1) {
          const gif = await sharp(input, { animated: true }).resize(128, 128, { fit: 'cover' }).gif({ loop: 0 }).toBuffer();
          return new Response(new Uint8Array(gif), { headers: { 'Content-Type': 'image/gif', 'Cache-Control': OG_CACHE_CONTROL } });
        }
        const png = await sharp(input)
          .resize(128, 128, { fit: 'cover' })
          .png()
          .toBuffer();
        return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': OG_CACHE_CONTROL } });
      }
    } catch {
      // Fall through to the crest.
    }
  }
  return crestImage(name);
}

/** Re-encoded uploads, kept an hour: a clan's logo is drawn on every card of that clan. */
const OURS_TTL = 60 * 60_000;
const OURS_CAP = 200;
const oursCache = new Map<string, { at: number; value: Promise<string | null> }>();

/**
 * One of OUR uploaded images, re-encoded by sharp for a `next/og` card (which can't draw WebP, the
 * format uploads are stored in) and inlined as a data URL. Null on anything unexpected — the card is
 * then simply drawn without it.
 *
 * Cached by url and size for an hour. A re-upload gets a new url, so the cache never shows an old
 * logo for longer than the card it's on is cached anyway; a failure is not kept.
 */
/** Cover `size`, keeping the band `focusY` percent down the picture (and the middle across). First frame only. */
async function coverAt(sharp: (typeof import('sharp'))['default'], bytes: Buffer, size: { width: number; height: number }, focusY: number) {
  const meta = await sharp(bytes).metadata();
  const w = meta.width ?? size.width;
  const h = meta.pageHeight ?? meta.height ?? size.height;
  const k = Math.max(size.width / w, size.height / h);
  const rw = Math.max(size.width, Math.ceil(w * k));
  const rh = Math.max(size.height, Math.ceil(h * k));
  const y = Math.min(100, Math.max(0, focusY));
  return sharp(bytes)
    .resize(rw, rh)
    .extract({ left: Math.floor((rw - size.width) / 2), top: Math.round(((rh - size.height) * y) / 100), width: size.width, height: size.height });
}

export function ourImageAsDataUrl(
  url: string | null | undefined,
  size: { width: number; height: number },
  format: 'png' | 'jpeg' = 'jpeg',
  /** Which band of a tall crop shows, 0 (top) to 100 (bottom): a banner's own position. Left out: the middle. */
  focusY: number | null = null,
): Promise<string | null> {
  const target = url ? logoFetchUrl(url) : null;
  if (!target) return Promise.resolve(null);
  const key = `${format}|${size.width}x${size.height}|${focusY ?? ''}|${target.href}`;
  const hit = oursCache.get(key);
  if (hit && Date.now() - hit.at < OURS_TTL) return hit.value;

  const value = (async () => {
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
      if (!res.ok) return null;
      const { default: sharp } = await import('sharp');
      const bytes = Buffer.from(await res.arrayBuffer());
      const img = focusY == null ? sharp(bytes).resize(size.width, size.height, { fit: 'cover' }) : await coverAt(sharp, bytes, size, focusY);
      const buf = format === 'png' ? await img.png().toBuffer() : await img.jpeg({ quality: 82 }).toBuffer();
      return `data:image/${format};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  })();
  value.then((v) => {
    if (v === null) oursCache.delete(key);
  });
  if (oursCache.size >= OURS_CAP) {
    const oldest = oursCache.keys().next().value;
    if (oldest !== undefined) oursCache.delete(oldest);
  }
  oursCache.set(key, { at: Date.now(), value });
  return value;
}

