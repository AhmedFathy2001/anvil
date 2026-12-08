/** Cache containers made browser-ready, shared by the cache scripts (fetch.ts, fetch-interfaces.ts). */
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { Xtea } from '../../src/lib/replay3d/rs/crypto/Xtea';
import { ByteBuffer } from '../../src/lib/replay3d/rs/io/ByteBuffer';

const require = createRequire(import.meta.url);
const Bunzip = require('seek-bzip') as { decode(input: Buffer, output?: Buffer): Buffer };

export /** A container made browser-ready: decrypted if a key is given, bzip2 re-encoded as gzip, version trailer dropped. */
function normaliseContainer(data: Buffer, key?: number[]): Buffer {
  if (data.length < 5) return data;
  const type = data[0];
  const size = data.readUInt32BE(1);
  if (key && Xtea.isValidKey(key)) {
    const copy = new Int8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
    const buf = new ByteBuffer(copy);
    Xtea.decrypt(buf, 5, 5 + (type === 0 ? 0 : 4) + size, key);
    data = Buffer.from(copy.buffer);
  }
  if (type === 0) return data.subarray(0, 5 + size);
  if (type === 2) return data.subarray(0, 9 + size);
  if (type !== 1) throw new Error(`unknown container compression ${type}`);
  const rawSize = data.readUInt32BE(5);
  const bz = Buffer.concat([Buffer.from('BZh1'), data.subarray(9, 9 + size)]);
  const raw = Bunzip.decode(bz, Buffer.alloc(rawSize));
  if (raw.length !== rawSize) throw new Error(`bzip2 size mismatch: ${raw.length} != ${rawSize}`);
  const gz = gzipSync(raw, { level: 9 });
  const head = Buffer.alloc(9);
  head[0] = 2;
  head.writeUInt32BE(gz.length, 1);
  head.writeUInt32BE(rawSize, 5);
  return Buffer.concat([head, gz]);
}
