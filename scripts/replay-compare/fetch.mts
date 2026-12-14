/**
 * Pulls one recorded session's chunks from a database (read only) into out/<session>/:
 * chunks.json (decoded chunk replays, seq order) and session.json (its row).
 *
 *   npx tsx scripts/replay-compare/fetch.mts <sessionId> [--psql "<command that runs psql -At, SQL on stdin>"]
 *
 * Default psql command: REPLAY_COMPARE_PSQL, else beta's database over ssh. Only SELECTs are sent.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { decodeTape, tapeVersion } from "../../src/lib/reelTape.ts";
import { OUT } from "./paths.mts";

const args = process.argv.slice(2);
const sid = Number(args[0]);
if (!Number.isSafeInteger(sid) || sid <= 0) {
  console.error('usage: fetch.mts <sessionId> [--psql "<cmd>"]');
  process.exit(2);
}
const pi = args.indexOf("--psql");
const psqlCmd =
  (pi >= 0 ? args[pi + 1] : null) ??
  process.env.REPLAY_COMPARE_PSQL ??
  `ssh anvil "docker exec -i anvil-beta-postgres sh -c 'psql -U \\$POSTGRES_USER -d \\$POSTGRES_DB -At'"`;

function sql(q: string): string {
  if (!/^\s*select\b/i.test(q))
    throw new Error("read only: SELECT statements only");
  return execFileSync("sh", ["-c", psqlCmd], {
    input: q,
    maxBuffer: 1 << 30,
  }).toString();
}

const row = sql(
  `select id, started_at, last_ms, chunks, end_seq, raid from replay_sessions where id = ${sid};`,
).trim();
if (!row) throw new Error(`no session ${sid}`);
const [id, startedAt, lastMs, chunkCount, endSeq, raid] = row.split("|");
const session = {
  id: Number(id),
  startMs: Date.parse(startedAt.replace(" ", "T").replace(/\+00$/, "Z")),
  lastMs: Number(lastMs),
  chunks: Number(chunkCount),
  endSeq: endSeq === "" ? null : Number(endSeq),
  raid: raid || null,
};

const body = sql(
  `select seq || ':' || encode(data, 'base64') || '|' from replay_session_chunks where session_id = ${sid} and data is not null order by seq;`,
);
// Chunks moved to the private bucket (lib/replayTape, drizzle/0357) have no bytes in the row.
const inBucket = Number(
  sql(
    `select count(*) from replay_session_chunks where session_id = ${sid} and data is null;`,
  ).trim(),
);
if (inBucket > 0)
  console.warn(
    `session ${sid}: ${inBucket} chunk(s) live in the private bucket (data_key), not fetched here; load them as the owner through /api/replays/sessions/${sid}/chunks/<seq>`,
  );
const chunks = body
  .replace(/\s+/g, "")
  .split("|")
  .filter(Boolean)
  .map((r) => {
    const [seq, b64] = r.split(":");
    return {
      seq: Number(seq),
      // A v2 tape (lib/reelTape) as frames.
      replay: ((x: unknown) => decodeTape(tapeVersion(x), x))(JSON.parse(gunzipSync(Buffer.from(b64, "base64")).toString())) ?? { v: 1, frames: [] },
    };
  });

const dir = path.join(OUT, String(sid));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  path.join(dir, "session.json"),
  JSON.stringify(session, null, 1),
);
fs.writeFileSync(
  path.join(dir, "chunks.json"),
  JSON.stringify(chunks.map((c) => c.replay)),
);
const frames = chunks.reduce(
  (n, c) => n + (Array.isArray(c.replay.frames) ? c.replay.frames.length : 0),
  0,
);
console.log(
  `session ${sid}: ${chunks.length} chunks, ${frames} frames, ended ${session.endSeq != null} -> ${dir}`,
);
