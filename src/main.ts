import { EventEmitter } from 'node:events'
import { mkdirSync } from 'node:fs'
import { Client, GatewayIntentBits as I, type Interaction, MessageFlags, Partials } from 'discord.js'
import { Auth } from './api/auth.ts'
import { startWeb } from './api/server.ts'
import { version } from '../package.json'
import { ConfigStore } from './config.ts'
import { type Ctx, drain, every, type Module, tracked, UserError } from './ctx.ts'
import { Db } from './db.ts'
import { adopt } from './lib/account.ts'
import { Arrivals } from './lib/resume.ts'
import { autoroom } from './modules/autoroom.ts'
import { automod } from './modules/automod.ts'
import { birthdays } from './modules/birthdays.ts'
import { buttonroles } from './modules/buttonroles.ts'
import { runCustom, syncCustom } from './modules/custom.ts'
import { embeds } from './modules/embeds.ts'
import { fun } from './modules/fun.ts'
import { giveaways } from './modules/giveaways.ts'
import { invites } from './modules/invites.ts'
import { levels } from './modules/levels.ts'
import { logs } from './modules/logs.ts'
import { moderation } from './modules/moderation.ts'
import { reminders } from './modules/reminders.ts'
import { security } from './modules/security.ts'
import { starboard } from './modules/starboard.ts'
import { suggestions } from './modules/suggestions.ts'
import { tickets } from './modules/tickets.ts'
import { verify } from './modules/verify.ts'
import { welcome } from './modules/welcome.ts'
import { SettingsStore } from './settings.ts'
import { card } from './lib/reply.ts'
import { trouble } from './lib/trouble.ts'

process.umask(0o077) // the data is nobody else's business
const dir = process.env.DATA_DIR ?? 'data'
mkdirSync(dir, { recursive: true })
process.on('unhandledRejection', e => console.error('[unhandled]', trouble(e)))
const conf = new ConfigStore(`${dir}/config.json`), db = new Db(`${dir}/bot.db`), auth = new Auth(db, conf)
let web: Awaited<ReturnType<typeof startWeb>>

const modules: Module[] = [security, automod, moderation, invites, logs, welcome, verify, autoroom, buttonroles, tickets, levels, giveaways, starboard, suggestions, birthdays, reminders, embeds, fun]
const commands = new Map(modules.flatMap(m => m.commands ?? []).map(c => [c.data.name, c]))
const menus = new Map(modules.flatMap(m => m.menus ?? []).map(c => [c.data.name, c]))
const components = Object.assign({}, ...modules.map(m => m.components ?? {})) as NonNullable<Module['components']>
const dm = Object.assign({}, ...modules.map(m => m.dm ?? {})) as NonNullable<Module['dm']>

const newClient = () => new Client({
  intents: [I.Guilds, I.GuildMembers, I.GuildModeration, I.GuildExpressions, I.GuildWebhooks, I.GuildInvites, I.GuildVoiceStates, I.GuildPresences, I.GuildMessages, I.GuildMessageReactions, I.MessageContent, I.DirectMessages],
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember, Partials.Reaction, Partials.User], allowedMentions: { parse: ['users', 'roles'] },
})

async function dispatch(i: Interaction, ctx: Ctx) {
  if (i.isMessageComponent() || i.isModalSubmit()) {
    const [head = '', ...args] = i.customId.split(':')
    const direct = dm[head]
    if (direct) return direct(i as never, args, ctx)
    const run = components[head]
    if (!i.inCachedGuild()) return
    if (!run) throw new UserError('This button belongs to an old version and no longer works.')
    return run(i as never, args, ctx)
  }
  if (!i.inCachedGuild()) return
  if (i.isMessageContextMenuCommand()) return menus.get(i.commandName)?.run(i, ctx)
  if (!i.isChatInputCommand()) return
  const c = commands.get(i.commandName)
  return c ? c.run(i, ctx) : runCustom(ctx, i)
}

