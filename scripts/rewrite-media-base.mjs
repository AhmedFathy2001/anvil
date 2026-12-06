// Move stored media URLs from one public base to another, everywhere they were saved.
//
// Uploads are stored as ABSOLUTE URLs (lib/storage), and several checks only accept media under the
// current S3_PUBLIC_BASE_URL (profile and space media, panel images, crests). So when the public
// base moves (e.g. the r2.dev address to media.anvilosrs.com behind Bunny), the rows have to move
// with it, in the same step as the env change. The objects themselves never move: only the host
// that serves them does.
//
// It looks at every text, varchar and jsonb column in the public schema, so a column added later is
// covered without editing this. A dry run (the default) prints what it would change; --apply writes,
// one column per transaction. Safe to run twice: the second run finds nothing.
//
// Usage: DATABASE_URL=... node scripts/rewrite-media-base.mjs <from-base> <to-base> [--apply]
//   e.g. node scripts/rewrite-media-base.mjs https://pub-xxxx.r2.dev https://media.anvilosrs.com --apply
import pg from 'pg';

const [from, to] = process.argv.slice(2).filter((a) => !a.startsWith('--')).map((s) => (s ?? '').replace(/\/+$/, ''));
const apply = process.argv.includes('--apply');
const isBase = (s) => /^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._~-]+)*$/i.test(s ?? '');
if (!isBase(from) || !isBase(to) || from === to) {
  console.error('Usage: node scripts/rewrite-media-base.mjs <from-base> <to-base> [--apply]  (both https://host[/path], different)');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

// Match the base followed by '/', so https://a.example never rewrites https://a.example.evil.
const needle = `${from}/`;
const like = `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const { rows: cols } = await client.query(`
  SELECT c.table_name, c.column_name, c.data_type
  FROM information_schema.columns c
  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
  WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    AND c.data_type IN ('text', 'character varying', 'jsonb')
  ORDER BY c.table_name, c.column_name`);

const q = (id) => `"${id.replace(/"/g, '""')}"`;
let total = 0;
for (const { table_name: t, column_name: c, data_type: type } of cols) {
  const asText = type === 'jsonb' ? `${q(c)}::text` : q(c);
  const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${q(t)} WHERE ${asText} LIKE $1`, [like]);
  const n = rows[0].n;
  if (!n) continue;
  total += n;
  console.log(`${apply ? 'rewriting' : 'would rewrite'} ${n} row(s) in ${t}.${c}`);
  if (!apply) continue;
  const set = type === 'jsonb' ? `replace(${q(c)}::text, $2, $3)::jsonb` : `replace(${q(c)}, $2, $3)`;
  await client.query('BEGIN');
  try {
    await client.query(`UPDATE ${q(t)} SET ${q(c)} = ${set} WHERE ${asText} LIKE $1`, [like, needle, `${to}/`]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`  failed on ${t}.${c}: ${err.message}`);
    process.exitCode = 1;
  }
}
console.log(total ? `${apply ? 'Rewrote' : 'Would rewrite'} ${total} row(s).` : 'Nothing to rewrite.');
await client.end();
