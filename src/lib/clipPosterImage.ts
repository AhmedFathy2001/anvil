/**
 * A clip's poster, re-encoded (lib/clipPoster keeps it). No database: tests run it as it is.
 */
import sharp from 'sharp';

import { looksLikeJpeg, POSTER_MAX_BYTES, POSTER_MAX_INPUT_PIXELS, POSTER_WIDTH } from './clipPosterRules.ts';

/**
 * The upload, decoded as a JPEG only (pixel-capped), turned upright, scaled to POSTER_WIDTH at most and
 * encoded again with no metadata. Null when it isn't a JPEG or can't be brought under POSTER_MAX_BYTES.
 */
export async function reencodePoster(input: Buffer): Promise<Buffer | null> {
  if (!looksLikeJpeg(input)) return null;
  try {
    const img = sharp(input, { limitInputPixels: POSTER_MAX_INPUT_PIXELS, failOn: 'error', sequentialRead: true });
    const meta = await img.metadata();
    if (meta.format !== 'jpeg' || !meta.width || !meta.height) return null;
    for (const quality of [78, 62, 48]) {
      const out = await sharp(input, { limitInputPixels: POSTER_MAX_INPUT_PIXELS, failOn: 'error' })
        .resize({ width: POSTER_WIDTH, height: POSTER_WIDTH, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.byteLength <= POSTER_MAX_BYTES) return out;
    }
    return null;
  } catch {
    return null;
  }
}
