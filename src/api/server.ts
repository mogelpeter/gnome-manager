import { existsSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import { DiscordAPIError } from 'discord.js'
import Fastify, { type FastifyServerOptions } from 'fastify'
import { ZodError } from 'zod'
import { type Ctx, UserError, work } from '../ctx.ts'
import { actor, type Auth } from './auth.ts'
import { allowedIp, headers, Limit, plainIp, PRIVATE, sameSite } from './guard.ts'
import { messageRoutes } from './messages.ts'
import { panelRoutes } from './panel.ts'
import { trouble } from '../lib/trouble.ts'

export type ApiOptions = { allow: string; names: string[]; web: string; server?: Pick<FastifyServerOptions, 'rewriteUrl'> }
/** Without `ctx` there is only the login and the setup: the bot is not connected yet. */
export async function buildApi(ctx: Ctx | null, auth: Auth, o: ApiOptions) {
  const { conf } = auth, proxies = () => process.env.PANEL_PROXIES ?? (conf.data.proxies ?? []).join(','), refused = new Set<string>()
  const isProxy = (ip: string) => conf.public && (allowedIp(ip, proxies()) || proxies().split(',').includes(plainIp(ip))), guests = new Limit(240)
  // Only the known proxy may say for whom it asks.
  const app = Fastify({ ...o.server, bodyLimit: 60 << 20, trustProxy: isProxy, routerOptions: { maxParamLength: 200 } })
  app.decorateRequest('user', null)
  app.addHook('onRequest', async (req, reply) => {
    reply.headers(headers(conf.ready && conf.https))
    const no = (code: number, message: string) => reply.code(code).send({ error: message })
    const peer = plainIp(req.socket.remoteAddress ?? '')
    if (conf.public && auth.strict) {
      if (!isProxy(peer) && refused.size < 20 && !refused.has(peer)) { refused.add(peer); console.warn(`[panel] refused ${peer}: only ${proxies()} may pass on visitors. If this is your web server, set PANEL_PROXIES to its address.`) }
      if (!isProxy(peer)) return no(403, 'Please use the public address of the panel.')
      if (!sameSite(req.headers, req.method, [new URL(conf.data.url!).hostname], false)) return no(403, 'Please use the public address of the panel.')
    } else {
      // During the setup the code protects the bot, and a public panel may be set up from outside.
      if (!(allowedIp(peer, o.allow) || (!auth.strict && isProxy(peer))) || (auth.strict && auth.outside(req))) return no(403, 'Access only from the home network.')
      if (!sameSite(req.headers, req.method, auth.strict ? [...o.names, new URL(conf.data.url!).hostname] : null)) return no(403, 'Access only from the home network.')
    }
    // Asks the matched route and not the text of the address, which can be written in many ways. What is not marked as open needs a login.
    const { url, config } = req.routeOptions, open = config?.open || url === undefined || url === '/*'
    req.user = auth.user(req)
    if (!req.user) { if (!guests.hit(auth.visitor(req)) && !auth.inSetup(req)) return no(429, 'Too many requests. Please wait a minute.'); if (!open) return no(401, 'Please log in.') }
    if (config?.owner && !req.user?.owner) return no(403, 'Only the owner may do this.')
    if (url !== '/*') reply.header('cache-control', 'no-store')
  })
  // A parameter given twice would arrive as a list, which nothing here expects.
  app.addHook('preValidation', async req => { const q = req.query as Record<string, unknown>; for (const k in q) if (Array.isArray(q[k])) q[k] = q[k].at(-1) })
  app.addHook('preHandler', (req, _reply, done) => { if (req.user) actor.run(req.user, done); else done() })
  // The live stream never ends, so a restart must not wait for it.
  const counts = (url: string) => !url.startsWith('/p/live')
  app.addHook('onRequest', async (req, reply) => { if (work.stopping) return reply.code(503).send({ error: 'The bot is restarting. Please try again in a moment.' }); if (counts(req.url)) { work.running++; reply.raw.once('close', () => { work.running-- }) } })
  app.setErrorHandler((e, req, reply) => {
    let code = 400, message: string
    if (e instanceof UserError) message = e.message
    else if (e instanceof ZodError) { const i = e.issues[0]; message = `Invalid input${i?.path.length ? ` in “${i.path.join('.')}”` : ''}: ${i?.message}` }
    else if (e instanceof DiscordAPIError) message = e.code === 50013 ? 'Discord: The bot is missing a permission for this, or its role is too low.' : `Discord: ${e.message}`
    else if ((e as { statusCode?: number }).statusCode && (e as { statusCode: number }).statusCode < 500) { code = (e as { statusCode: number }).statusCode; message = (e as Error).message }
    else { code = 500; message = 'Internal error, see the log.'; console.error('[api]', req.method, req.url.split('?')[0], trouble(e)) }
    reply.code(code).send({ error: message })
  })
  auth.routes(app, ctx, o.allow, o.names)
  if (ctx) { panelRoutes(app, ctx, auth); messageRoutes(app, ctx) }
  const web = existsSync(o.web)
  if (web) app.register(fastifyStatic, { root: resolve(o.web), prefix: '/' })
  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0]!
    if (req.method !== 'GET' || /^\/(p|auth)\//.test(path) || /\.\w+$/.test(path) || !web) return reply.code(404).send({ error: 'Not found.' })
    return reply.sendFile('index.html', resolve(o.web))
  })
  await app.ready()
  return app
}

/** One server for the whole life of the process. `use` changes what answers, without anyone losing the connection. */
export async function startWeb(auth: Auth) {
  const o: ApiOptions = { allow: process.env.PANEL_ALLOW ?? PRIVATE, names: (process.env.PANEL_NAMES ?? 'localhost').split(','), web: process.env.WEB_DIR ?? 'dist/web' }
  let app = await buildApi(null, auth, o)
  const make = () => createServer({ requestTimeout: 120_000, keepAliveTimeout: 72_000 /* longer than proxies keep idle connections */, headersTimeout: 20_000, maxHeaderSize: 16_384 }, (q: IncomingMessage, s: ServerResponse) => app.routing(q, s))
  const { conf } = auth, port = Number(process.env.PANEL_PORT ?? 8080)
  /** Behind a web server on the same computer nobody else has to reach the port. */
  const wanted = () => process.env.PANEL_HOST ?? (conf.public && conf.data.proxies!.every(p => allowedIp(p, '127.0.0.0/8')) ? '127.0.0.1' : '0.0.0.0')
  let server = make(), host = wanted()
  const listen = () => new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, host, () => { server.off('error', no); ok() }) })
  auth.port = port
  await listen()
  // The setup may have moved the panel from the internet to the home network or back. Running answers are still finished.
  auth.onHosting = async () => {
    if (wanted() === host) return
    host = wanted(); server.close(); server = make()
    for (let n = 0; ; n++) try { return await listen() } catch (e) { if (n >= 10) { console.error('[panel] cannot listen:', (e as Error).message); process.exit(1) } await new Promise(r => setTimeout(r, 300)) }
  }
  return { get address() { return `http://${host}:${port}` }, use: async (ctx: Ctx | null) => { app = await buildApi(ctx, auth, o) }, close: () => new Promise<void>(ok => { server.close(() => ok()); server.closeAllConnections() }) }
}
