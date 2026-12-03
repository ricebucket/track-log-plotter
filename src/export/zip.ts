// A ZIP holding one file, as a KMZ is: the file's bytes compressed (deflate) by the browser as they're made, or kept
// as they are where the browser can't compress. No ZIP64: a KMZ this app makes stays far below 4 GiB.

// CRC-32 tables for eight bytes at a time ("slicing by 8"): table k gives a byte's effect k bytes further on.
const CRC = (() => {
  const t = new Uint32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  for (let k = 1; k < 8; k++) for (let n = 0; n < 256; n++) { const prev = t[(k - 1) * 256 + n]; t[k * 256 + n] = (prev >>> 8) ^ t[prev & 0xff]; }
  return t;
})();

/** The CRC-32 a ZIP keeps of each file, carried on from `crc` over more bytes. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  const t = CRC, len = bytes.length;
  let c = ~crc, i = 0;
  for (; i + 8 <= len; i += 8) {
    const lo = c ^ (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24));
    c = t[1792 + (lo & 0xff)] ^ t[1536 + ((lo >>> 8) & 0xff)] ^ t[1280 + ((lo >>> 16) & 0xff)] ^ t[1024 + (lo >>> 24)]
      ^ t[768 + bytes[i + 4]] ^ t[512 + bytes[i + 5]] ^ t[256 + bytes[i + 6]] ^ t[bytes[i + 7]];
  }
  for (; i < len; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** A moment as ZIP writes it (MS-DOS time and date, local clock, to the even second; from 1980). */
function dosTime(d: Date): [number, number] {
  if (d.getFullYear() < 1980) return [0, (1 << 5) | 1];
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

export class OneFileZip {
  private crc = 0;
  private size = 0;
  private packed = 0;
  private readonly chunks: Uint8Array[] = [];
  private writer: WritableStreamDefaultWriter<BufferSource> | null = null;
  private reading: Promise<void> | null = null;

  constructor(private readonly name: string, private readonly when = new Date(), compress = true) {
    if (!compress || typeof CompressionStream !== 'function') return;
    try {
      const cs = new CompressionStream('deflate-raw');
      this.writer = cs.writable.getWriter();
      const reader = cs.readable.getReader();
      this.reading = (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          this.chunks.push(value);
          this.packed += value.length;
        }
      })();
    } catch {
      // A browser without raw deflate: the file is stored as it is.
      this.writer = null;
    }
  }

  /** Adds the next bytes of the file. */
  async add(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    this.crc = crc32(bytes, this.crc);
    this.size += bytes.length;
    if (this.writer) await this.writer.write(bytes);
    else { this.chunks.push(bytes); this.packed += bytes.length; }
  }

  /** The ZIP: the file's header, its bytes, and the directory at the end. */
  async finish(type: string): Promise<Blob> {
    if (this.writer) { await this.writer.close(); await this.reading; }
    if (this.size >= 2 ** 32 || this.packed >= 2 ** 32) throw new RangeError('too big for a ZIP without ZIP64');
    const method = this.writer ? 8 : 0, version = method ? 20 : 10;
    const name = new TextEncoder().encode(this.name);
    const [time, date] = dosTime(this.when);
    // The local header (30 bytes and the name) and the central directory's entry (46 bytes and the name) share these.
    const fields = (v: DataView, at: number) => {
      v.setUint16(at, version, true);
      v.setUint16(at + 2, name.length > 0 && /[^\x20-\x7e]/.test(this.name) ? 0x0800 : 0, true); // UTF-8 name
      v.setUint16(at + 4, method, true);
      v.setUint16(at + 6, time, true);
      v.setUint16(at + 8, date, true);
      v.setUint32(at + 10, this.crc, true);
      v.setUint32(at + 14, this.packed, true);
      v.setUint32(at + 18, this.size, true);
      v.setUint16(at + 22, name.length, true);
    };
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    fields(lv, 4);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // made by: version 2.0, MS-DOS attributes
    fields(cv, 6);
    // Extra field, comment, disk, attributes and the local header's offset (0) are all zero.
    central.set(name, 46);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length + this.packed, true);
    return new Blob([local, ...this.chunks, central, end] as BlobPart[], { type });
  }
}
