// Minimal ZIP writer (no dependencies): STORED entries only, no compression.
// Used by the PNG-sequence export; PNG data is already deflated, so storing
// costs nothing in size and keeps the writer small. Classic ZIP (no ZIP64):
// at most 65535 entries and every offset below 4 GiB; `add` throws a
// `ZipLimitError` before either limit is crossed.
//
// Entry data may be a Uint8Array or a Blob (with its CRC-32 and size given),
// so a caller can keep large frame payloads as Blobs instead of JS memory.
// `finish()` returns the parts of the archive in order; `new Blob(parts)`
// assembles the file.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class ZipLimitError extends Error {}

const MAX_ENTRIES = 0xffff;
const MAX_OFFSET = 0xffffffff;

// MS-DOS date/time fields (local time, 2-second resolution, years 1980-2107).
function dosDateTime(date) {
  const y = Math.min(2107, Math.max(1980, date.getFullYear()));
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((y - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

export class ZipWriter {
  constructor({ date = new Date() } = {}) {
    this.dt = dosDateTime(date);
    this.parts = [];
    this.central = [];
    this.offset = 0;
    this.names = new Set();
    this.finished = false;
  }

  get entryCount() {
    return this.central.length;
  }

  // Bytes written so far (local headers plus data).
  get size() {
    return this.offset;
  }

  add(name, bytes) {
    this.addEntry(name, bytes, crc32(bytes), bytes.length);
  }

  addEntry(name, data, crc, size) {
    if (this.finished) throw new Error("zip already finished");
    if (this.names.has(name)) throw new Error(`duplicate zip entry: ${name}`);
    const nameBytes = new TextEncoder().encode(name);
    if (this.central.length + 1 > MAX_ENTRIES) {
      throw new ZipLimitError(`a zip holds at most ${MAX_ENTRIES} files`);
    }
    const localSize = 30 + nameBytes.length;
    if (this.offset + localSize + size > MAX_OFFSET) {
      throw new ZipLimitError("the zip would exceed 4 GiB");
    }
    const local = new Uint8Array(localSize);
    const v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true); // local file header signature
    v.setUint16(4, 20, true); // version needed (2.0)
    v.setUint16(6, 0x0800, true); // flags: UTF-8 names
    v.setUint16(8, 0, true); // method: stored
    v.setUint16(10, this.dt.time, true);
    v.setUint16(12, this.dt.day, true);
    v.setUint32(14, crc >>> 0, true);
    v.setUint32(18, size, true); // compressed size
    v.setUint32(22, size, true); // uncompressed size
    v.setUint16(26, nameBytes.length, true);
    v.setUint16(28, 0, true); // extra length
    local.set(nameBytes, 30);
    this.parts.push(local, data);
    this.central.push({ nameBytes, crc: crc >>> 0, size, offset: this.offset });
    this.names.add(name);
    this.offset += localSize + size;
  }

  finish() {
    if (this.finished) throw new Error("zip already finished");
    this.finished = true;
    const cdStart = this.offset;
    let cdSize = 0;
    for (const e of this.central) {
      const h = new Uint8Array(46 + e.nameBytes.length);
      const v = new DataView(h.buffer);
      v.setUint32(0, 0x02014b50, true); // central directory header signature
      v.setUint16(4, 20, true); // version made by
      v.setUint16(6, 20, true); // version needed
      v.setUint16(8, 0x0800, true); // flags: UTF-8 names
      v.setUint16(10, 0, true); // method: stored
      v.setUint16(12, this.dt.time, true);
      v.setUint16(14, this.dt.day, true);
      v.setUint32(16, e.crc, true);
      v.setUint32(20, e.size, true);
      v.setUint32(24, e.size, true);
      v.setUint16(28, e.nameBytes.length, true);
      // extra, comment, disk start, internal attrs: 0
      v.setUint32(38, 0, true); // external attrs
      v.setUint32(42, e.offset, true);
      h.set(e.nameBytes, 46);
      this.parts.push(h);
      cdSize += h.length;
    }
    if (cdStart + cdSize > MAX_OFFSET) throw new ZipLimitError("the zip would exceed 4 GiB");
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); // end of central directory signature
    v.setUint16(8, this.central.length, true); // entries on this disk
    v.setUint16(10, this.central.length, true); // entries total
    v.setUint32(12, cdSize, true);
    v.setUint32(16, cdStart, true);
    this.parts.push(end);
    return this.parts;
  }
}
