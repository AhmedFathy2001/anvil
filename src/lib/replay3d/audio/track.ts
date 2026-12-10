/**
 * Music tracks (cache index 6): the game stores each song as a MIDI file packed column-wise (opcodes,
 * then every note number, every velocity, every controller value, each in its own run, delta
 * coded). `trackToMidi` unpacks one into a standard MIDI file (SMF), and `parseMidi` reads an SMF
 * into timed events.
 *
 * The unpacking is adapted from RuneLite's TrackLoader (BSD-2-Clause, Copyright (c) 2017, Adam;
 * see THIRD_PARTY_NOTICES.md). Pure.
 */
import { AudioDataError, Reader } from './reader';

/** A track's SMF may not grow past this (the biggest in the cache are well under 200 KB). */
export const TRACK_MAX_BYTES = 2 * 1024 * 1024;

const JAG = { NOTE_ON: 0, NOTE_OFF: 1, CONTROL: 2, PITCH: 3, CHANNEL_PRESSURE: 4, POLY_PRESSURE: 5, PROGRAM: 6, END: 7, TEMPO: 23 } as const;

/** Controllers whose values have their own column. */
const CC = { BANK: 0, MOD: 1, VOLUME: 7, PAN: 10, BANK2: 32, MOD2: 33, VOLUME2: 39, PAN2: 42, NRPN_LSB: 98, NRPN_MSB: 99, RPN_LSB: 100, RPN_MSB: 101 } as const;
/** Controllers that carry a command, not a level (damper, portamento, all sound off, reset, all notes off). */
const COMMANDS = new Set([64, 65, 120, 121, 123]);

