// Writes the licences of everything we ship next to it. Stops the build when a licence does not fit closed or permissive use (GPL and the like).
// Usage: node scripts/licences.mjs <out file> <folder with package.json> [package …]   (default: its "dependencies").
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const [out, root, ...only] = process.argv.slice(2)
const FINE = new Set(['MIT', 'MIT-0', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'BlueOak-1.0.0', 'OFL-1.1', 'Unlicense', 'CC0-1.0', 'CC-BY-4.0', 'Zlib', 'Python-2.0'])
const json = d => JSON.parse(readFileSync(join(d, 'package.json'), 'utf8'))
const find = (from, name) => { for (let d = realpathSync(from); ; d = dirname(d)) { const p = join(d, 'node_modules', name); if (existsSync(join(p, 'package.json'))) return realpathSync(p); if (dirname(d) === d) return null } }
const seen = new Map(), bad = []
const visit = (from, name, optional) => {
  const dir = find(from, name)
  if (!dir) { if (!optional) bad.push(`${name}: not installed`); return }
  if (seen.has(dir)) return
  const p = json(dir), licence = typeof p.license === 'string' ? p.license : Array.isArray(p.license) ? p.license.join(' AND ') : (p.license?.type ?? p.licenses?.map(x => x.type).join(' OR ') ?? 'unknown')
  // "(MIT OR GPL-3.0)" leaves us the choice, "MIT AND X" needs both.
  if (!licence.replace(/[()]/g, '').split(' OR ').some(x => x.split(' AND ').every(y => FINE.has(y.trim())))) bad.push(`${p.name}@${p.version}: ${licence}`)
  const files = readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice|ofl)/i.test(f) && !/\.(js|ts|json)$/i.test(f))
  seen.set(dir, { title: `${p.name} ${p.version} (${licence})`, text: files.map(f => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n') || `By ${typeof p.author === 'string' ? p.author : (p.author?.name ?? 'its authors')}. The package contains no licence text.` })
  for (const d of Object.keys(p.dependencies ?? {})) visit(dir, d, !!p.optionalDependencies?.[d])
}
const main = json(root)
for (const d of only.length ? only : Object.keys(main.dependencies)) visit(root, d, false)
if (bad.length) { console.error(`Licences to look at:\n${bad.join('\n')}`); process.exit(1) }
// The same text is printed once, below all packages that use it.
const groups = Map.groupBy([...seen.values()].sort((a, b) => a.title.localeCompare(b.title)), x => x.text)
writeFileSync(out, `This software contains the following open source packages.\n\n${[...groups].map(([text, l]) => `${'='.repeat(70)}\n${l.map(x => x.title).join('\n')}\n${'-'.repeat(70)}\n${text}\n`).join('\n')}`)
console.log(`${out}: ${seen.size} packages`)
