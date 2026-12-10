/**
 * A bounds-checked big-endian reader for the audio decoders. Reading past the end throws
 * AudioDataError, so a truncated or hostile group fails cleanly instead of yielding garbage.
 */
export class AudioDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioDataError';
  }
}

export class Reader {
  pos = 0;
  constructor(readonly data: Uint8Array) {}

  get length(): number {
    return this.data.length;
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.data.length) throw new AudioDataError(`read past the end (${this.pos}+${n} of ${this.data.length})`);
  }

  u8(): number {
    this.need(1);
    return this.data[this.pos++];
  }

  /** Signed byte. */
  s8(): number {
    return (this.u8() << 24) >> 24;
  }

  peek(): number {
    this.need(1);
    return this.data[this.pos];
  }

  u16(): number {
    this.need(2);
    const v = (this.data[this.pos] << 8) | this.data[this.pos + 1];
    this.pos += 2;
    return v;
  }

  /** Signed 32-bit. */
  i32(): number {
    this.need(4);
    const d = this.data;
    const p = this.pos;
    this.pos += 4;
    return (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3];
  }

  /** One byte below 128, else two bytes minus 0x8000 (0..32767). */
  uSmart(): number {
    return this.peek() < 128 ? this.u8() : this.u16() - 0x8000;
  }

  /** One byte minus 64 below 128, else two bytes minus 0xC000 (-16384..16383). */
  sSmart(): number {
    return this.peek() < 128 ? this.u8() - 64 : this.u16() - 0xc000;
  }

  /** The MIDI-style variable-length int (7 bits a byte, high bit set on all but the last). */
  varInt(): number {
    let b = this.s8();
    let v = 0;
    let guard = 0;
    while (b < 0) {
      if (++guard > 4) throw new AudioDataError('variable-length int too long');
      v = (v | (b & 127)) << 7;
      b = this.s8();
    }
    return v | b;
  }

  skip(n: number): void {
    this.need(n);
    this.pos += n;
  }

  seek(p: number): void {
    if (p < 0 || p > this.data.length) throw new AudioDataError(`seek out of range (${p} of ${this.data.length})`);
    this.pos = p;
  }
}
