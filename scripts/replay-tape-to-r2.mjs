// Moves recorded session tape out of Postgres into the private clips bucket (lib/replayTape,
// drizzle/0357). For each replay_session_chunks row that still holds its bytes in `data`: write them
// to the bucket at the key lib/replaySessionRules tapeKey gives (replays/<user>/<client key>/<seq>.gz),
// read the object back and compare, then set data_key and empty `data` in one UPDATE that only
// matches a row still holding its bytes. A row deleted meanwhile has its new object deleted again.
//
// Resumable and safe to re-run: a moved row no longer matches, and a key is the same for the same
// chunk, so a run stopped halfway just writes that one object again. A row that fails is skipped for
// the rest of the run (logged) and picked up by the next run.
//
// Dry run by default (counts and the first keys it would write); --apply writes.
//
// Plain ESM with runtime deps only (pg, aws4fetch), like migrate.mjs: the site image ships neither tsx
// nor devDependencies. Reads DATABASE_URL and the S3_* settings the site uses; REFUSES to run without
// S3_CLIPS_BUCKET, so tape can never land in the public media bucket.
//
//   node scripts/replay-tape-to-r2.mjs                       # dry run
//   node scripts/replay-tape-to-r2.mjs --apply [--batch=200] [--limit=N] [--concurrency=4]
//
// In a site container:
//   docker cp scripts/replay-tape-to-r2.mjs <container>:/app/scripts/replay-tape-to-r2.mjs
//   docker exec <container> node /app/scripts/replay-tape-to-r2.mjs [--apply]

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { AwsClient } from 'aws4fetch';

