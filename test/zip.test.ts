import { deflateRawSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { readZip } from '../web/src/zip.ts'

const zip = (files: [string, Buffer, number?][]) => {
  const parts: Buffer[] = [], dir: Buffer[] = []; let at = 0
  for (const [name, data, claim] of files) {
    const z = deflateRawSync(data), n = Buffer.from(name), l = Buffer.alloc(30), c = Buffer.alloc(46)
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(claim ?? data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42)
    parts.push(l, n, z); dir.push(c, n); at += 30 + n.length + z.length
  }
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(at, 16)
  return new File([Buffer.concat([...parts, ...dir, e])], 'x.zip')
}
it('reads pictures and skips what unpacks to more than it claims', async () => {
  const got = await readZip(zip([['a/ok.png', Buffer.from('picture')], ['bomb.png', Buffer.alloc(5_000_000), 10], ['note.txt', Buffer.from('x')], ['b.gif', Buffer.from('two')]]))
  expect(got.map(f => f.name)).toEqual(['ok.png', 'b.gif']); expect(await got[0]!.text()).toBe('picture')
})
