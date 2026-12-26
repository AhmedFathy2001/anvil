// Object storage adapter — the single choke point for media (drop-proof screenshots,
// fee proofs, profile and space images). One backend: any S3-compatible store; Anvil runs on
// Cloudflare R2 (dev can point S3_ENDPOINT at MinIO). Call sites only see put()/del() and a
// public URL string.
//
// The Vercel Blob driver is gone: Anvil never runs on Vercel, and trusting `*.blob.vercel-storage.com`
// as "our media" let anyone host an image on their own Blob store and have it pass. If old rows ever
// turn out to point at a Blob store of ours, LEGACY_BLOB_HOST (that one exact host) keeps them valid.

import http from 'node:http';
import https from 'node:https';
import { AwsClient } from 'aws4fetch';
import { requireSecret } from './env';

export type StorageBody = Buffer | File;

export interface PutResult {
  /** Public URL the object is served from; persisted in the DB. */
  url: string;
}


// ─── S3 / R2 driver ──────────────────────────────────────────────────────────

interface S3Config {
  client: AwsClient;
  endpoint: string; // e.g. https://<account>.r2.cloudflarestorage.com (no trailing slash)
  bucket: string;
  publicBase: string; // e.g. https://media.anvil.gg (no trailing slash)
  keyPrefix: string; // optional per-clan prefix, e.g. "myclan" — no leading/trailing slash
}

let s3Cache: S3Config | null = null;

function s3Config(): S3Config {
  if (s3Cache) return s3Cache;
  const endpoint = requireSecret('S3_ENDPOINT', 'http://localhost:9000').replace(/\/+$/, '');
  const bucket = requireSecret('S3_BUCKET', 'anvil-dev');
  const accessKeyId = requireSecret('S3_ACCESS_KEY_ID', 'dev');
  const secretAccessKey = requireSecret('S3_SECRET_ACCESS_KEY', 'devsecret');
  const region = process.env.S3_REGION || 'auto';
  // Where objects are served from publicly. Defaults to the API endpoint/bucket (works for
  // dev/MinIO); in prod set S3_PUBLIC_BASE_URL to your media domain (R2 custom domain or r2.dev).
  const publicBase = (process.env.S3_PUBLIC_BASE_URL || `${endpoint}/${bucket}`).replace(/\/+$/, '');
  const keyPrefix = (process.env.S3_KEY_PREFIX || '').replace(/^\/+|\/+$/g, '');

  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3' });
  s3Cache = { client, endpoint, bucket, publicBase, keyPrefix };
  return s3Cache;
}

/**
 * A per-clan object key. On the shared platform one deployment serves every clan, so the single
 * S3_KEY_PREFIX env cannot separate one clan's media from another's — every new upload would land
 * under one prefix. Namespacing the key by clan slug (`c/<slug>/…`) restores that separation.
 *
 * Existing media is untouched and needs no migration: submissions store ABSOLUTE URLs, so objects
 * uploaded before this keep resolving exactly where they are. Only NEW keys gain the clan segment.
 * The env prefix, if set, still applies on top (deployment-level); on the merged app it is empty.
 */
export function clanMediaKey(clan: string | MediaTenant | null | undefined, key: string): string {
  const clean = key.replace(/^\/+/, '');
  const t = typeof clan === 'string' ? { slug: clan, kind: null } : clan;
  // A space gets its own `s/` folder: a clan and a space may share a slug, and one folder would mix
  // their files (and let one delete the other's).
  return t?.slug ? `${t.kind === 'creator' ? 's' : 'c'}/${t.slug}/${clean}` : clean;
}

/** A tenant for media purposes: its slug, and its kind when known (missing = clan). */
export type MediaTenant = { slug: string; kind?: string | null };

function prefixedKey(cfg: S3Config, key: string): string {
  const clean = key.replace(/^\/+/, '');
  return cfg.keyPrefix ? `${cfg.keyPrefix}/${clean}` : clean;
}

// Derive a safe stored content-type from the object key's extension. We deliberately never fall
// back to a File's client-declared `.type`: that MIME is attacker-controlled at upload time and a
// value like text/html or image/svg+xml would make the stored bytes execute when opened from the
// media host (stored XSS). Unknown extensions store as a non-executable octet-stream download.
const KEY_CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
  // Clip videos (lib/clipVideo): plays inline, never executes.
  mp4: 'video/mp4',
};
function contentTypeFromKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return KEY_CONTENT_TYPE[ext] ?? 'application/octet-stream';
}

