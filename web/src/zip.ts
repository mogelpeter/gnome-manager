import { tr } from './i18n.ts'
/** Unpacks at most `max` bytes. The size written in the zip can be a lie. */
async function unpack(b: Blob, max: number) {
  const r = b.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts: Uint8Array<ArrayBuffer>[] = []
  for (let n = 0; ;) { const { done, value } = await r.read(); if (done) return new Blob(parts); n += value.length; if (n > max) { await r.cancel(); return null } parts.push(value as Uint8Array<ArrayBuffer>) }
}
/** Reads the files of a zip in the browser. Pictures only, so anything big is skipped. */
export async function readZip(file: File, max = 2_000_000): Promise<File[]> {
  const buf = await file.arrayBuffer(), v = new DataView(buf), out: File[] = []
  let total = 0
  let end = buf.byteLength - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error(tr('This is not a readable zip file.'))
  let at = v.getUint32(end + 16, true)
  for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= buf.byteLength; n--) {
    const method = v.getUint16(at + 10, true), packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true), len = v.getUint16(at + 28, true), head = v.getUint32(at + 42, true)
    const name = new TextDecoder().decode(new Uint8Array(buf, at + 46, len)), type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[name.split('.').pop()!.toLowerCase()]
    at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true)
    if (!type || size > max || packed > max || name.startsWith('__MACOSX')) continue
    const start = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true), raw = new Blob([buf.slice(start, start + packed)])
    if (method !== 0 && method !== 8) continue
    if (out.length >= 500) throw new Error(tr('At most 500 pictures per zip.'))
    const data = method ? await unpack(raw, max) : raw
    if (!data) continue
    total += data.size
    if (total > 100_000_000) throw new Error(tr('The zip is too large. Split it into smaller ones.'))
    out.push(new File([data], name.split('/').pop()!, { type }))
  }
  return out
}
