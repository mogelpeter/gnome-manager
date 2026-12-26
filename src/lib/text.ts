export type Vars = Record<string, string | number>
/** `{user.mention}` style placeholders. Unknown names stay as written, so typos are visible. */
export const fill = (s: string, vars: Vars) => s.replace(/\{([a-z_]+(?:\.[a-z_]+)*)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : m))
export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function parseDuration(s: string): number | null {
  const t = s.trim().toLowerCase()
  if (!/^(\d+\s*(s|m|h|d|w)\s*)+$/.test(t)) return null
  const unit = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }
  let ms = 0
  for (const m of t.matchAll(/(\d+)\s*(s|m|h|d|w)/g)) ms += Number(m[1]) * unit[m[2] as keyof typeof unit]
  return ms > 0 && ms <= 10 * 365 * 864e5 ? ms : null
}

type Val = string | number
/**
 * Small, safe subset of Jinja2 for AutoRoom names: {{ var | lower | upper }} and
 * {% if [not] var [op value] %} / elif / else / endif. No code execution.
 */
export function renderTemplate(tpl: string, vars: Record<string, Val>): string {
  const tokens = tpl.split(/(\{\{.*?\}\}|\{%.*?%\})/s)
  const stack: { on: boolean; done: boolean; parent: boolean }[] = []
  let out = ''
  const active = () => stack.every(f => f.on)
  const value = (s: string): Val => {
    const q = /^(['"])(.*)\1$/s.exec(s)
    if (q) return q[2]!
    if (/^\d+$/.test(s)) return Number(s)
    if (!Object.hasOwn(vars, s)) throw new Error(`Unknown variable “${s}”`)
    return vars[s]!
  }
  const cond = (src: string): boolean => {
    const neg = /^not\s+(.*)$/s.exec(src)
    if (neg) return !cond(neg[1]!.trim())
    const m = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/s.exec(src)
    if (!m) return !!value(src)
    const [a, b] = [value(m[1]!.trim()), value(m[3]!.trim())]
    switch (m[2]) { case '==': return a === b; case '!=': return a !== b; case '>': return a > b; case '<': return a < b; case '>=': return a >= b; default: return a <= b }
  }
  for (const t of tokens) {
    if (t.startsWith('{{')) {
      const [name, ...filters] = t.slice(2, -2).split('|').map(x => x.trim())
      let v = String(value(name!))
      for (const f of filters) {
        if (f === 'lower') v = v.toLowerCase()
        else if (f === 'upper') v = v.toUpperCase()
        else throw new Error(`Unknown filter “${f}”`)
      }
      if (active()) out += v
    } else if (t.startsWith('{%')) {
      const [, kw, rest = ''] = /^(\w+)\s*(.*)$/s.exec(t.slice(2, -2).trim()) ?? []
      const top = stack.at(-1)
      if (kw === 'if') { const r = cond(rest); stack.push({ on: r, done: r, parent: active() }) }
      else if (kw === 'elif' && top) { const r = !top.done && cond(rest); top.on = r; top.done ||= r }
      else if (kw === 'else' && top) { top.on = !top.done; top.done = true }
      else if (kw === 'endif' && top) stack.pop()
      else throw new Error(`Unexpected “${t}”`)
    } else if (active()) out += t
  }
  if (stack.length) throw new Error('{% endif %} is missing')
  return out.trim()
}