/** Per-put options: a longer deadline for big objects, and a Cache-Control the media host serves. */
export interface PutOptions {
  timeoutMs?: number;
  cacheControl?: string;
  /** Another bucket on the same endpoint and credentials (clipsBucket); default the main media bucket. */
  bucket?: string;
}

async function s3Put(key: string, body: StorageBody, contentType?: string, opts: PutOptions = {}): Promise<PutResult> {
  const cfg = s3Config();
  const objectKey = prefixedKey(cfg, key);
  const target = `${cfg.endpoint}/${opts.bucket ?? cfg.bucket}/${objectKey}`;
  const ct = contentType ?? contentTypeFromKey(key);
  const bytes = body instanceof File ? Buffer.from(await body.arrayBuffer()) : Buffer.from(body);

  // Sign with aws4fetch, then send the PUT over node:http(s) — NOT global fetch. Next.js's patched
  // fetch doesn't reliably emit Content-Length for a binary body, so R2 rejects it with 411
  // MissingContentLength (plain-Node undici does emit it, which is why the migrate/CDN scripts
  // worked but the app route didn't). node:https lets us set Content-Length explicitly and is
  // immune to whatever the framework does to fetch. aws4fetch computes x-amz-content-sha256 from the
  // same bytes we send, so the signature stays valid.
  const signed = await cfg.client.sign(target, {
    method: 'PUT',
    body: bytes,
    headers: { ...(ct ? { 'content-type': ct } : {}), ...(opts.cacheControl ? { 'cache-control': opts.cacheControl } : {}) },
  });
  const headers: Record<string, string> = {};
  signed.headers.forEach((v, k) => { headers[k] = v; });
  headers['content-length'] = String(bytes.byteLength);

  const u = new URL(target);
  // R2 now and then hangs and then 500s (seen: ~40 s). Each try gives up after S3_PUT_TIMEOUT_MS, and a
  // 5xx, timeout or network error is tried once more; a 4xx is our fault and isn't.
  for (let attempt = 1; ; attempt++) {
    try {
      await putOnce(u, headers, bytes, objectKey, opts.timeoutMs ?? S3_PUT_TIMEOUT_MS);
      break;
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0;
      if (attempt >= 2 || (status >= 400 && status < 500)) throw err;
    }
  }
  return { url: `${cfg.publicBase}/${objectKey}` };
}

const S3_PUT_TIMEOUT_MS = 15_000;

function putOnce(u: URL, headers: Record<string, string>, bytes: Buffer, objectKey: string, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // The endpoint's own scheme and port: R2 is https on 443, a local MinIO is http on its own port.
    const plain = u.protocol === 'http:';
    const req = (plain ? http : https).request(
      { hostname: u.hostname, port: u.port ? Number(u.port) : plain ? 80 : 443, path: `${u.pathname}${u.search}`, method: 'PUT', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) resolve();
          else reject(Object.assign(new Error(`S3 put failed (${status}) for ${objectKey}: ${Buffer.concat(chunks).toString()}`), { status }));
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`S3 put timed out after ${timeoutMs / 1000}s for ${objectKey}`)));
    req.on('error', reject);
    req.end(bytes);
  });
}

