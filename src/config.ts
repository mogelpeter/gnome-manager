import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

const id = z.string().regex(/^\d{15,22}$/)
const schema = z.object({
  token: z.string(), /** Application whose login is used, and its client secret. */ app: id, secret: z.string(),
  mode: z.enum(['local', 'public']), /** Address of the panel without a slash at the end. */ url: z.url(), /** Public only: requests are accepted from these reverse proxies and nobody else. */ proxies: z.array(z.string()),
  users: z.array(z.object({ id, name: z.string(), owner: z.boolean() })), zone: z.string(),
}).partial()
export type Config = z.infer<typeof schema>
export type Complete = Required<Omit<Config, 'token'>>

/** Whether the setup offers the public panel. The branch `public-mode` has it on. A panel that is already public keeps working either way. */
export const PUBLIC_MODE: boolean = false

/** The time zone for days, opening hours and birthdays. */
export const time = { zone: 'Europe/Berlin' }
export const validZone = (z: string) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return true } catch { return false } }

/** What the setup asks for. Contains secrets, so only the bot's own user may read the file. */
export class ConfigStore {
  data: Config = {}
  /** Tests turn it on. */ offerPublic = PUBLIC_MODE
  constructor(private path: string | null, private envToken = process.env.DISCORD_TOKEN) {
    // A broken file must stop the bot. Starting without it would open the setup again.
    if (path && existsSync(path)) this.data = schema.parse(JSON.parse(readFileSync(path, 'utf8')))
    if (this.data.zone) time.zone = this.data.zone
  }
  get token() { return this.data.token || this.envToken || '' }
  /** At home there is no login, so nothing has to be known about it. */
  get ready() { const d = this.data; return !!(d.mode && d.url && (d.mode === 'local' || (d.app && d.secret && d.users?.some(u => u.owner)))) }
  get public() { return this.ready && this.data.mode === 'public' }
  get mayBePublic() { return this.offerPublic || this.public }
  get https() { return !!this.data.url?.startsWith('https:') }
  save(part: Config) {
    const next = schema.parse({ ...this.data, ...part })
    if (this.path) { const tmp = `${this.path}.${randomBytes(4).toString('hex')}`; writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 }); renameSync(tmp, this.path) }
    this.data = next
    if (next.zone) time.zone = next.zone
  }
}
