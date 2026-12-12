/**
 * One-off: re-scrubs clip replays stored before they were scrubbed at upload (lib/clipReplay
 * scrubClipReplay): the split private-message layer, private lines unless the owner's recording switch
 * shows them, chat kinds they switched off. Dry run by default (counts only); --write saves the changes.
 *
 * NOT RUN anywhere yet: ask Ahmed before running it against beta or production.
 *
 * Run:  npx tsx scripts/rescrub-clip-replays.mts [--write]
 */
import { readFileSync } from 'fs';
import { gzipSync } from 'node:zlib';

for (const envFile of ['.env', '.env.local']) {
  try {
    const content = readFileSync(envFile, 'utf-8');
    for (const line of content.split('\n')) {
      const match = line.match(/^([^#=]+)=["']?(.+?)["']?$/);
      if (match && !process.env[match[1].trim()]) process.env[match[1].trim()] = match[2];
    }
  } catch {}
}

// Import AFTER the env is loaded: @/db reads DATABASE_URL at module init.
const { and, eq, gt, isNotNull } = await import('drizzle-orm');
const { db } = await import('../src/db');
const { clipReplays, clips } = await import('../src/db/schema');
const { parseReplay, scrubClipReplay } = await import('../src/lib/clipReplay');

const write = process.argv.includes('--write');
let seen = 0;
let changed = 0;
let after = 0;
for (;;) {
  const rows = await db
    .select({ clipId: clipReplays.clipId, data: clipReplays.data, userId: clips.userId })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    .where(and(isNotNull(clipReplays.data), gt(clipReplays.clipId, after)))
    .orderBy(clipReplays.clipId)
    .limit(200);
  if (!rows.length) break;
  for (const r of rows) {
    after = r.clipId;
    seen++;
    const parsed = r.data ? parseReplay(r.data) : null;
    if (!parsed || !(await scrubClipReplay(parsed, r.userId))) continue;
    changed++;
    if (write) {
      const data = gzipSync(Buffer.from(JSON.stringify(parsed)));
      await db.update(clipReplays).set({ data, bytes: data.length }).where(eq(clipReplays.clipId, r.clipId));
    }
  }
}
console.log(`${seen} clip replays read, ${changed} ${write ? 'rescrubbed' : 'would change (dry run; --write to save)'}`);
process.exit(0);
