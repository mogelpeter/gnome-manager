import { crc32 } from 'node:zlib'

/** A plain zip without compression: pictures are compressed already. */
export function makeZip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [], index: Buffer[] = []
  let at = 0
  for (const f of files) {
    const name = Buffer.from(f.name), crc = crc32(f.data), h = Buffer.alloc(30), c = Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12)
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(f.data.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42)
    parts.push(h, name, f.data); index.push(c, name); at += 30 + name.length + f.data.length
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, dir, end])
}