let running = false, current: Client | null = null
async function start(ready: Client<true>) {
  const client: Client = ready
  const ctx: Ctx = { client: ready, db, settings: new SettingsStore(db), bus: new EventEmitter() }
  ctx.bus.setMaxListeners(100)
  const arrivals = new Arrivals(ctx)
  await Promise.all(ready.guilds.cache.map(g => arrivals.load(g)))
  // A bulk overwrite: whatever an earlier bot on this token had registered is gone afterwards.
  const set = await ready.application.commands.set([...commands.values(), ...menus.values()].map(c => c.data))
  for (const g of ready.guilds.cache.values()) await syncCustom(ctx, g).catch(e => console.error('[commands]', g.name, e.message))
  for (const m of modules) await m.init?.(ctx)
  arrivals.watch()
  client.on('interactionCreate', async i => {
    try { await tracked(() => dispatch(i, ctx)) } catch (e) {
      const known = e instanceof UserError
      if (!known) console.error('[interaction]', trouble(e))
      if (!i.isRepliable()) return
      const body = { ...card(known ? `⚠️ ${e.message}` : '⚠️ That did not work. I am probably missing a permission, or my role is too low.', 'bad'), flags: MessageFlags.Ephemeral } as const
      await (i.deferred || i.replied ? i.followUp(body) : i.reply(body)).catch(() => {})
    }
  })
  for (const e of ['channelCreate', 'channelUpdate', 'channelDelete'] as const) client.on(e, (...a: any[]) => { const g = a.at(-1)?.guildId; if (g) ctx.bus.emit('live', { type: 'channels', guild: g }) })
  for (const e of ['roleCreate', 'roleUpdate', 'roleDelete'] as const) client.on(e, (...a: any[]) => ctx.bus.emit('live', { type: 'roles', guild: a.at(-1).guild.id }))
  for (const e of ['guildMemberAdd', 'guildMemberUpdate', 'guildMemberRemove'] as const) client.on(e, (...a: any[]) => ctx.bus.emit('live', { type: 'members', guild: a.at(-1).guild.id }))
  client.on('voiceStateUpdate', (_a, b) => ctx.bus.emit('live', { type: 'voice', guild: b.guild.id }))
  await web.use(ctx)
  running = true
  await arrivals.tick()
  const move = async () => { if (await adopt(ctx)) clearInterval(again) }, again = every(60_000, move)
  void tracked(move).catch(e => console.error('[account]', trouble(e)))
  console.log(`ready as ${ready.user.tag}, v${version}: ${ready.guilds.cache.size} servers, ${set.size} commands, panel on ${web.address}`)
  auth.announce()
}
/** Connects with the current token. Without a working one the panel asks for it, and the bot waits. */
async function connect(): Promise<void> {
  if (!conf.token) return wait('')
  const client = current = newClient()
  // A half started bot looks healthy but does nothing. Exit, so that systemd tries again.
  client.once('clientReady', ready => { start(ready).catch(e => { console.error('Start failed:', trouble(e)); process.exit(1) }) })
  client.once('invalidated', () => { console.error('Discord ended the session.'); process.exit(1) })
  try { await client.login(conf.token) } catch (e) {
    await client.destroy().catch(() => {}); current = null
    if ((e as { code?: string }).code === 'TokenInvalid') return wait('Discord no longer accepts the token of the bot.')
    if (/disallowed intents/i.test((e as Error).message)) return wait('The bot cannot start because switches are off in the Developer Portal.', false)
    console.error('Login failed:', (e as Error).message); process.exit(1)
  }
}
function wait(reason: string, bad = true) {
  auth.tokenBad = bad
  if (reason) console.error(reason)
  auth.needToken = reason; auth.onToken = () => { auth.onToken = () => {}; void connect() }
  console.log(`Panel on ${web.address}`); auth.announce()
}
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, async () => {
  // From here on nothing new starts. Whatever is half done gets time to finish, and joins from now on are caught up later.
  if (running) await drain()
  await Promise.race([web?.close(), new Promise(r => setTimeout(r, 1000))]).catch(() => {})
  await current?.destroy()
  db.sql.close()
  process.exit(0)
})
startWeb(auth).then(w => { web = w; return connect() }).catch(e => { console.error('Start failed:', trouble(e)); process.exit(1) })
