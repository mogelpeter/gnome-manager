/** Languages of the panel. The English text is the key, so what is missing somewhere simply stays English. Bot messages in Discord are not translated. */
export const LANGS = { en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', pt: 'Português (Brasil)', nl: 'Nederlands', pl: 'Polski', tr: 'Türkçe', ru: 'Русский', uk: 'Українська', ja: '日本語', ko: '한국어', zh: '简体中文' } as const
export type Lang = keyof typeof LANGS
const known = (x: string | null | undefined): Lang | null => (x && Object.hasOwn(LANGS, x) ? (x as Lang) : null)
/** What was chosen, or the first language of the browser that exists here. */
export const pick = (chosen: string | null, wanted: readonly string[]): Lang => known(chosen) ?? wanted.map(x => known(x.toLowerCase().split('-')[0])).find(Boolean) ?? 'en'

let words: Record<string, string> = {}, server: [RegExp, string][] = []
export const lang = { code: 'en' as Lang, /** For dates and numbers. */ locale: 'en-GB' }
export function use(code: Lang, dict: Record<string, string>, said: string[] = []) {
  words = dict; lang.code = code; lang.locale = code === 'en' ? 'en-GB' : code === 'pt' ? 'pt-BR' : code === 'zh' ? 'zh-CN' : code
  server = said.filter(x => /\{\d\}/.test(x)).map(x => [new RegExp(`^${x.split(/\{\d\}/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([^]*)')}$`), x])
}
/** "1 role||{0} roles": the first number decides. Russian, Ukrainian and Polish have three forms, some languages only one. */
function form(text: string, n: number) {
  const l = text.split('||'), c = new Intl.PluralRules(lang.locale).select(n)
  // French and Portuguese count 0 as singular, but "1 message" would be wrong for it.
  return l[c === 'one' && (n === 1 || l[0]!.includes('{0}')) ? 0 : c === 'few' && l.length > 2 ? 1 : l.length - 1]!
}
/** Text in the chosen language. {0}, {1} … are replaced by the values. */
export function tr(text: string, ...v: (string | number)[]): string {
  let s = words[text] || text
  if (text.includes('||')) { const n = Number(v[0]); s = form(s, n); v = [n.toLocaleString(lang.locale), ...v.slice(1)] }
  return v.length ? s.replace(/\{(\d)\}/g, (m, i) => (v[i] === undefined ? m : String(v[i]))) : s
}
/** The same with links in it: the parts of the sentence and the elements in the right order. */
export const parts = <T,>(text: string, ...v: T[]): (string | T)[] => text.split(/(\{\d\})/).map(x => (/^\{\d\}$/.test(x) ? v[Number(x[1])]! : x))
/** A sentence from the server, which always speaks English. */
export function say(text: string): string {
  if (words[text]) return words[text]
  for (const [re, key] of server) { const m = re.exec(text); if (m && words[key]) return tr(key, ...m.slice(1).map(say)) }
  return text
}