for (const envFile of ['.env', '.env.local']) {
  try {
    for (const line of readFileSync(envFile, 'utf-8').split('\n')) {
      const m = line.match(/^([^#=]+)=["']?(.+?)["']?$/);
      if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2];
    }
  } catch {}
}

const arg = (name, dflt) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? Number(a.split('=')[1]) : dflt;
};
const APPLY = process.argv.includes('--apply');
const BATCH = arg('batch', 200);
const LIMIT = arg('limit', Infinity);
const CONCURRENCY = Math.max(1, Math.min(16, arg('concurrency', 4)));

const need = (k) => {
  const v = process.env[k]?.trim();
  if (!v) {
    console.error(`${k} is not set`);
    process.exit(2);
  }
  return v;
};
const DATABASE_URL = need('DATABASE_URL');
const BUCKET = need('S3_CLIPS_BUCKET'); // the PRIVATE bucket; never the public media one
const ENDPOINT = need('S3_ENDPOINT').replace(/\/+$/, '');
const PREFIX = (process.env.S3_KEY_PREFIX || '').replace(/^\/+|\/+$/g, '');
const s3 = new AwsClient({
  accessKeyId: need('S3_ACCESS_KEY_ID'),
  secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
  region: process.env.S3_REGION || 'auto',
  service: 's3',
});
if (BUCKET === process.env.S3_BUCKET) {
  console.error('S3_CLIPS_BUCKET is the public media bucket (S3_BUCKET): refusing.');
  process.exit(2);
}

/** Same as lib/replaySessionRules tapeKey. */
const tapeKey = (userId, clientKey, seq) => `replays/${userId}/${clientKey}/${seq}.gz`;
const url = (key) => `${ENDPOINT}/${BUCKET}/${PREFIX ? `${PREFIX}/` : ''}${key}`;

async function s3Put(key, bytes) {
  const res = await s3.fetch(url(key), {
    method: 'PUT',
    body: bytes,
    headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, no-store', 'content-length': String(bytes.length) },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`put ${key}: ${res.status} ${await res.text()}`);
}
async function s3Get(key) {
  const res = await s3.fetch(url(key), { method: 'GET', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`get ${key}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
async function s3Del(key) {
  await s3.fetch(url(key), { method: 'DELETE', signal: AbortSignal.timeout(30_000) }).catch(() => undefined);
}
const sha = (b) => createHash('sha256').update(b).digest('hex');

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });

const [{ rows: n, bytes: total }] = (
  await pool.query(`select count(*)::int as rows, coalesce(sum(octet_length(data)), 0)::bigint as bytes from replay_session_chunks where data is not null and data_key is null`)
).rows;
console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: ${n} chunk(s), ${(Number(total) / 1048576).toFixed(1)} MB still in Postgres -> bucket ${BUCKET}${PREFIX ? ` (prefix ${PREFIX})` : ''}`);

if (!APPLY) {
  const { rows } = await pool.query(
    `select c.session_id, c.seq, s.user_id, s.client_key, octet_length(c.data) as len, c.bytes
       from replay_session_chunks c join replay_sessions s on s.id = c.session_id
      where c.data is not null and c.data_key is null order by c.session_id, c.seq limit 10`,
  );
  for (const r of rows) console.log(`  would write ${tapeKey(r.user_id, r.client_key, r.seq)} (${r.len} bytes${Number(r.len) !== r.bytes ? `, row says ${r.bytes}` : ''})`);
  const { rows: odd } = await pool.query(`select count(*)::int as n from replay_session_chunks where data is not null and octet_length(data) <> bytes`);
  if (odd[0].n) console.log(`  note: ${odd[0].n} row(s) whose bytes column differs from the stored length (left as is)`);
  await pool.end();
  process.exit(0);
}

let moved = 0;
let movedBytes = 0;
let failed = 0;
let gone = 0;
// Keyset cursor: a row that fails is passed over for the rest of this run, never retried in a loop.
let after = { session: 0, seq: -1 };

while (moved + failed + gone < LIMIT) {
  const { rows } = await pool.query(
    `select c.session_id, c.seq, s.user_id, s.client_key, c.data
       from replay_session_chunks c join replay_sessions s on s.id = c.session_id
      where c.data is not null and c.data_key is null and (c.session_id, c.seq) > ($1, $2)
      order by c.session_id, c.seq limit $3`,
    [after.session, after.seq, Math.min(BATCH, LIMIT - moved - failed - gone)],
  );
  if (rows.length === 0) break;
  after = { session: rows[rows.length - 1].session_id, seq: rows[rows.length - 1].seq };

  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, rows.length) }, async () => {
      while (i < rows.length) {
        const r = rows[i++];
        const key = tapeKey(r.user_id, Number(r.client_key), r.seq);
        try {
          await s3Put(key, r.data);
          const back = await s3Get(key);
          if (sha(back) !== sha(r.data)) throw new Error(`read-back mismatch for ${key}`);
          const upd = await pool.query(
            `update replay_session_chunks set data_key = $1, data = null
              where session_id = $2 and seq = $3 and data is not null and data_key is null`,
            [key, r.session_id, r.seq],
          );
          if (upd.rowCount === 1) {
            moved++;
            movedBytes += r.data.length;
          } else {
            // Deleted (or moved by someone else) meanwhile: ours is spare unless the row names it.
            const { rows: now } = await pool.query(`select data_key from replay_session_chunks where session_id = $1 and seq = $2`, [r.session_id, r.seq]);
            if (now[0]?.data_key !== key) await s3Del(key);
            gone++;
          }
        } catch (err) {
          failed++;
          console.error(`  failed session ${r.session_id} seq ${r.seq}: ${err.message}`);
        }
      }
    }),
  );
  console.log(`  ... ${moved} moved (${(movedBytes / 1048576).toFixed(1)} MB), ${gone} gone meanwhile, ${failed} failed; at session ${after.session} seq ${after.seq}`);
}

console.log(`done: ${moved} moved (${(movedBytes / 1048576).toFixed(1)} MB), ${gone} gone meanwhile, ${failed} failed${failed ? ' (run again to retry them)' : ''}`);
console.log('Postgres frees the space for reuse on its own (autovacuum); the file shrinks only after VACUUM FULL, which is not run here.');
await pool.end();
