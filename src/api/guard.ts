export const PRIVATE = '127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16'
export const plainIp = (ip: string) => ip.replace(/^::ffff:/i, '')
/** IPv4 check against a comma separated CIDR list. IPv4-mapped IPv6 addresses count as IPv4. */
export function allowedIp(ip: string, cidrs: string): boolean {
  const a = plainIp(ip)
  if (a === '::1') return true
  const num = (s: string) => { const p = s.split('.').map(Number); return p.length === 4 && p.every(x => Number.isInteger(x) && x >= 0 && x <= 255) ? p.reduce((n, x) => n * 256 + x, 0) : null }
  const v = num(a)
  if (v === null) return false
  return cidrs.split(',').some(c => { const [net = '', bits = '32'] = c.trim().split('/'); const n = num(net), size = 2 ** (32 - Number(bits)); return n !== null && Math.floor(v / size) === Math.floor(n / size) })
}
/**
 * Other websites open in the same browser must not be able to use the panel:
 * the Host check stops DNS rebinding, the Origin check stops cross-site requests. `names` null: any host, for the setup.
 */
export function sameSite(h: { host?: string; origin?: string; 'sec-fetch-site'?: string | string[] }, method: string, names: string[] | null, ips = true): boolean {
  const host = (h.host ?? '').toLowerCase(), name = host.replace(/:\d+$/, '')
  if (!host || (names && !(ips && /^\d+\.\d+\.\d+\.\d+$/.test(name)) && !names.includes(name))) return false
  if (h.origin && h.origin !== 'null') { try { if (new URL(h.origin).host.toLowerCase() !== host) return false } catch { return false } } else if (h.origin === 'null') return false
  return ['GET', 'HEAD'].includes(method) || !h['sec-fetch-site'] || h['sec-fetch-site'] === 'same-origin'
}
/** Every address a reverse proxy names as the origin. Anyone can add some, so this is only good for refusing. */
export const forwarded = (h: Record<string, unknown>) => [h['x-forwarded-for'], h.forwarded].flat().filter(Boolean).flatMap(v => String(v).split(/[,;]/)).map(s => s.trim()).filter(s => s && !/^(by|host|proto)=/i.test(s)).map(s => s.replace(/^for=/i, '').replace(/^"|"$/g, '').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1'))
/** One visitor has a whole /64 of IPv6 addresses, so they count together. */
const net = (ip: string) => { const a = plainIp(ip); return a.includes(':') ? a.split('::')[0]!.split(':').slice(0, 4).join(':') : a }
/** At most `max` calls per minute and key. */
export class Limit {
  private seen = new Map<string, { n: number; until: number }>()
  constructor(private max: number) {}
  hit(ip: string, now = Date.now()) {
    const key = net(ip)
    const e = this.seen.get(key)
    if (e && e.until > now) return ++e.n <= this.max
    if (this.seen.size > 5000) for (const [k, v] of this.seen) if (v.until <= now || this.seen.size > 20_000) this.seen.delete(k)
    this.seen.set(key, { n: 1, until: now + 6e4 }); return true
  }
}
/**
 * Scripts run only from the panel itself, so text from Discord can never become code. Pictures may come from anywhere,
 * because messages contain them. Inline styles are needed by the emoji picker.
 */
export const headers = (https: boolean) => ({
  'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'`,
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  ...(https && { 'strict-transport-security': 'max-age=31536000' }),
})
