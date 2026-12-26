import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Auth } from '../src/api/auth.ts'
import { allowedIp, Limit, sameSite } from '../src/api/guard.ts'
import { buildApi, startWeb } from '../src/api/server.ts'
import { type Config, ConfigStore } from '../src/config.ts'
import { kind, proxyConfig } from '../src/lib/host.ts'
import { ANNA, BEN, fake, G, OWNER } from './fake.ts'
import { PUBLIC, READY, readyAuth } from './login.ts'

const O = { allow: '127.0.0.0/8', names: ['localhost'], web: 'none' }, FLAGS = 0x8a000, SECRET = 'client-secret-0123456789', TOKEN = 'aaa.bbb.ccc'
let f: ReturnType<typeof fake>, asked: { url: string; init: RequestInit }[], discord: Record<string, { status?: number; body: any }>
const http = (async (url: string, init: RequestInit) => { asked.push({ url, init }); const k = Object.keys(discord).find(x => url.endsWith(x)), r = k ? discord[k]! : { status: 404, body: {} }; return new Response(JSON.stringify(r.body), { status: r.status ?? 200 }) }) as unknown as typeof fetch
const as = (id: string) => { discord['/users/@me'] = { body: { id, username: 'someone', global_name: null, avatar: null } } }
beforeEach(() => { f = fake(); asked = []; discord = { '/oauth2/token': { body: { access_token: 'at' } }, '/oauth2/token/revoke': { body: {} }, '/applications/@me': { body: { id: OWNER, flags: FLAGS } }, '/users/@me/guilds': { body: [{}] } }; as(OWNER); for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => {}) })
type App = Awaited<ReturnType<typeof buildApi>>
/** A browser: keeps its cookies. */
const browser = (app: App, host = 'bot.example.com', extra: Record<string, string> = { 'x-forwarded-for': '8.8.8.8' }) => {
  const jar = new Map<string, string>(), raw: string[] = []
  const go = async (method: string, url: string, body?: object, h: Record<string, string> = {}, remoteAddress = '127.0.0.1') => {
    const r = await app.inject({ method: method as 'GET', url, remoteAddress, headers: { host, ...extra, ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }), ...h }, ...(body && { payload: body }) })
    for (const c of [r.headers['set-cookie'] ?? []].flat()) { raw.push(c); const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!; if (v) jar.set(k!, v); else jar.delete(k!) }
    return r
  }
  return { jar, raw, go, login: async (id: string) => { as(id); const a = await go('GET', '/auth/login'), to = new URL(a.headers.location as string); return go('GET', `/auth/callback?code=c&state=${to.searchParams.get('state')}`) } }
}

