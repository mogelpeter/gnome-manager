import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { version } from '../../package.json'
import { type Config, ConfigStore, time, validZone } from '../config.ts'
import { type Ctx, UserError } from '../ctx.ts'
import type { Db } from '../db.ts'
import { detect, type Proxy, proxyConfig } from '../lib/host.ts'
import { allowedIp, forwarded, Limit, plainIp, PRIVATE, sameSite } from './guard.ts'

export interface User { id: string; name: string; avatar: string | null; owner: boolean }
/** Whoever opens a panel that only the home network can reach. There is no login, so nobody is known by name. */
const HOME_USER: User = { id: '', name: '', avatar: null, owner: true }
declare module 'fastify' { interface FastifyRequest { user: User | null } interface FastifyContextConfig { /** Reachable without a login. */ open?: boolean; /** Only for owners. */ owner?: boolean } }

/** Who is behind the current request, for the reason in Discord's audit log. */
export const actor = new AsyncLocalStorage<User>()
export const why = () => { const u = actor.getStore(); return u?.name ? `Web panel: ${u.name}` : 'Through the web panel' }

const API = 'https://discord.com/api/v10', DAY = 864e5
const secret = () => randomBytes(32).toString('base64url'), hash = (s: string) => createHash('sha256').update(s).digest('hex')
const equal = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
const cookie = (r: FastifyRequest, name: string) => { for (const p of (r.headers.cookie ?? '').split(';')) { const i = p.indexOf('='); if (p.slice(0, i).trim() === name) return p.slice(i + 1).trim() } return '' }
/** 100 random bits, without letters that look alike. */
const newCode = () => [...randomBytes(20)].map((b, i) => (i && i % 5 === 0 ? '-' : '') + 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/
/** Names that exist only at home. Others are allowed there with https. */
const HOME = /^(localhost|[a-z0-9-]+|[a-z0-9.-]+\.(local|lan|home|internal|intranet|localdomain|home\.arpa|fritz\.box))$/
const INTENTS: [string, number][] = [['Presence Intent', 3 << 12], ['Server Members Intent', 3 << 14], ['Message Content Intent', 3 << 18]]

type Bot = { app: string; name: string; avatar: string | null; missing: string[]; servers: number; redirects: string[] | null }
export class Auth {
  /** Needed once to open the setup. It is only written to the log of the bot, so whoever finds the page first cannot take it over. */
  code = newCode()
  /** Set while the bot cannot connect: the reason. */
  needToken: string | null = null
  /** False when the token itself is fine, but switches in the Developer Portal are off. */
  tokenBad = true
  port = 8080
  /** Private addresses, or what PANEL_ALLOW says. */
  allow = PRIVATE
  onToken: () => void = () => {}
  /** The setup is saved, so the panel may have to listen on another address. */
  onHosting: () => unknown = () => {}
  private draft: Config = {}
  private setups = new Map<string, number>()
  private tickets = new Map<string, number>()
  private tries = new Limit(20)
  private codes = new Limit(10)
  private readonly key = randomBytes(32)
  private readonly here = secret()
  constructor(readonly db: Db, readonly conf: ConfigStore, private http: typeof fetch = fetch) {}

  /** Set by the panel to go through the setup again. The bot keeps running, and a restart calls it off. */
  redo = false
  get setup() { return !this.conf.ready || this.needToken !== null || this.redo }
  /** The rules of the finished setup count: who may ask, and under which name. A public panel that needs a token may get a new domain, so there the code protects it. */
  get strict() { return this.conf.ready && !this.redo && !(this.conf.public && this.needToken !== null) }
  announce() { if (this.setup) console.log(`Setup: open the panel and enter this code: ${this.code}`) }

  // ----- cookies and sessions -----
  private name(n: string) { return this.conf.ready && this.conf.https ? `__Host-${n}` : n }
  private set(reply: FastifyReply, n: string, v: string, age: number, https = this.conf.ready && this.conf.https) { reply.header('set-cookie', `${https ? '__Host-' : ''}${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${https ? '; Secure' : ''}`) }
  /** Only a hash is stored: a copy of the database does not let anyone in. */
  open(u: { id: string; name: string; avatar: string | null }) { const s = secret(), now = Date.now(); this.db.run('DELETE FROM sessions WHERE expires<? OR seen<?', now, now - 7 * DAY); this.db.run('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)', hash(s), u.id, u.name, u.avatar, now, now, now + 30 * DAY); return s }
  user(r: FastifyRequest): User | null {
    if (this.setup) return null
    if (!this.conf.public) return HOME_USER
    const s = cookie(r, this.name('session'))
    if (!s) return null
    const now = Date.now(), row = this.db.get<{ id: string; user: string; name: string; avatar: string | null; seen: number }>('SELECT id,user,name,avatar,seen FROM sessions WHERE id=? AND expires>? AND seen>?', hash(s), now, now - 7 * DAY)
    const known = row && this.conf.data.users!.find(u => u.id === row.user)
    if (!row || !known) return null
    if (now - row.seen > 3e5) this.db.run('UPDATE sessions SET seen=? WHERE id=?', now, row.id)
    return { id: row.user, name: row.name, avatar: row.avatar, owner: known.owner }
  }
  /** Does the visitor come from outside, through a proxy? */
  outside(r: FastifyRequest) { return forwarded(r.headers).some(ip => !allowedIp(ip, this.allow)) }
  /** Before the setup is finished the proxy is unknown, so its visitors are told apart by what it says. */
  visitor(r: FastifyRequest) { return this.strict ? r.ip : (forwarded(r.headers).at(-1) ?? r.ip) }
  inSetup(r: FastifyRequest) { const s = cookie(r, 'setup'); return this.setup && !!s && (this.setups.get(hash(s)) ?? 0) > Date.now() }

  // ----- Discord -----
  private async ask<T>(path: string, init: RequestInit): Promise<{ status: number; body: T }> {
    const r = await this.http(API + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) }).catch(() => { throw new UserError('Discord cannot be reached. Please try again in a moment.') })
    return { status: r.status, body: (await r.json().catch(() => ({}))) as T }
  }
  private async bot(token: string): Promise<Bot> {
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new UserError('This is not a bot token. Copy it from the “Bot” page in the Developer Portal.')
    const h = { headers: { authorization: `Bot ${token}` } }
    const [me, app, servers] = await Promise.all([this.ask<{ username: string; id: string; avatar: string | null }>('/users/@me', h), this.ask<{ id: string; flags?: number; redirect_uris?: string[] }>('/applications/@me', h), this.ask<unknown[]>('/users/@me/guilds', h)])
    if (me.status === 401 || app.status === 401) throw new UserError('Discord does not accept this token. Create a new one with “Reset Token” and copy it completely.')
    if (me.status !== 200 || app.status !== 200) throw new UserError('Discord did not answer as expected. Please try again in a moment.')
    return { app: app.body.id, name: me.body.username, avatar: me.body.avatar ? `https://cdn.discordapp.com/avatars/${me.body.id}/${me.body.avatar}.png?size=128` : null, missing: INTENTS.filter(([, bits]) => !((app.body.flags ?? 0) & bits)).map(([n]) => n), servers: Array.isArray(servers.body) ? servers.body.length : 0, redirects: app.body.redirect_uris ?? null }
  }
  private sign(s: string) { return createHmac('sha256', this.key).update(s).digest('base64url') }
  /** Sends the browser to Discord. The answer counts only in the same browser and within ten minutes. All of it is in the signed cookie, so strangers cannot fill up any list here. */
  private leave(reply: FastifyReply, c: Config, setup: boolean) {
    const state = secret(), verifier = secret(), data = [state, verifier, setup ? 1 : 0, Date.now() + 6e5].join('.')
    this.set(reply, 'login', `${data}.${this.sign(data)}`, 600, c.url!.startsWith('https:'))
    return reply.redirect(`https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: c.app!, response_type: 'code', scope: 'identify', redirect_uri: `${c.url}/auth/callback`, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })}`)
  }
  private started(r: FastifyRequest, state: string) {
    for (const c of [cookie(r, '__Host-login'), cookie(r, 'login')]) {
      const i = c.lastIndexOf('.'), data = c.slice(0, i), [s, verifier, setup, until] = data.split('.')
      if (i > 0 && equal(c.slice(i + 1), this.sign(data)) && s && equal(s, state) && Number(until) > Date.now()) return { verifier: verifier!, setup: setup === '1' }
    }
    return null
  }
  private async identify(c: Config, code: string, verifier: string) {
    const auth = { authorization: `Basic ${Buffer.from(`${c.app}:${c.secret}`).toString('base64')}` }
    const t = await this.ask<{ access_token?: string; error?: string }>('/oauth2/token', { method: 'POST', headers: auth, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${c.url}/auth/callback`, code_verifier: verifier }) })
    if (t.body.error === 'invalid_client') return 'secret' as const
    if (!t.body.access_token) { console.error('[login]', t.status, t.body.error); return 'failed' as const }
    const me = await this.ask<{ id?: string; username: string; global_name: string | null; avatar: string | null }>('/users/@me', { headers: { authorization: `Bearer ${t.body.access_token}` } })
    // The name is all that is needed, so the access is given back at once.
    void this.ask('/oauth2/token/revoke', { method: 'POST', headers: auth, body: new URLSearchParams({ token: t.body.access_token }) }).catch(() => {})
    if (!me.body.id) return 'failed' as const
    return { id: me.body.id, name: me.body.global_name || me.body.username, avatar: me.body.avatar ? `https://cdn.discordapp.com/avatars/${me.body.id}/${me.body.avatar}.png?size=64` : null }
  }

  routes(app: FastifyInstance, ctx: Ctx | null, allow: string, names: string[]) {
    const open = { config: { open: true }, bodyLimit: 16_384 }, owner = { config: { owner: true }, bodyLimit: 16_384 }
    this.allow = allow
    const limit = (r: FastifyRequest, l = this.tries) => { if (!l.hit(this.visitor(r))) throw Object.assign(new Error('Too many tries. Please wait a minute.'), { statusCode: 429 }) }
    /** After the config is saved: the setup closes, and a bot that was waiting starts. */
    const done = () => { this.setups.clear(); this.tickets.clear(); this.draft = {}; this.redo = false; void this.onHosting(); if (this.needToken !== null) { this.needToken = null; this.onToken() } }
    app.get('/p/session', open, r => ({ state: this.setup ? 'setup' : !r.user ? 'login' : ctx ? 'ok' : 'starting', version: r.user ? version : null, zone: r.user ? time.zone : null, user: r.user, login: this.conf.public, redo: this.redo }))

    // ----- login -----
    app.get('/auth/login', open, (r, reply) => {
      const ticket = (r.query as { ticket?: string }).ticket
      if (ticket) {
        const until = this.tickets.get(ticket); this.tickets.delete(ticket)
        if (!this.setup || !until || until < Date.now()) return reply.redirect('/')
        // The address may be another one than before, and cookies do not move along.
        const s = secret(); this.setups.set(hash(s), Date.now() + 36e5); this.set(reply, 'setup', s, 3600, false)
        return this.leave(reply, this.draft, true)
      }
      limit(r)
      if (this.setup || !this.conf.public) return reply.redirect('/')
      const c = this.conf.data
      // Cookies belong to one address, and Discord always comes back to this one.
      if (r.headers.host?.toLowerCase() !== new URL(c.url!).host) return reply.redirect(`${c.url}/auth/login`)
      return this.leave(reply, c, false)
    })
    app.get('/auth/callback', open, async (r, reply) => {
      const q = r.query as { code?: string; state?: string }, state = typeof q.state === 'string' ? q.state : '', l = this.started(r, state)
      if (!l) { limit(r); return reply.redirect('/?login=expired') }
      this.set(reply, 'login', '', 0, cookie(r, '__Host-login') !== '')
      if (typeof q.code !== 'string') return reply.redirect('/?login=cancelled')
      if (l.setup !== this.setup || (!l.setup && !this.conf.public)) return reply.redirect('/')
      const c = l.setup ? { ...this.draft } : this.conf.data, who = await this.identify(c, q.code, l.verifier)
      if (typeof who === 'string') return reply.redirect(`/?login=${who}`)
      if (l.setup) {
        // The setup ends only after a login that worked, so nobody can lock themselves out. Whoever did it is the owner.
        if (!this.setup) return reply.redirect('/')
        // From the next request on the rules of the panel count. If this one would break them, everybody would be locked out.
        if (r.headers.host?.toLowerCase() !== new URL(c.url!).host) return reply.redirect('/?login=host')
        const peer = plainIp(r.socket.remoteAddress ?? '127.0.0.1')
        // Docker gives out new addresses when containers are made again, but from the same network.
        const proxy = existsSync('/.dockerenv') && /^\d+(\.\d+){3}$/.test(peer) ? peer.replace(/\d+$/, '0/24') : peer
        this.conf.save({ ...c, users: [...(this.conf.data.users ?? []).filter(u => u.id !== who.id), { id: who.id, name: who.name, owner: true }], proxies: [proxy] })
        done()
        console.log(`Setup finished by ${who.name} (${who.id})`)
      } else if (!c.users!.some(u => u.id === who.id)) { console.warn(`[login] refused: ${who.name} (${who.id}) from ${r.ip}`); return reply.redirect('/?login=denied') }
      console.log(`[login] ${who.name} (${who.id}) from ${r.ip}`)
      this.set(reply, 'session', this.open(who), 30 * 86400)
      return reply.redirect('/')
    })
    app.post('/auth/logout', open, (r, reply) => { const s = cookie(r, this.name('session')); if (s) this.db.run('DELETE FROM sessions WHERE id=?', hash(s)); this.set(reply, 'session', '', 0); return { ok: true } })

    // ----- setup -----
    const step = (r: FastifyRequest) => { if (!this.inSetup(r)) throw Object.assign(new Error('Please enter the setup code first.'), { statusCode: 401 }) }
    const cur = (): Config => { const { token: _t, ...rest } = this.conf.data; return { ...rest, ...this.draft } }, token = () => this.draft.token || (this.needToken === null || !this.tokenBad ? this.conf.token : '')
    app.post('/p/setup/code', open, (r, reply) => {
      limit(r, this.codes)
      if (!this.setup) throw new UserError('The setup is already finished.')
      const { code } = z.object({ code: z.string().max(100) }).parse(r.body)
      if (!equal(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), this.code.replace(/-/g, ''))) { console.warn(`[setup] wrong code from ${r.ip}`); throw new UserError('This code is wrong. It is in the log of the bot, and changes with every start.') }
      const s = secret(); this.setups.set(hash(s), Date.now() + 36e5); this.set(reply, 'setup', s, 3600, false)
      return { ok: true }
    })
    app.get('/p/setup', open, async r => {
      step(r)
      const c = cur(), t = token(), found = await detect(r.headers)
      return { reason: this.needToken, bot: t ? await this.bot(t).catch(e => ({ error: (e as Error).message })) : null, mode: c.mode ?? null, publicMode: this.conf.mayBePublic, url: c.url ?? null, zone: c.zone ?? null, port: this.port, ready: this.conf.ready && this.needToken !== null, redo: this.redo, found }
    })
    // Calls off only what the panel itself has asked for. The bot was never without its settings, so no code is needed.
    app.post('/p/setup/cancel', open, () => { if (this.redo && this.needToken === null) { this.redo = false; this.setups.clear(); this.tickets.clear(); this.draft = {} } return { ok: true } })
    app.post('/p/setup/token', open, async r => {
      step(r)
      if (this.needToken === null) throw new UserError('The bot is already connected.')
      const t = z.object({ token: z.string().trim().max(200) }).parse(r.body).token || token(), b = await this.bot(t)
      if (b.missing.length) return { bot: b, done: false }
      // The rest of the setup is still valid when only the token is new.
      if (this.conf.ready && (!this.conf.public || this.conf.data.app === b.app)) { if (t !== this.conf.token) this.conf.save({ token: t }); done(); return { bot: b, done: true } }
      this.draft = { ...cur(), ...(t !== this.conf.token && { token: t }), app: b.app, secret: undefined }
      return { bot: b, done: false }
    })
    const closed = () => { if (!this.conf.mayBePublic) throw new UserError('The public panel is not available yet. Choose “Only my network”.') }
    const address = (mode: 'local' | 'public', url: string) => {
      let u: URL
      try { u = new URL(url) } catch { throw new UserError('Enter the complete address, for example https://bot.example.com') }
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) throw new UserError('Enter only the address, without a path.')
      const ip = /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)
      if (mode === 'public') { closed(); if (u.protocol !== 'https:') throw new UserError('A public panel needs https. Otherwise others could read along.'); if (!HOST.test(u.hostname)) throw new UserError('A public panel needs a domain name.') }
      else if (ip ? !allowedIp(u.hostname, PRIVATE) : !(HOME.test(u.hostname) || (u.protocol === 'https:' && HOST.test(u.hostname)))) throw new UserError('This is not an address in your own network. Choose “Public” instead.')
      return u
    }
    app.post('/p/setup/hosting', open, async r => {
      step(r)
      const b = z.object({ mode: z.enum(['local', 'public']), url: z.string().trim().max(300), zone: z.string().max(60).refine(validZone, 'Unknown time zone') }).parse(r.body)
      if (b.mode === 'local' && this.outside(r)) throw new UserError(this.conf.mayBePublic ? 'You opened this page from outside your network. Choose “Public”, or open it with the address of the computer at home.' : 'You opened this page from outside your network. Open it with the address of the computer at home.')
      const u = address(b.mode, b.url), c = { ...cur(), mode: b.mode, url: u.origin, zone: b.zone }
      if (b.mode === 'public') { this.draft = c; return { redirect: `${c.url}/auth/callback` } }
      // From the next request on only this name counts. The browser that is here now must not lock itself out.
      if (!sameSite(r.headers, r.method, [...names, u.hostname])) throw new UserError(`Open this page with the address you enter here, or enter the one you are using now: ${r.headers.host}`)
      const t = token(), bot = t ? await this.bot(t) : null
      if (!bot) throw new UserError('The token of the bot is missing.')
      if (bot.missing.length) throw new UserError(`Turn on in the Developer Portal: ${bot.missing.join(', ')}.`)
      if (!this.inSetup(r)) throw new UserError('The setup is already finished.')
      // At home that is all: no login, so nothing else can go wrong.
      this.conf.save({ ...c, proxies: [] }); this.db.run('DELETE FROM sessions'); done(); console.log('Setup finished: only the home network can open the panel, without a login.')
      return { done: true }
    })
    app.post('/p/setup/proxy', open, async r => { step(r); const b = z.object({ url: z.string().max(300), proxy: z.enum(['apache', 'httpd', 'nginx', 'caddy', 'other']), far: z.boolean().default(false), target: z.string().regex(/^[a-z0-9.-]{1,100}:\d{1,5}$/i, 'Invalid target') }).parse(r.body); return proxyConfig(b.proxy as Proxy, address('public', b.url).hostname, b.target, b.far ? null : await detect(r.headers)) })
    app.get('/p/setup/ping', open, r => ({ here: this.setup ? this.here : null, host: this.setup ? r.headers.host : null }))
    /** Does the address lead to this bot? Says only yes or no, so it cannot be used to look around in the network. */
    app.post('/p/setup/check', open, async r => {
      step(r)
      const u = address(...(({ mode, url }) => [mode, url] as const)(z.object({ mode: z.enum(['local', 'public']), url: z.string().max(300) }).parse(r.body)))
      const a = await this.http(`${u.origin}/p/setup/ping`, { redirect: 'error', signal: AbortSignal.timeout(6000) }).then(x => x.json()).catch(() => null) as { here?: string; host?: string } | null
      return { ok: a?.here === this.here, host: a?.host?.toLowerCase() === u.host }
    })
    app.post('/p/setup/login', open, async r => {
      step(r)
      const s = z.object({ secret: z.string().trim().regex(/^[\w-]{20,100}$/, 'This is not a client secret. Copy it from the “OAuth2” page.') }).parse(r.body).secret, c = cur(), t = token()
      if (!t) throw new UserError('The token of the bot is missing.')
      if (!c.mode || !c.url) throw new UserError('Choose first how the panel is reached.')
      const b = await this.bot(t)
      if (b.missing.length) throw new UserError(`Turn on in the Developer Portal: ${b.missing.join(', ')}.`)
      if (b.redirects && !b.redirects.includes(`${c.url}/auth/callback`)) throw new UserError('The redirect address is not saved in the Developer Portal yet. Add it there exactly as shown, and press “Save Changes”.')
      this.draft = { ...c, app: b.app, secret: s }
      const ticket = secret(); this.tickets.clear(); this.tickets.set(ticket, Date.now() + 3e5)
      return { go: `${c.url}/auth/login?ticket=${ticket}` }
    })

    // ----- who may use the panel -----
    /** At home everybody may do everything, but nobody may give themselves a login for the time after it. */
    const people = () => { if (!this.conf.public) throw new UserError('There is no login in the home network.') }
    app.post('/p/access/setup', owner, () => { this.redo = true; this.code = newCode(); this.setups.clear(); this.announce(); return { ok: true } })
    app.get('/p/access', owner, () => { const n = Object.fromEntries(this.db.all<{ user: string; seen: number }>('SELECT user,MAX(seen) AS seen FROM sessions GROUP BY user').map(x => [x.user, x.seen])); return { mode: this.conf.data.mode, publicMode: this.conf.mayBePublic, url: this.conf.data.url, users: (this.conf.public ? this.conf.data.users! : []).map(u => ({ ...u, seen: n[u.id] ?? null })) } })
    app.post('/p/access', owner, async r => {
      people()
      const { id } = z.object({ id: z.string().trim().regex(/^\d{15,22}$/, 'Enter a Discord ID, or pick a member') }).parse(r.body), l = this.conf.data.users ?? []
      if (l.some(u => u.id === id)) throw new UserError('This person already has access.')
      const u = await ctx?.client.users.fetch(id).catch(() => null)
      if (!u || u.bot) throw new UserError('There is no person with this ID.')
      this.conf.save({ users: [...this.conf.data.users!, { id, name: u.displayName, owner: false }] }); console.log(`[access] ${r.user!.name} added ${u.username} (${id})`)
      return { ok: true }
    })
    app.delete('/p/access/:id', owner, r => {
      people()
      const { id } = r.params as { id: string }, u = this.conf.data.users?.find(x => x.id === id)
      if (!u) throw new UserError('This person has no access.')
      if (u.owner) throw new UserError('The owner cannot be removed.')
      this.conf.save({ users: this.conf.data.users!.filter(x => x.id !== id) }); this.db.run('DELETE FROM sessions WHERE user=?', id); console.log(`[access] ${r.user!.name} removed ${u.name} (${id})`)
      return { ok: true }
    })
    app.post('/p/access/logout', owner, () => { this.db.run('DELETE FROM sessions'); return { ok: true } })
  }
}