/** A growable byte writer for the SMF. */
class Out {
  buf = new Uint8Array(1024);
  pos = 0;
  private room(n: number) {
    if (this.pos + n <= this.buf.length) return;
    if (this.pos + n > TRACK_MAX_BYTES) throw new AudioDataError('track too large');
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const b = new Uint8Array(Math.min(size, TRACK_MAX_BYTES));
    b.set(this.buf.subarray(0, this.pos));
    this.buf = b;
  }
  u8(v: number) {
    this.room(1);
    this.buf[this.pos++] = v & 255;
  }
  u16(v: number) {
    this.u8(v >> 8);
    this.u8(v);
  }
  u32(v: number) {
    this.u16(v >>> 16);
    this.u16(v);
  }
  varInt(v: number) {
    v >>>= 0;
    if (v & 0xffe00000) this.u8((v >>> 21) | 0x80);
    if (v & 0xffffc000) this.u8((v >>> 14) | 0x80);
    if (v & 0xffffff80) this.u8((v >>> 7) | 0x80);
    this.u8(v & 0x7f);
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

/** Unpacks one index 6 file into a standard MIDI file. Throws AudioDataError on bad data. */
export function trackToMidi(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 3) throw new AudioDataError('track too short');
  const s = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const r = new Reader(bytes);
  r.seek(bytes.length - 3);
  const tracks = r.u8();
  const division = r.u16();
  if (tracks === 0 || tracks > 64) throw new AudioDataError(`track count ${tracks}`);
  r.seek(0);
  let tempo = 0;
  let control = 0;
  let noteOn = 0;
  let noteOff = 0;
  let pitch = 0;
  let chanPressure = 0;
  let polyPressure = 0;
  let program = 0;
  for (let t = 0; t < tracks; t++) {
    for (;;) {
      const op = r.u8();
      if (op === JAG.END) break;
      if (op === JAG.TEMPO) tempo++;
      else {
        const o = op & 15;
        if (o === JAG.NOTE_ON) noteOn++;
        else if (o === JAG.NOTE_OFF) noteOff++;
        else if (o === JAG.CONTROL) control++;
        else if (o === JAG.PITCH) pitch++;
        else if (o === JAG.CHANNEL_PRESSURE) chanPressure++;
        else if (o === JAG.POLY_PRESSURE) polyPressure++;
        else if (o === JAG.PROGRAM) program++;
        else throw new AudioDataError(`unknown track opcode ${op}`);
      }
    }
  }
  const opcodesEnd = r.pos;
  const events = tracks + tempo + control + noteOn + noteOff + pitch + chanPressure + polyPressure + program;
  for (let i = 0; i < events; i++) r.varInt();
  let controllerIndex = r.pos;
  let mod = 0;
  let mod2 = 0;
  let vol = 0;
  let vol2 = 0;
  let pan = 0;
  let pan2 = 0;
  let nrpnMsb = 0;
  let nrpnLsb = 0;
  let rpnMsb = 0;
  let rpnLsb = 0;
  let commands = 0;
  let other = 0;
  let cn = 0;
  for (let i = 0; i < control; i++) {
    cn = (cn + r.u8()) & 127;
    if (cn === CC.BANK || cn === CC.BANK2) program++;
    else if (cn === CC.MOD) mod++;
    else if (cn === CC.MOD2) mod2++;
    else if (cn === CC.VOLUME) vol++;
    else if (cn === CC.VOLUME2) vol2++;
    else if (cn === CC.PAN) pan++;
    else if (cn === CC.PAN2) pan2++;
    else if (cn === CC.NRPN_MSB) nrpnMsb++;
    else if (cn === CC.NRPN_LSB) nrpnLsb++;
    else if (cn === CC.RPN_MSB) rpnMsb++;
    else if (cn === CC.RPN_LSB) rpnLsb++;
    else if (!COMMANDS.has(cn)) other++;
    else commands++;
  }
  const at = () => r.pos;
  let commandsAt = at();
  r.skip(commands);
  let polyAt = at();
  r.skip(polyPressure);
  let chanAt = at();
  r.skip(chanPressure);
  let pitchHighAt = at();
  r.skip(pitch);
  let modAt = at();
  r.skip(mod);
  let volAt = at();
  r.skip(vol);
  let panAt = at();
  r.skip(pan);
  let notesAt = at();
  r.skip(noteOn + noteOff + polyPressure);
  let velOnAt = at();
  r.skip(noteOn);
  let otherAt = at();
  r.skip(other);
  let velOffAt = at();
  r.skip(noteOff);
  let mod2At = at();
  r.skip(mod2);
  let vol2At = at();
  r.skip(vol2);
  let pan2At = at();
  r.skip(pan2);
  let programAt = at();
  r.skip(program);
  let pitchLowAt = at();
  r.skip(pitch);
  let nrpnMsbAt = at();
  r.skip(nrpnMsb);
  let nrpnLsbAt = at();
  r.skip(nrpnLsb);
  let rpnMsbAt = at();
  r.skip(rpnMsb);
  let rpnLsbAt = at();
  r.skip(rpnLsb);
  let tempoAt = at();
  r.skip(tempo * 3);

  const byteAt = (i: number) => {
    if (i < 0 || i >= s.length) throw new AudioDataError('track column out of range');
    return s[i];
  };
  const out = new Out();
  out.u32(0x4d546864); // MThd
  out.u32(6);
  out.u16(tracks > 1 ? 1 : 0);
  out.u16(tracks);
  out.u16(division);
  r.seek(opcodesEnd);
  let opAt = 0;
  let channel = 0;
  let note = 0;
  let velOn = 0;
  let velOff = 0;
  let wheel = 0;
  let chanP = 0;
  let polyP = 0;
  const ccValue = new Int32Array(128);
  cn = 0;
  for (let t = 0; t < tracks; t++) {
    out.u32(0x4d54726b); // MTrk
    const lenAt = out.pos;
    out.u32(0);
    const start = out.pos;
    let prev = -1;
    for (;;) {
      out.varInt(r.varInt());
      const status = byteAt(opAt++) & 255;
      const fresh = status !== prev;
      prev = status & 15;
      if (status === JAG.END) {
        out.u8(0xff);
        out.u8(0x2f);
        out.u8(0);
        const len = out.pos - start;
        out.buf[lenAt] = len >>> 24;
        out.buf[lenAt + 1] = len >>> 16;
        out.buf[lenAt + 2] = len >>> 8;
        out.buf[lenAt + 3] = len;
        break;
      }
      if (status === JAG.TEMPO) {
        out.u8(0xff);
        out.u8(0x51);
        out.u8(3);
        out.u8(byteAt(tempoAt++));
        out.u8(byteAt(tempoAt++));
        out.u8(byteAt(tempoAt++));
        continue;
      }
      channel ^= status >> 4;
      const o = status & 15;
      if (o === JAG.NOTE_ON) {
        if (fresh) out.u8(0x90 + channel);
        note += byteAt(notesAt++);
        velOn += byteAt(velOnAt++);
        out.u8(note & 127);
        out.u8(velOn & 127);
      } else if (o === JAG.NOTE_OFF) {
        if (fresh) out.u8(0x80 + channel);
        note += byteAt(notesAt++);
        velOff += byteAt(velOffAt++);
        out.u8(note & 127);
        out.u8(velOff & 127);
      } else if (o === JAG.CONTROL) {
        if (fresh) out.u8(0xb0 + channel);
        cn = (cn + byteAt(controllerIndex++)) & 127;
        out.u8(cn);
        let v: number;
        if (cn === CC.BANK || cn === CC.BANK2) v = byteAt(programAt++);
        else if (cn === CC.MOD) v = byteAt(modAt++);
        else if (cn === CC.MOD2) v = byteAt(mod2At++);
        else if (cn === CC.VOLUME) v = byteAt(volAt++);
        else if (cn === CC.VOLUME2) v = byteAt(vol2At++);
        else if (cn === CC.PAN) v = byteAt(panAt++);
        else if (cn === CC.PAN2) v = byteAt(pan2At++);
        else if (cn === CC.NRPN_MSB) v = byteAt(nrpnMsbAt++);
        else if (cn === CC.NRPN_LSB) v = byteAt(nrpnLsbAt++);
        else if (cn === CC.RPN_MSB) v = byteAt(rpnMsbAt++);
        else if (cn === CC.RPN_LSB) v = byteAt(rpnLsbAt++);
        else if (!COMMANDS.has(cn)) v = byteAt(otherAt++);
        else v = byteAt(commandsAt++);
        ccValue[cn] += v;
        out.u8(ccValue[cn] & 127);
      } else if (o === JAG.PITCH) {
        if (fresh) out.u8(0xe0 + channel);
        wheel += byteAt(pitchLowAt++);
        wheel += byteAt(pitchHighAt++) << 7;
        out.u8(wheel & 127);
        out.u8((wheel >> 7) & 127);
      } else if (o === JAG.CHANNEL_PRESSURE) {
        if (fresh) out.u8(0xd0 + channel);
        chanP += byteAt(chanAt++);
        out.u8(chanP & 127);
      } else if (o === JAG.POLY_PRESSURE) {
        if (fresh) out.u8(0xa0 + channel);
        note += byteAt(notesAt++);
        polyP += byteAt(polyAt++);
        out.u8(note & 127);
        out.u8(polyP & 127);
      } else if (o === JAG.PROGRAM) {
        if (fresh) out.u8(0xc0 + channel);
        out.u8(byteAt(programAt++));
      } else throw new AudioDataError(`unknown track opcode ${status}`);
    }
  }
  return out.bytes();
}

// ── Standard MIDI file reading ───────────────────────────────────────────────────────────────────

export type MidiEvent =
  | { t: number; kind: 'on'; ch: number; note: number; vel: number }
  | { t: number; kind: 'off'; ch: number; note: number }
  | { t: number; kind: 'cc'; ch: number; cc: number; value: number }
  | { t: number; kind: 'program'; ch: number; program: number }
  | { t: number; kind: 'bend'; ch: number; value: number };

export interface MidiSong {
  /** Every event, in time order (seconds from the start). */
  events: MidiEvent[];
  /** Seconds to the last event. */
  duration: number;
}

/** Most events read from one song; past this the rest is dropped. */
export const MIDI_MAX_EVENTS = 200_000;
/** Longest song kept, seconds. */
export const MIDI_MAX_SECONDS = 15 * 60;

/** Reads an SMF (format 0 or 1, ticks-per-quarter division) into timed events, tempo changes applied. */
export function parseMidi(bytes: Uint8Array): MidiSong {
  const r = new Reader(bytes);
  if (r.i32() !== 0x4d546864) throw new AudioDataError('not a MIDI file');
  const hlen = r.i32();
  const format = r.u16();
  const ntracks = r.u16();
  const division = r.u16();
  r.skip(Math.max(0, hlen - 6));
  if (format > 1) throw new AudioDataError(`MIDI format ${format}`);
  if (division & 0x8000 || division === 0) throw new AudioDataError('SMPTE timing not supported');
  type Untimed = MidiEvent extends infer E ? (E extends MidiEvent ? Omit<E, 't'> : never) : never;
  type Raw = { tick: number; order: number; ev: Untimed | { kind: 'tempo'; usPerQuarter: number } };
  const raws: Raw[] = [];
  let order = 0;
  for (let t = 0; t < ntracks; t++) {
    if (r.i32() !== 0x4d54726b) throw new AudioDataError('bad MIDI track');
    const len = r.i32();
    const end = r.pos + len;
    if (len < 0 || end > bytes.length) throw new AudioDataError('MIDI track runs past the end');
    let tick = 0;
    let running = 0;
    while (r.pos < end) {
      tick += r.varInt();
      let status = r.peek();
      if (status & 0x80) r.skip(1);
      else status = running;
      if (status === 0xff) {
        const type = r.u8();
        const mlen = r.varInt();
        if (type === 0x51 && mlen === 3) {
          const us = (r.u8() << 16) | (r.u8() << 8) | r.u8();
          raws.push({ tick, order: order++, ev: { kind: 'tempo', usPerQuarter: us } });
        } else r.skip(mlen);
        if (type === 0x2f) break;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        r.skip(r.varInt());
        continue;
      }
      if (!(status & 0x80)) throw new AudioDataError('MIDI data without a status');
      running = status;
      const ch = status & 15;
      const hi = status & 0xf0;
      if (raws.length >= MIDI_MAX_EVENTS) {
        r.seek(end);
        break;
      }
      if (hi === 0x90) {
        const note = r.u8() & 127;
        const vel = r.u8() & 127;
        raws.push({ tick, order: order++, ev: vel ? { kind: 'on', ch, note, vel } : { kind: 'off', ch, note } });
      } else if (hi === 0x80) {
        const note = r.u8() & 127;
        r.u8();
        raws.push({ tick, order: order++, ev: { kind: 'off', ch, note } });
      } else if (hi === 0xb0) {
        const cc = r.u8() & 127;
        raws.push({ tick, order: order++, ev: { kind: 'cc', ch, cc, value: r.u8() & 127 } });
      } else if (hi === 0xc0) raws.push({ tick, order: order++, ev: { kind: 'program', ch, program: r.u8() & 127 } });
      else if (hi === 0xe0) {
        const lo = r.u8() & 127;
        raws.push({ tick, order: order++, ev: { kind: 'bend', ch, value: (((r.u8() & 127) << 7) | lo) - 8192 } });
      } else if (hi === 0xa0) r.skip(2);
      else if (hi === 0xd0) r.skip(1);
    }
    r.seek(end);
  }
  raws.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const events: MidiEvent[] = [];
  let usPerQuarter = 500_000;
  let lastTick = 0;
  let seconds = 0;
  for (const raw of raws) {
    seconds += ((raw.tick - lastTick) * usPerQuarter) / division / 1e6;
    lastTick = raw.tick;
    if (seconds > MIDI_MAX_SECONDS) break;
    if (raw.ev.kind === 'tempo') {
      if (raw.ev.usPerQuarter > 0) usPerQuarter = raw.ev.usPerQuarter;
      continue;
    }
    events.push({ ...raw.ev, t: seconds } as MidiEvent);
  }
  return { events, duration: events.length ? events[events.length - 1].t : 0 };
}