describe('without a login', () => {
  it('every route is closed, except the few that are open on purpose', async () => {
    const app = await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC), O)
    const paths = ['/p/guilds', '/p/version', '/p/live', '/p/access', `/p/g/${G}/overview`, `/p/g/${G}/members`, `/p/g/${G}/events.csv`, `/p/g/${G}/emojis.zip`, `/p/g/${G}/files/x`, `/p/g/${G}/messages`, `/p/g/${G}/messages/vars`, `/p/g/${G}/messages/x`, `/p/g/${G}/messages/export`, `/p/g/${G}/messages/share/x`, `/p/g/${G}/schedules`, `/p/g/${G}/schedules/runs`, `/p/g/${G}/stickies`]
    for (const p of paths) expect((await browser(app).go('GET', p)).statusCode, p).toBe(401)
    for (const [m, p] of [['POST', `/p/g/${G}/punish`], ['PUT', `/p/g/${G}/members/1/roles/1`], ['DELETE', `/p/g/${G}/members/1/roles/1`], ['PUT', `/p/g/${G}/settings/logs`], ['DELETE', `/p/g/${G}/channels/1`], ['POST', '/p/access'], ['POST', `/p/g/${G}/messages/send`], ['POST', `/p/g/${G}/messages/load`], ['POST', `/p/g/${G}/messages/share`], ['POST', `/p/g/${G}/messages/import`], ['POST', `/p/g/${G}/messages/webhook`], ['POST', `/p/g/${G}/messages`], ['PUT', `/p/g/${G}/messages/x`], ['DELETE', `/p/g/${G}/messages/x`], ['POST', `/p/g/${G}/schedules`], ['PUT', `/p/g/${G}/schedules/x`], ['DELETE', `/p/g/${G}/schedules/x`], ['POST', `/p/g/${G}/schedules/preview`], ['POST', `/p/g/${G}/schedules/x/run`], ['POST', `/p/g/${G}/stickies`], ['PUT', `/p/g/${G}/stickies/x`], ['DELETE', `/p/g/${G}/stickies/x`], ['HEAD', '/p/guilds']] as const) expect((await browser(app).go(m, p, m === 'HEAD' ? undefined : {})).statusCode, p).toBe(401)
  })
  it('odd spellings of an address do not help', async () => {
    const app = await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC), O)
    for (const p of ['/%70/guilds', '/p/%67uilds', '//p/guilds', '/p//guilds', '/P/guilds', '/p/guilds/', '/p/guilds;x', '/./p/guilds', '/x/../p/guilds', '/p/guilds?x=/auth/login', '/auth/../p/guilds', '/p/guilds%00']) { const r = await browser(app).go('GET', p); expect([401, 404, 400], p).toContain(r.statusCode); expect(r.body).not.toContain('Testserver') }
  })
  it('made up, stolen and expired sessions fail', async () => {
    const auth = readyAuth(f.ctx, PUBLIC), app = await buildApi(f.ctx, auth, O), s = auth.open({ id: OWNER, name: 'chef', avatar: null }), at = (c: string) => browser(app).go('GET', '/p/guilds', undefined, { cookie: c }).then(r => r.statusCode)
    expect(await at(`__Host-session=${s}`)).toBe(200); const stored = f.ctx.db.get<any>('SELECT id FROM sessions').id
    for (const c of ['__Host-session=', '__Host-session=x', `__Host-session=${stored}`, `__Host-session=${s}x`, `session=${s}`, `__Host-session=' OR 1=1 --`, `__Host-session=${s.slice(1)}`]) expect(await at(c), c).toBe(401)
    f.ctx.db.run('UPDATE sessions SET expires=1'); expect(await at(`__Host-session=${s}`)).toBe(401)
  })
  it('there is no setup any more', async () => {
    const auth = readyAuth(f.ctx, PUBLIC), b = browser(await buildApi(f.ctx, auth, O))
    expect((await b.go('POST', '/p/setup/code', { code: auth.code })).statusCode).toBe(400)
    for (const p of ['token', 'hosting', 'proxy', 'check', 'login']) expect((await b.go('POST', `/p/setup/${p}`, {})).statusCode, p).toBe(401)
    expect((await b.go('GET', '/p/setup')).statusCode).toBe(401); expect((await b.go('GET', '/p/setup/ping')).json()).toEqual({ here: null, host: null })
    expect((await b.go('GET', '/p/session')).json()).toEqual({ state: 'login', version: null, zone: null, user: null, login: true, redo: false })
  })
})
describe('login', () => {
  it('lets chosen people in, with a safe cookie, and gives the Discord access back', async () => {
    const auth = readyAuth(f.ctx, PUBLIC, http), b = browser(await buildApi(f.ctx, auth, O)), r = await b.login(ANNA)
    expect(r.headers.location).toBe('/'); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(200)
    const c = b.raw.find(x => x.startsWith('__Host-session='))!; expect(c).toContain('HttpOnly'); expect(c).toContain('SameSite=Lax'); expect(JSON.stringify(f.ctx.db.all('SELECT * FROM sessions'))).not.toContain(b.jar.get('__Host-session')!)
    const t = asked.find(x => x.url.endsWith('/oauth2/token'))!; expect(String(t.init.body)).toContain('code_verifier='); await vi.waitFor(() => expect(asked.some(x => x.url.endsWith('/revoke'))).toBe(true))
    await b.go('POST', '/auth/logout'); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(401); expect(f.ctx.db.all('SELECT * FROM sessions')).toHaveLength(0)
  })
  it('sends everybody else away with a message', async () => { const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)), r = await b.login(BEN); expect(r.headers.location).toBe('/?login=denied'); expect(b.jar.has('__Host-session')).toBe(false); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(401) })
  it('cannot be finished in another browser, twice, or without a valid state', async () => {
    const app = await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O), a = browser(app), other = browser(app), state = new URL((await a.go('GET', '/auth/login')).headers.location as string).searchParams.get('state')
    expect((await other.go('GET', `/auth/callback?code=c&state=${state}`)).headers.location).toBe('/?login=expired'); expect((await a.go('GET', '/auth/callback?code=c&state=x')).headers.location).toBe('/?login=expired'); expect((await a.go('GET', '/auth/callback?code=c')).headers.location).toBe('/?login=expired')
    expect((await a.go('GET', `/auth/callback?code=c&state=${state}`)).headers.location).toBe('/'); expect((await a.go('GET', `/auth/callback?code=c&state=${state}`)).headers.location).toBe('/?login=expired')
  })
  it('reports what Discord refuses', async () => { const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)); discord['/oauth2/token'] = { status: 401, body: { error: 'invalid_client' } }; expect((await b.login(ANNA)).headers.location).toBe('/?login=secret'); discord['/oauth2/token'] = { status: 400, body: { error: 'invalid_grant' } }; expect((await b.login(ANNA)).headers.location).toBe('/?login=failed'); const s = new URL((await b.go('GET', '/auth/login')).headers.location as string).searchParams.get('state'); expect((await b.go('GET', `/auth/callback?error=access_denied&state=${s}`)).headers.location).toBe('/?login=cancelled') })
  it('slows down whoever tries too often', async () => { const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)); let last = 0; for (let n = 0; n < 25; n++) last = (await b.go('GET', '/auth/login')).statusCode; expect(last).toBe(429); const l = new Limit(2); expect([l.hit('a', 0), l.hit('a', 1), l.hit('a', 2), l.hit('b', 2), l.hit('a', 7e4)]).toEqual([true, true, false, true, true]) })
})
describe('access', () => {
  it('only the owner decides, and removed people are out at once', async () => {
    const auth = readyAuth(f.ctx, PUBLIC, http), app = await buildApi(f.ctx, auth, O), chef = browser(app), anna = browser(app); await chef.login(OWNER); await anna.login(ANNA)
    for (const [m, p] of [['GET', '/p/access'], ['POST', '/p/access'], ['DELETE', `/p/access/${OWNER}`], ['POST', '/p/access/logout']] as const) expect((await anna.go(m, p, m === 'GET' ? undefined : {})).statusCode, p).toBe(403)
    expect((await chef.go('DELETE', `/p/access/${OWNER}`)).statusCode).toBe(400); expect((await chef.go('DELETE', `/p/access/${ANNA}`)).statusCode).toBe(200); expect((await anna.go('GET', '/p/guilds')).statusCode).toBe(401); expect((await anna.login(ANNA)).headers.location).toBe('/?login=denied')
    expect((await chef.go('POST', '/p/access', { id: BEN })).statusCode).toBe(200); expect((await browser(app).login(BEN)).headers.location).toBe('/'); expect(JSON.stringify((await chef.go('GET', '/p/access')).json())).not.toContain(SECRET)
    await chef.go('POST', '/p/access/logout'); expect((await chef.go('GET', '/p/guilds')).statusCode).toBe(401)
  })
  it('names the person in the audit log of Discord', async () => { const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)); await b.login(OWNER); const spy = vi.spyOn(f.guild.roles, 'create').mockRejectedValue(new Error('x')); await b.go('POST', `/p/g/${G}/roles`, { name: 'a' }); expect((spy.mock.calls[0]![0] as any).reason).toBe('Web panel: someone') })
})
describe('attacks with a login', () => {
  let b: ReturnType<typeof browser>
  beforeEach(async () => { b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)); await b.login(OWNER) })
  it('other websites cannot use it', async () => {
    const put = (h: Record<string, string>) => b.go('PUT', `/p/g/${G}/settings/logs`, {}, h).then(r => r.statusCode)
    expect(await put({ origin: 'https://bot.example.com' })).toBe(200); for (const h of [{ origin: 'https://evil.com' }, { origin: 'null' }, { origin: 'http://localhost:1' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { host: 'evil.com' }] as Record<string, string>[]) expect(await put(h), JSON.stringify(h)).toBe(403)
  })
  it('SQL in any field stays text', async () => {
    const evil = ["' OR 1=1 --", "'; DROP TABLE events; --", '" UNION SELECT token --', '%', "\\' OR ''='"], db = f.ctx.db; db.event(G, 'server', 'harmless'); db.event('999999999999999999', 'server', 'other server')
    for (const x of evil) for (const u of [`events?q=${encodeURIComponent(x)}`, `events?kind=${encodeURIComponent(x)}`, `events?type=${encodeURIComponent(x)}`, `events?channel=${encodeURIComponent(x)}`, `events?before=${encodeURIComponent(x)}`, `members?q=${encodeURIComponent(x)}`, `files/${encodeURIComponent(x)}`, `tickets/${encodeURIComponent(x)}`, `giveaways/${encodeURIComponent(x)}/entries`, `settings/${encodeURIComponent(x)}`]) { const r = await b.go('GET', `/p/g/${G}/${u}`); expect(r.statusCode, u).toBeLessThan(500); expect(r.body).not.toContain('other server') }
    for (const x of evil) { expect((await b.go('GET', `/p/g/${encodeURIComponent(x)}/events`)).statusCode).toBe(400); expect((await b.go('DELETE', `/p/g/${G}/cases/${encodeURIComponent(x)}`)).statusCode).toBeLessThan(500) }
    expect(db.get<any>('SELECT COUNT(*) AS n FROM events').n).toBe(2)
  })
  it('odd input is refused, not run', async () => {
    for (const m of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) expect((await b.go('GET', `/p/g/${G}/settings/${m}`)).statusCode, m).toBe(400)
    expect((await b.go('GET', `/p/g/${G}/events?q=a&q=b&kind=x&kind=y`)).statusCode).toBe(200)
    const r = await b.go('PUT', `/p/g/${G}/settings/logs`, undefined, { 'content-type': 'application/json' }); expect(r.statusCode).toBeLessThan(500)
    expect((await (b as any).go('GET', '/..%2f..%2fetc%2fpasswd')).statusCode).toBeGreaterThanOrEqual(400); expect(({} as any).polluted).toBeUndefined()
  })
  it('sends strict headers', async () => { const h = (await b.go('GET', '/p/guilds')).headers; expect(h['content-security-policy']).toContain("script-src 'self';"); expect(h['x-content-type-options']).toBe('nosniff'); expect(h['cache-control']).toBe('no-store'); expect(h['strict-transport-security']).toBeTruthy() })
})
describe('at home', () => {
  const home = (app: App, h: Record<string, string> = {}) => browser(app, 'localhost:8099', h)
  it('nobody has to log in, and Discord is never asked', async () => {
    const b = home(await buildApi(f.ctx, readyAuth(f.ctx, READY, http), O)); expect((await b.go('GET', '/p/session')).json()).toMatchObject({ state: 'ok', login: false, user: { name: '', owner: true } }); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(200)
    expect((await b.go('GET', '/auth/login')).headers.location).toBe('/'); expect(asked).toHaveLength(0); const spy = vi.spyOn(f.guild.roles, 'create').mockRejectedValue(new Error('x')); await b.go('POST', `/p/g/${G}/roles`, { name: 'a' }); expect((spy.mock.calls[0]![0] as any).reason).toBe('Through the web panel')
    const bare = { mode: 'local', url: 'http://localhost:8099' } as Config; expect((await home(await buildApi(f.ctx, readyAuth(f.ctx, bare, http), O)).go('GET', '/p/guilds')).statusCode).toBe(200)
  })
  it('refuses visitors a proxy brings from outside, other names and other websites', async () => {
    const b = home(await buildApi(f.ctx, readyAuth(f.ctx, READY, http), O)), at = async (h: Record<string, string>) => (await b.go('GET', '/p/guilds', undefined, h)).statusCode
    expect(await at({ 'x-forwarded-for': '127.0.0.5' })).toBe(200); for (const h of [{ 'x-forwarded-for': '8.8.8.8' }, { 'x-forwarded-for': '127.0.0.1, 8.8.8.8' }, { forwarded: 'for=8.8.8.8;proto=http' }, { 'x-forwarded-for': '2001:db8::1' }, { host: 'evil.com' }] as Record<string, string>[]) expect(await at(h), JSON.stringify(h)).toBe(403)
    expect((await b.go('GET', '/p/guilds', undefined, {}, '8.8.8.8')).statusCode).toBe(403); expect((await b.go('PUT', `/p/g/${G}/settings/logs`, {}, { origin: 'https://evil.com' })).statusCode).toBe(403)
  })
  it('nobody can prepare a login for themselves', async () => { const auth = readyAuth(f.ctx, READY, http), b = home(await buildApi(f.ctx, auth, O)); expect((await b.go('POST', '/p/access', { id: BEN })).statusCode).toBe(400); expect((await b.go('DELETE', `/p/access/${ANNA}`)).statusCode).toBe(400); expect((await b.go('GET', '/p/access')).json().users).toEqual([]); expect(auth.conf.data.users).toHaveLength(2) })
  it('can go through the setup again, only with the new code, or call it off', async () => {
    const auth = readyAuth(f.ctx, READY, http), app = await buildApi(f.ctx, auth, O), b = home(app), old = auth.code; auth.onToken = vi.fn(); await b.go('POST', '/p/access/setup')
    expect((await b.go('GET', '/p/session')).json().state).toBe('setup'); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(401); expect((await b.go('GET', '/p/setup')).statusCode).toBe(401); expect((await b.go('POST', '/p/setup/code', { code: old })).statusCode).toBe(400)
    await b.go('POST', '/p/setup/cancel'); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(200)
    await b.go('POST', '/p/access/setup'); expect((await b.go('POST', '/p/setup/code', { code: auth.code })).statusCode).toBe(200); expect((await b.go('GET', '/p/setup')).json()).toMatchObject({ redo: true, ready: false, mode: 'local' }); expect((await b.go('POST', '/p/setup/token', { token: TOKEN })).statusCode).toBe(400)
    await b.go('POST', '/p/setup/hosting', { mode: 'public', url: 'https://bot.example.com', zone: 'UTC' }); const go = new URL((await b.go('POST', '/p/setup/login', { secret: SECRET })).json().go), c = browser(app), s = new URL((await c.go('GET', go.pathname + go.search)).headers.location as string).searchParams.get('state')
    expect(auth.conf.public).toBe(false); await c.go('GET', `/auth/callback?code=c&state=${s}`); expect(auth.conf.public).toBe(true); expect((await c.go('GET', '/p/session')).json()).toMatchObject({ state: 'ok', login: true }); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(403); expect(auth.onToken).not.toHaveBeenCalled()
  })
})
it('forged login cookies are worthless', async () => { const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)); for (const c of ['s.v.0.9999999999999.x', 's.v.1.9999999999999.', 's', '....']) expect((await b.go('GET', '/auth/callback?code=c&state=s', undefined, { cookie: `__Host-login=${c}` })).headers.location).toBe('/?login=expired') })
describe('public', () => {
  it('answers only through the known proxy and under its own name', async () => {
    const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O), 'bot.example.com'), code = (h: Record<string, string>, ip?: string) => b.go('GET', '/p/session', undefined, h, ip).then(r => r.statusCode)
    expect(await code({})).toBe(200); expect(await code({}, '8.8.8.8')).toBe(403); expect(await code({}, '192.168.1.5')).toBe(403); expect(await code({ host: 'localhost' })).toBe(403); expect(await code({ host: '127.0.0.1:8080' })).toBe(403)
    expect((await b.login(OWNER)).headers.location).toBe('/'); const c = b.raw.find(x => x.startsWith('__Host-session='))!; expect(c).toContain('; Secure'); const r = await b.go('GET', '/p/guilds'); expect(r.statusCode).toBe(200); expect(r.headers['strict-transport-security']).toBeTruthy()
  })
  it('can go through the setup again from the internet, also to another domain', async () => {
    const auth = readyAuth(f.ctx, PUBLIC, http), app = await buildApi(f.ctx, auth, O), b = browser(app); await b.login(OWNER); expect((await b.go('POST', '/p/access/setup')).statusCode).toBe(200)
    expect((await b.go('GET', '/p/session')).json().state).toBe('setup'); expect((await b.go('GET', '/p/session', undefined, {}, '8.8.8.8')).statusCode).toBe(403); expect((await b.go('GET', '/p/guilds')).statusCode).toBe(401)
    await b.go('POST', '/p/setup/cancel'); expect((await b.go('GET', '/p/session')).json().state).toBe('ok')
  })
  it('may move to another domain when it needs a token', async () => {
    const auth = readyAuth(f.ctx, PUBLIC, http); auth.needToken = 'bad'; const c = browser(await buildApi(null, auth, O), 'new.example.com'); expect((await c.go('GET', '/p/setup/ping')).json().host).toBe('new.example.com')
    auth.needToken = null; expect((await c.go('GET', '/p/setup/ping')).statusCode).toBe(403)
  })
  it('listens for the home network again after the setup', async () => {
    vi.stubEnv('PANEL_PORT', '18473'); const auth = readyAuth(f.ctx, PUBLIC, http), web = await startWeb(auth)
    try { expect(web.address).toBe('http://127.0.0.1:18473'); auth.conf.data = { ...READY, url: 'http://localhost:18473' }; await auth.onHosting(); expect(web.address).toBe('http://0.0.0.0:18473'); expect((await fetch('http://127.0.0.1:18473/p/session')).status).toBe(200) } finally { await web.close(); vi.unstubAllEnvs() }
  })
  it('lets no page load from elsewhere or stand in a frame', async () => {
    const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O)), csp = async (p: string) => (await b.go('GET', p)).headers['content-security-policy']
    for (const p of ['/', '/app/', '/p/session']) { expect(await csp(p)).toContain("connect-src 'self';"); expect(await csp(p)).toContain("frame-ancestors 'none'") }
  })
  it('can trust a whole network of proxies', async () => { vi.stubEnv('PANEL_PROXIES', '172.18.0.0/24'); const b = browser(await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O), 'bot.example.com'); expect((await b.go('GET', '/p/session', undefined, {}, '172.18.0.9')).statusCode).toBe(200); expect((await b.go('GET', '/p/session')).statusCode).toBe(403); vi.unstubAllEnvs() })
  it('counts tries per visitor, and nobody can pretend to be someone else', async () => {
    const app = await buildApi(f.ctx, readyAuth(f.ctx, PUBLIC, http), O), at = (xff: string) => browser(app, 'bot.example.com', { 'x-forwarded-for': xff }).go('GET', '/auth/login').then(r => r.statusCode)
    for (let n = 0; n < 20; n++) await at(`1.2.3.${n}, 8.8.8.8`); expect(await at('9.9.9.9, 8.8.8.8')).toBe(429); expect(await at('7.7.7.7')).toBe(302)
  })
})
describe('setup', () => {
  const fresh = async (path: string | null = null) => { const conf = new ConfigStore(path, ''), auth = new Auth(f.ctx.db, conf, http); conf.offerPublic = true; auth.needToken = ''; const app = await buildApi(null, auth, O); return { conf, auth, app, b: browser(app), at: browser(app, '192.168.1.9:8080', {}) } }
  it('runs from the code to the owner, and is closed afterwards', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'setup-')), { conf, auth, app, b } = await fresh(join(dir, 'config.json')), started = vi.fn(); auth.onToken = started
    expect((await b.go('GET', '/p/session')).json().state).toBe('setup'); expect((await b.go('POST', '/p/setup/code', { code: 'AAAAA-AAAAA-AAAAA-AAAAA' })).statusCode).toBe(400); expect((await b.go('GET', '/p/setup')).statusCode).toBe(401)
    expect((await b.go('POST', '/p/setup/code', { code: auth.code.toLowerCase().replace(/-/g, ' ') })).statusCode).toBe(200)
    discord['/applications/@me'] = { body: { id: OWNER, flags: 0 } }; expect((await b.go('POST', '/p/setup/token', { token: TOKEN })).json().bot.missing).toHaveLength(3); discord['/applications/@me'] = { body: { id: OWNER, flags: FLAGS, redirect_uris: [] } }
    expect((await b.go('POST', '/p/setup/token', { token: TOKEN })).json().bot.missing).toEqual([])
    expect((await b.go('POST', '/p/setup/hosting', { mode: 'public', url: 'https://bot.example.com/', zone: 'Europe/Vienna' })).json().redirect).toBe('https://bot.example.com/auth/callback')
    expect((await b.go('POST', '/p/setup/login', { secret: SECRET })).json().error).toContain('redirect'); discord['/applications/@me'] = { body: { id: OWNER, flags: FLAGS, redirect_uris: ['https://bot.example.com/auth/callback'] } }
    const page = await b.go('GET', '/p/setup'); expect(page.body).not.toContain(TOKEN)
    const go = (await b.go('POST', '/p/setup/login', { secret: SECRET })).json().go, state = new URL((await b.go('GET', new URL(go).pathname + new URL(go).search)).headers.location as string).searchParams.get('state')
    expect(conf.ready).toBe(false); as(BEN); expect((await b.go('GET', `/auth/callback?code=c&state=${state}`)).headers.location).toBe('/')
    expect(started).toHaveBeenCalledTimes(1); expect(conf.data.users).toEqual([{ id: BEN, name: 'someone', owner: true }]); expect((await b.go('GET', '/p/session')).json().state).toBe('starting')
    expect((await browser(app).go('POST', '/p/setup/code', { code: auth.code })).statusCode).toBe(400)
    const again = new ConfigStore(join(dir, 'config.json'), ''); expect(again.ready).toBe(true); expect(again.token).toBe(TOKEN); if (process.platform !== 'win32') expect(statSync(join(dir, 'config.json')).mode & 0o77).toBe(0)
    writeFileSync(join(dir, 'config.json'), '{broken'); expect(() => new ConfigStore(join(dir, 'config.json'), '')).toThrow(); expect(readFileSync(join(dir, 'config.json'), 'utf8')).toBe('{broken')
  })
  it('is over after two steps at home', async () => {
    const { conf, auth, at: b } = await fresh(), started = vi.fn(), send = () => b.go('POST', '/p/setup/hosting', { mode: 'local', url: 'http://192.168.1.9:8080/', zone: 'Europe/Vienna' }); auth.onToken = started; expect((await send()).statusCode).toBe(401)
    await b.go('POST', '/p/setup/code', { code: auth.code }); expect((await send()).json().error).toContain('token'); expect(conf.ready).toBe(false); await b.go('POST', '/p/setup/token', { token: TOKEN })
    expect((await send()).json()).toEqual({ done: true }); expect(started).toHaveBeenCalledTimes(1); expect(conf.data).toMatchObject({ token: TOKEN, mode: 'local', url: 'http://192.168.1.9:8080', zone: 'Europe/Vienna' }); expect((await b.go('GET', '/p/session')).json().state).toBe('starting'); expect((await b.go('POST', '/p/setup/code', { code: auth.code })).statusCode).toBe(400)
  })
  it('does not lock out the browser that finishes it', async () => {
    const { conf, auth, app } = await fresh(), b = browser(app, 'nas:8080', {}), send = (url: string) => b.go('POST', '/p/setup/hosting', { mode: 'local', url, zone: 'UTC' }); await b.go('POST', '/p/setup/code', { code: auth.code }); await b.go('POST', '/p/setup/token', { token: TOKEN })
    expect((await send('http://192.168.1.9:8080')).json().error).toContain('nas:8080'); expect(conf.ready).toBe(false); expect((await send('http://nas:8080')).json()).toEqual({ done: true }); expect((await b.go('GET', '/p/session')).statusCode).toBe(200)
  })
  it('tells the two kinds of Apache apart', () => { const on = (...l: string[]) => kind('Apache/2.4 (Fedora)', p => l.includes(String(p))); expect(on('/etc/httpd')).toBe('httpd'); expect(on('/etc/apache2')).toBe('apache'); expect(on()).toBe('apache') })
  it('a wrong secret changes nothing', async () => {
    const { conf, auth, b } = await fresh(); await b.go('POST', '/p/setup/code', { code: auth.code }); await b.go('POST', '/p/setup/token', { token: TOKEN }); await b.go('POST', '/p/setup/hosting', { mode: 'public', url: 'https://bot.example.com', zone: 'UTC' })
    const go = new URL((await b.go('POST', '/p/setup/login', { secret: SECRET })).json().go), state = new URL((await b.go('GET', go.pathname + go.search)).headers.location as string).searchParams.get('state'); discord['/oauth2/token'] = { status: 401, body: { error: 'invalid_client' } }
    expect((await b.go('GET', `/auth/callback?code=c&state=${state}`)).headers.location).toBe('/?login=secret'); expect(conf.ready).toBe(false); expect((await b.go('GET', '/p/setup')).json().url).toBe('https://bot.example.com'); expect((await b.go('GET', go.pathname + go.search)).headers.location).toBe('/')
  })
  it('does not offer the public panel while it is switched off, but keeps one that is public', async () => {
    const { conf, auth, at: b } = await fresh(); conf.offerPublic = false; await b.go('POST', '/p/setup/code', { code: auth.code }); await b.go('POST', '/p/setup/token', { token: TOKEN }); expect((await b.go('GET', '/p/setup')).json().publicMode).toBe(false)
    const url = 'https://bot.example.com'; for (const [p, body] of [['hosting', { mode: 'public', url, zone: 'UTC' }], ['check', { mode: 'public', url }], ['proxy', { url, proxy: 'caddy', target: '127.0.0.1:8080' }]] as const) { const r = await b.go('POST', `/p/setup/${p}`, body); expect(r.statusCode, p).toBe(400); expect(r.json().error).toContain('not available yet') }
    expect((await b.go('POST', '/p/setup/hosting', { mode: 'local', url: 'http://192.168.1.9:8080', zone: 'UTC' })).json().done).toBe(true)
    const old = readyAuth(f.ctx, PUBLIC, http); old.conf.offerPublic = false; const c = browser(await buildApi(f.ctx, old, O)); expect((await c.go('GET', '/p/guilds')).statusCode).toBe(401); await c.login(OWNER); expect((await c.go('GET', '/p/guilds')).statusCode).toBe(200); expect((await c.go('GET', '/p/access')).json().publicMode).toBe(true)
  })
  it('remembers the proxy of a public panel', async () => {
    const { conf, auth, app, b } = await fresh(); await b.go('POST', '/p/setup/code', { code: auth.code }); await b.go('POST', '/p/setup/token', { token: TOKEN }); await b.go('POST', '/p/setup/hosting', { mode: 'public', url: 'https://bot.example.com', zone: 'UTC' })
    const go = new URL((await b.go('POST', '/p/setup/login', { secret: SECRET })).json().go), c = browser(app, 'bot.example.com', { 'x-forwarded-for': '8.8.8.8' }), a = await c.go('GET', go.pathname + go.search, undefined, {}, '127.0.0.7'), state = new URL(a.headers.location as string).searchParams.get('state'); expect(c.raw.find(x => x.startsWith('__Host-login='))).toContain('Secure')
    await c.go('GET', `/auth/callback?code=c&state=${state}`, undefined, {}, '127.0.0.7'); expect(conf.data.proxies).toEqual(['127.0.0.7']); expect((await c.go('GET', '/p/session', undefined, {}, '127.0.0.7')).json().state).toBe('starting'); expect((await c.go('GET', '/p/session')).statusCode).toBe(403)
  })
  it('asks only for the token when that no longer works', async () => {
    const auth = readyAuth(f.ctx, READY, http), started = vi.fn(); auth.needToken = 'bad'; auth.onToken = started; const b = browser(await buildApi(null, auth, O), 'localhost:8099', {}); expect((await b.go('GET', '/p/session')).json().state).toBe('setup'); await b.go('POST', '/p/setup/code', { code: auth.code })
    expect((await b.go('POST', '/p/setup/token', { token: TOKEN })).json().done).toBe(true); expect(started).toHaveBeenCalled(); expect(auth.conf.token).toBe(TOKEN); expect(auth.conf.data.users).toHaveLength(2)
  })
  it('refuses unsafe addresses', async () => {
    const { auth, at: b } = await fresh(); await b.go('POST', '/p/setup/code', { code: auth.code }); const at = async (mode: string, url: string) => (await b.go('POST', '/p/setup/hosting', { mode, url, zone: 'UTC' })).statusCode
    for (const [m, u] of [['public', 'http://bot.example.com'], ['public', 'https://1.2.3.4'], ['public', 'https://bot.example.com/x'], ['public', 'https://u:p@bot.example.com'], ['public', 'https://localhost'], ['local', 'http://8.8.8.8:8080'], ['local', 'http://bot.example.com'], ['local', 'javascript:alert(1)'], ['local', 'x']] as const) expect(await at(m, u), u).toBe(400)
    expect((await b.go('POST', '/p/setup/proxy', { url: 'https://a.example.com', proxy: 'apache', target: 'x:1\nInclude /etc/passwd' })).statusCode).toBe(400)
  })
  const until = async (b: ReturnType<typeof browser>, code: string, mode: string, url: string, h: Record<string, string> = {}) => { await b.go('POST', '/p/setup/code', { code }); await b.go('POST', '/p/setup/token', { token: TOKEN }); const r = await b.go('POST', '/p/setup/hosting', { mode, url, zone: 'UTC' }, h); if (r.statusCode !== 200) return r.json().error as string; const go = new URL((await b.go('POST', '/p/setup/login', { secret: SECRET })).json().go); return { path: go.pathname + go.search } }
  const finish = async (b: ReturnType<typeof browser>, path: string, h: Record<string, string> = {}) => { const s = new URL((await b.go('GET', path, undefined, h)).headers.location as string).searchParams.get('state'); return (await b.go('GET', `/auth/callback?code=c&state=${s}`, undefined, h)).headers.location }
  it('is not saved when the web server hides the name, or a local panel is opened from outside', async () => {
    const a = await fresh(), p = await until(a.at, a.auth.code, 'public', 'https://bot.example.com') as { path: string }; expect(await finish(a.at, p.path)).toBe('/?login=host'); expect(a.conf.ready).toBe(false)
    const c = await fresh(); expect(await until(c.at, c.auth.code, 'local', 'http://192.168.1.9:8080', { 'x-forwarded-for': '8.8.8.8' })).toContain('outside'); expect(c.conf.ready).toBe(false)
  })
  it('cannot be blocked by strangers behind the same proxy', async () => {
    const { auth, app, b } = await fresh(), bad = browser(app, 'bot.example.com', { 'x-forwarded-for': '9.9.9.9' }); let last = 0; for (let n = 0; n < 300; n++) last = (await bad.go('POST', '/p/setup/code', { code: 'x' })).statusCode; expect(last).toBe(429)
    const p = await until(b, auth.code, 'public', 'https://bot.example.com') as { path: string }; expect(await finish(b, p.path)).toBe('/')
  })
  it('keeps everybody else when the bot moves to another application', async () => {
    const auth = readyAuth(f.ctx, PUBLIC, http); auth.needToken = 'bad'; discord['/applications/@me'] = { body: { id: BEN, flags: FLAGS } }; const b = browser(await buildApi(null, auth, O)), p = await until(b, auth.code, 'public', 'https://bot.example.com') as { path: string }
    as(ANNA); await finish(b, p.path); expect(auth.conf.data.app).toBe(BEN); expect(auth.conf.data.users!.map(u => [u.id, u.owner])).toEqual([[OWNER, true], [ANNA, true]])
  })
  it('starts with the same token once the missing switches are on', async () => {
    const auth = readyAuth(f.ctx, READY, http), started = vi.fn(); auth.needToken = 'switches'; auth.tokenBad = false; auth.onToken = started; const b = browser(await buildApi(null, auth, O), 'localhost:8099', {}); await b.go('POST', '/p/setup/code', { code: auth.code }); discord['/applications/@me'] = { body: { id: OWNER, flags: 0 } }
    expect((await b.go('GET', '/p/setup')).json().bot.missing).toHaveLength(3); expect((await b.go('POST', '/p/setup/token', { token: '' })).json().done).toBe(false); discord['/applications/@me'] = { body: { id: OWNER, flags: FLAGS } }; expect((await b.go('POST', '/p/setup/token', { token: '' })).json().done).toBe(true); expect(started).toHaveBeenCalled()
  })
  it('is not reachable from the internet', async () => { const { b } = await fresh(); expect((await b.go('GET', '/p/session', undefined, {}, '8.8.8.8')).statusCode).toBe(403) })
  it('writes settings for each web server', () => {
    const found = { windows: false, docker: false, mods: ['proxy'] }; for (const p of ['apache', 'httpd', 'nginx', 'caddy', 'other'] as const) { const c = proxyConfig(p, 'bot.example.com', '127.0.0.1:8080', found); expect(c.text).toContain('bot.example.com'); expect(c.text).toContain('127.0.0.1:8080') }
    expect(proxyConfig('apache', 'a.b', 'x:1', found).commands[0]).toBe('sudo a2enmod proxy'); expect(proxyConfig('apache', 'a.b', 'x:1', { ...found, mods: [] }).commands[0]).toBe('sudo a2ensite a.b'); for (const x of [null, { ...found, docker: true }]) expect(proxyConfig('apache', 'a.b', 'x:1', x).commands[0]).toBe('sudo a2enmod proxy proxy_http ssl headers')
  })
})
it('guards hosts', () => { expect(sameSite({ host: '1.2.3.4' }, 'GET', ['a.b'], false)).toBe(false); expect(sameSite({}, 'GET', null)).toBe(false); expect(allowedIp('::ffff:10.0.0.1', '10.0.0.0/8')).toBe(true) })
