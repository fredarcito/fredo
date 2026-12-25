// Opus packets as an .ogg file, which any player opens (RFC 3533 and 7845). The packets come
// as the board writes them: 60 ms each, mono, after its length in two bytes.

const PACKET_MS = 60, SAMPLES = 48 * PACKET_MS, SKIP = 312;

function* packets(raw: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at + 2 <= raw.length;) {
    const size = raw[at]! | raw[at + 1]! << 8, end = at + 2 + size;
    if (!size || end > raw.length) return; // cut short by a power cut
    yield raw.subarray(at + 2, end);
    at = end;
  }
}

/** How long it lasts. */
export function seconds(raw: Uint8Array): number {
  let count = 0;
  for (const _ of packets(raw)) ++count;
  return count * PACKET_MS / 1000;
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let bit = 0; bit < 8; ++bit) r = r & 0x80000000 ? r << 1 ^ 0x04c11db7 : r << 1;
  return r;
});

function page(kind: number, position: number, sequence: number, content: Uint8Array[]): Buffer {
  const laces = content.flatMap(({ length }) => [...Array<number>(Math.floor(length / 255)).fill(255), length % 255]);
  const head = Buffer.alloc(27 + laces.length);
  head.write('OggS');
  head[5] = kind;
  head.writeBigUInt64LE(BigInt(position), 6);
  head.writeUInt32LE(0x4672646f, 14); // any number: there is only one stream
  head.writeUInt32LE(sequence, 18);
  head[26] = laces.length;
  head.set(laces, 27);
  const all = Buffer.concat([head, ...content]);
  let crc = 0;
  for (const byte of all) crc = crc << 8 ^ CRC[crc >>> 24 ^ byte]!;
  all.writeUInt32LE(crc >>> 0, 22);
  return all;
}

export function ogg(raw: Uint8Array): Buffer {
  const head = Buffer.alloc(19);
  head.write('OpusHead');
  head[8] = head[9] = 1; // version, channels
  head.writeUInt16LE(SKIP, 10);
  head.writeUInt32LE(16000, 12);
  const tags = Buffer.from('OpusTags\x05\0\0\0fredo\0\0\0\0', 'latin1');
  const pages = [page(2, 0, 0, [head]), page(0, 0, 1, [tags])];
  let some: Uint8Array[] = [], count = 0;
  const flush = (last: boolean) => pages.push(page(last ? 4 : 0, count * SAMPLES, pages.length, some));
  for (const packet of packets(raw)) {
    if (some.length === 16) flush(false), some = []; // about a second
    some.push(packet);
    ++count;
  }
  flush(true);
  return Buffer.concat(pages);
}

/** How long one of these files lasts: its last page says it. */
export function length(file: Buffer): number {
  const last = file.lastIndexOf('OggS');
  return last < 0 || last + 14 > file.length ? 0 : Number(file.readBigUInt64LE(last + 6)) / 48_000;
}