/** Recover the object key from a stored public URL so we can address it for deletion. */
function s3KeyFromUrl(cfg: S3Config, url: string): string | null {
  let key: string | null = null;
  if (url.startsWith(`${cfg.publicBase}/`)) key = url.slice(cfg.publicBase.length + 1);
  // Fall back to the raw endpoint/bucket form in case publicBase was changed after upload.
  const raw = `${cfg.endpoint}/${cfg.bucket}/`;
  if (key == null && url.startsWith(raw)) key = url.slice(raw.length);
  if (key == null) return null;
  // Stored URLs can be client-supplied (a proof link), and the DELETE is signed with our bucket
  // credentials: `<base>/../other-bucket/x` would normalise to an object outside this bucket. A key
  // that climbs, or hides a climb behind encoding, is nothing of ours to delete.
  let decoded = key;
  try {
    decoded = decodeURIComponent(key);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex -- URL parsing drops tabs and newlines, so `.<tab>.` climbs too
  if (/[\x00-\x1f\x7f]/.test(key + decoded)) return null;
  if (decoded.split(/[\\/]/).some((seg) => seg === '..' || seg === '.') || decoded.startsWith('/')) return null;
  return key;
}

async function s3Del(urls: string[]): Promise<void> {
  const cfg = s3Config();
  await Promise.all(
    urls.map(async (url) => {
      const key = s3KeyFromUrl(cfg, url);
      if (!key) return; // foreign URL (e.g. a manually pasted image) — leave it alone
      // S3_DELETE_OWN_PREFIX_ONLY=1 is for a test site running on a copy of another site's data in the
      // same bucket: it holds that site's URLs and must never delete the originals. Off elsewhere, since a
      // live site also owns files from before its current prefix.
      const ownOnly = process.env.S3_DELETE_OWN_PREFIX_ONLY === '1';
      if (ownOnly && !cfg.keyPrefix) return;
      const folder = `${cfg.endpoint}/${cfg.bucket}/${ownOnly ? `${cfg.keyPrefix}/` : ''}`;
      // Judged on the parsed address, the one the request goes to: parsing resolves dots and drops tabs.
      const target = new URL(`${cfg.endpoint}/${cfg.bucket}/${key}`);
      if (!target.href.startsWith(new URL(folder).href)) return;
      await cfg.client.fetch(target.href, { method: 'DELETE' }).catch(() => {});
    }),
  );
}

async function s3Get(key: string, opts: GetOptions = {}): Promise<{ bytes: Buffer; contentType: string | null } | null> {
  const cfg = s3Config();
  const target = `${cfg.endpoint}/${opts.bucket ?? cfg.bucket}/${prefixedKey(cfg, key)}`;
  const signed = await cfg.client.sign(target, { method: 'GET' });
  const res = await fetch(signed.url, { headers: signed.headers, cache: 'no-store', signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`S3 get failed (${res.status}) for ${key}`);
  return { bytes: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') };
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Is a bucket configured (S3_BUCKET, or STORAGE_DRIVER=s3/r2)? Uploads always go to the S3/R2 store;
 * this only lets the asset cache keep its keyed reads on local disk in dev and tests with no bucket.
 */
export function s3Enabled(): boolean {
  const explicit = process.env.STORAGE_DRIVER?.toLowerCase();
  return !!process.env.S3_BUCKET || explicit === 's3' || explicit === 'r2';
}

/** Per-get options: another bucket on the same endpoint (clipsBucket), and a longer deadline. */
export interface GetOptions {
  bucket?: string;
  timeoutMs?: number;
}

/**
 * Read an object back by KEY from the S3 driver. Null when it does not exist; throws on any other
 * failure so a caller can tell "not cached yet" from "bucket unreachable". S3 only — see s3Enabled.
 * With `opts.bucket` it reads that bucket (a named private bucket is configured, so no s3Enabled check).
 */
export async function getObject(key: string, opts: GetOptions = {}): Promise<{ bytes: Buffer; contentType: string | null } | null> {
  if (!opts.bucket && !s3Enabled()) throw new Error('getObject needs the S3 storage driver');
  return s3Get(key, opts);
}

/**
 * Store an object and return its public URL. `key` is the object path (e.g.
 * `submissions/<uuid>.webp`); the active driver decides where the bytes land.
 */
export async function put(key: string, body: StorageBody, contentType?: string, opts?: PutOptions): Promise<PutResult> {
  const safeContentType = contentType ?? contentTypeFromKey(key);
  return s3Put(key, body, safeContentType, opts);
}

/**
 * A short-lived signed GET for a private object (clip videos and posters, lib/clipFeed): good for
 * `expiresSec` seconds from now, straight from the bucket's endpoint (no CDN copy to outlive it). The
 * Range header isn't signed, so a player can still seek. Ask only after the viewer's check.
 */
export async function presignedGet(key: string, expiresSec = 600, bucket?: string, opts?: { download?: string }): Promise<string> {
  const cfg = s3Config();
  const target = new URL(`${cfg.endpoint}/${bucket ?? cfg.bucket}/${prefixedKey(cfg, key)}`);
  target.searchParams.set('X-Amz-Expires', String(Math.max(1, Math.min(604_800, Math.round(expiresSec)))));
  // A download link: the store answers with Content-Disposition: attachment under this (filename-safe) name.
  if (opts?.download) target.searchParams.set('response-content-disposition', `attachment; filename="${opts.download.replace(/[^\w.-]+/g, '_').slice(0, 100)}"`);
  const signed = await cfg.client.sign(target.toString(), { method: 'GET', aws: { signQuery: true } });
  return signed.url;
}

/**
 * Delete objects by KEY (as given to put) from `bucket`, default the main one. Best effort, like del.
 * Keys must be ones we made (lib/clipStorageRules clipObjectKeys): no climbing out of the bucket.
 */
export async function delKeys(keys: string[], bucket?: string): Promise<void> {
  const cfg = s3Config();
  await Promise.all(
    keys
      .filter((k) => k && !k.split('/').some((seg) => seg === '..' || seg === '.') && !k.startsWith('/'))
      .map((k) => cfg.client.fetch(`${cfg.endpoint}/${bucket ?? cfg.bucket}/${prefixedKey(cfg, k)}`, { method: 'DELETE' }).catch(() => undefined)),
  );
}

let clipsBucketWarned = false;

/**
 * The PRIVATE bucket clip videos and posters live in (S3_CLIPS_BUCKET, same endpoint and credentials,
 * no public domain): they are only ever served by short-lived signed links after the viewer's check,
 * so a link once seen can't be turned into a lasting public URL. Unset: in production (prod and beta)
 * null, and clip videos aren't kept (Discord posting goes on as before); in dev the main bucket, with
 * one warning.
 */
export function clipsBucket(): string | null {
  const b = process.env.S3_CLIPS_BUCKET?.trim();
  if (b) return b;
  if (process.env.NODE_ENV === 'production') return null;
  if (!clipsBucketWarned) {
    clipsBucketWarned = true;
    console.warn('[storage] S3_CLIPS_BUCKET is not set: clip videos go to the main (public) bucket. Dev only.');
  }
  return s3Config().bucket;
}

/** The public URL an object stored under `key` (by put) is served from. */
export function objectUrl(key: string): string {
  const cfg = s3Config();
  return `${cfg.publicBase}/${prefixedKey(cfg, key)}`;
}

/**
 * Is this URL one we serve media from? Used to reject arbitrary/phishy image hosts on submission.
 * Accepts the configured S3/R2 public base, and LEGACY_BLOB_HOST (one exact host, unset by default)
 * should old rows ever need a former store kept valid. Never a whole provider's domain.
 * Only S3_PUBLIC_BASE_URL counts: a local store must set it too (the endpoint/bucket default that
 * uploads fall back to is NOT accepted here).
 */
export function isManagedMediaUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const legacy = process.env.LEGACY_BLOB_HOST?.trim().toLowerCase();
  if (u.protocol === 'https:' && legacy && u.hostname === legacy) return true;
  const base = process.env.S3_PUBLIC_BASE_URL;
  if (base) {
    try {
      const b = new URL(base);
      // https always; plain http only when the configured media base is itself http (a local
      // MinIO at http://127.0.0.1:9000/<bucket>). An https base never accepts an http link.
      if (u.host === b.host && (u.protocol === 'https:' || u.protocol === b.protocol)) return true;
    } catch {
      /* ignore a malformed base */
    }
  }
  return false;
}

/**
 * A proof link for one of THIS clan's money records: our media host, under this clan's own prefix.
 *
 * isManagedMediaUrl alone is not enough here. These records delete their proof when it is replaced
 * or reset, and a proof is a URL the client sends — so "any of our media" let a member point a
 * record at another clan's image and have the server delete it. Money proofs are uploaded and filed
 * from the same clan address, so the upload already lives under `c/<slug>/`; require it.
 */
export function isClanMediaUrl(raw: string, clan: string | MediaTenant): boolean {
  const t = typeof clan === 'string' ? { slug: clan, kind: null } : clan;
  // A space owns `s/<slug>/` plus the `c/<slug>/` its uploads used before spaces had a namespace;
  // a clan owns only `c/<slug>/`, so it can never reach a space's files.
  const folders = t.kind === 'creator' ? ['s', 'c'] : ['c'];
  if (!isManagedMediaUrl(raw)) return false;
  let segs: string[];
  try {
    segs = decodeURIComponent(new URL(raw).pathname).split('/');
  } catch {
    return false;
  }
  if (segs.some((seg) => seg === '..' || seg === '.')) return false;
  for (let i = 0; i < segs.length - 1; i++) {
    if (folders.includes(segs[i]) && segs[i + 1] === t.slug) return true;
  }
  return false;
}

/** Best-effort delete of one or more previously stored objects, addressed by public URL. */
export async function del(urls: string | string[]): Promise<void> {
  const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
  if (list.length === 0) return;
  return s3Del(list);
}
