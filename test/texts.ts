// Finds the texts of the panel in the source, for the tests of the translations. Not part of the bot.
import { readdirSync, readFileSync } from 'node:fs'
import { EVENTS, KINDS } from '../src/lib/events.ts'
/** The text literal at this place, `Hello ${name}` as "Hello {0}", or null. Templates may contain other templates. */
export function literal(src: string, at: number): string | null {
  const q = src[at]
  if (q !== "'" && q !== '"' && q !== '`') return null
  let out = '', n = 0, i = at + 1
  while (i < src.length) {
    if (src[i] === '\\') { out += src[i + 1] === 'n' ? '\n' : src[i + 1]; i += 2 } else if (src[i] === q) return out
    else if (q === '`' && src.startsWith('${', i)) { i = hole(src, i + 2); out += `{${n++}}` } else out += src[i++]
  }
  return null
}
/** The end of a hole in a template. */
function hole(src: string, i: number): number {
  for (let depth = 1; i < src.length; i++) { const c = src[i]!; if (c === '{') depth++; else if (c === '}') { if (!--depth) return i + 1 } else if (c === "'" || c === '"' || c === '`') { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; else if (c === '`' && src.startsWith('${', i)) i = hole(src, i + 2) - 1 } }
  return i
}
const after = (src: string, re: RegExp) => [...src.matchAll(re)].flatMap(m => literal(src, m.index + m[0].length) ?? [])
const read = (dir: string, re: RegExp) => readdirSync(dir, { recursive: true }).map(String).filter(f => re.test(f)).map(f => readFileSync(`${dir}/${f}`, 'utf8'))
/** Every text the panel itself shows. */
export const panelTexts = () => [...new Set([...read('web/src', /\.tsx?$/).flatMap(s => after(s, /\b(?:tr|parts<ReactNode>)\(/g)), ...KINDS.map(k => k[1]), ...Object.values(EVENTS).map(e => e[1])])]
/** Sentences the panel may receive from the server: from its own files, and from the features it calls. */
export const serverTexts = () => { const own = read('src/api', /\.ts$/), used = ['giveaways', 'moderation', 'security', 'suggestions', 'tickets', 'buttonroles', 'verify', 'embeds'].map(m => readFileSync(`src/modules/${m}.ts`, 'utf8')); return [...new Set([...own.flatMap(s => after(s, /\b(?:UserError|new Error|refine\(\w+,|\bno\(\d+,|regex\(.*?\/i?,|error:|note:|message =)\s*\(?/g)), ...used.flatMap(s => after(s, /\bUserError\(/g))])].filter(x => /[a-z] /.test(x)) }
