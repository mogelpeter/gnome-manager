import { ChannelType, type Guild, type GuildBasedChannel, type GuildChannelCreateOptions, type GuildMember, OverwriteType, type Role } from 'discord.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { type Ctx, type Live, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { type Auth, why } from './auth.ts'
import { assertRole, changeRoles, isDangerous } from '../lib/guild.ts'
import { renderTemplate } from '../lib/text.ts'
import { type Room, type Source, templateVars } from '../modules/autoroom.ts'
import { version } from '../../package.json'
import { placedAt, removeAt } from '../lib/placed.ts'
import { makeZip } from '../lib/zip.ts'
import { type Panel, publish } from '../modules/buttonroles.ts'
import { type Custom, syncCustom } from '../modules/custom.ts'
import * as gw from '../modules/giveaways.ts'
import { inviters } from '../modules/invites.ts'
import { upcoming } from '../modules/birthdays.ts'
import { decide, listSuggestions, removeSuggestion, STATUS } from '../modules/suggestions.ts'
import { leaderboard } from '../modules/levels.ts'
import { type CaseRow, punish } from '../modules/moderation.ts'
import { lockdown, quarantine, raidUntil, release, restore, saveSnapshot, setRaid, type Snapshot } from '../modules/security.ts'
import { asText, type Closed, closeTicket, publishTickets, type Ticket } from '../modules/tickets.ts'
import { publishVerify } from '../modules/verify.ts'
import { type ModuleName, schemas } from '../settings.ts'

const id = z.string().regex(/^\d{15,22}$/), bits = z.string().regex(/^\d{1,20}$/)
const TYPES = [ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildCategory, ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice, ChannelType.GuildForum] as const
const channelBody = z.object({ name: z.string().trim().min(1).max(100), topic: z.string().max(1024).nullable(), nsfw: z.boolean(), slowmode: z.number().int().min(0).max(21600), userLimit: z.number().int().min(0).max(99), bitrate: z.number().int().min(8).max(384), parent: id.nullable() }).partial()
const overwrites = z.array(z.object({ id, type: z.union([z.literal(0), z.literal(1)]), allow: bits, deny: bits })).max(500)
const roleBody = z.object({ name: z.string().trim().min(1).max(100), color: z.number().int().min(0).max(0xffffff), hoist: z.boolean(), mentionable: z.boolean(), permissions: bits }).partial()
const sourceBody = z.object({ channel: id, category: id, type: z.enum(['public', 'locked', 'private']), name: z.string().min(1).max(500), limit: z.number().int().min(0).max(99), bitrate: z.number().int().min(0).max(384), adminAccess: z.boolean(), modRoles: z.array(id).max(25), controls: z.boolean() })
const url = z.string().max(2000).refine(s => !s || /^https?:\/\//.test(s), 'The image address must start with http')
const panelBody = z.object({ name: z.string().trim().min(1).max(100), channel: id, title: z.string().max(256), text: z.string().max(4000), color: z.number().int().min(0).max(0xffffff), image: url, mode: z.enum(['toggle', 'single', 'add', 'remove']), layout: z.enum(['buttons', 'menu']), requiredRole: id.nullable(), items: z.array(z.object({ role: id, label: z.string().max(80), emoji: z.string().max(80), style: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), description: z.string().max(100) })).max(25).refine(l => new Set(l.map(x => x.role)).size === l.length, 'Each role may only appear once') })
const giveawayBody = z.object({
  channel: id, prize: z.string().trim().min(1, 'Enter what can be won').max(256), text: z.string().max(3000), image: url, color: z.number().int().min(0).max(0xffffff), emoji: z.string().max(80), winners: z.number().int().min(1).max(50), start: z.number().int().min(0), end: z.number().int().min(0), host: id.nullable(), pingRole: id.nullable(), winnerRole: id.nullable(), drop: z.boolean(),
  roles: z.array(id).max(20), rolesMode: z.enum(['any', 'all']), blockedRoles: z.array(id).max(20), level: z.number().int().min(0).max(500), messages: z.number().int().min(0).max(1e6), accountDays: z.number().int().min(0).max(3650), memberDays: z.number().int().min(0).max(3650),
  bonus: z.array(z.object({ role: id, entries: z.number().int().min(1).max(100) })).max(20), claimHours: z.number().int().min(0).max(720), repeatDays: z.number().int().min(0).max(365),
})
/** One line of a CSV file. A leading = + - @ would be run as a formula by Excel. */
const csv = (l: unknown[]) => l.map(x => { const s = String(x ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` }).join(',')
const commandBody = z.object({ name: z.string().regex(/^[\p{Ll}\p{N}_-]{1,32}$/u, 'Name: only lowercase letters, numbers, - and _'), description: z.string().max(100), text: z.string().max(2000), saved: z.string().max(40).nullable(), ephemeral: z.boolean(), role: id.nullable(), toggleRole: id.nullable(), enabled: z.boolean() })

const channelJson = (c: GuildBasedChannel) => ({
  id: c.id, name: c.name, type: c.type, parent: c.parentId, position: 'rawPosition' in c ? c.rawPosition : 0, topic: 'topic' in c ? c.topic : null, nsfw: 'nsfw' in c ? c.nsfw : false, slowmode: 'rateLimitPerUser' in c ? (c.rateLimitPerUser ?? 0) : 0,
  userLimit: c.isVoiceBased() ? c.userLimit : 0, bitrate: c.isVoiceBased() ? c.bitrate / 1000 : 64, overwrites: 'permissionOverwrites' in c ? c.permissionOverwrites.cache.map(o => ({ id: o.id, type: o.type, allow: String(o.allow.bitfield), deny: String(o.deny.bitfield), name: o.type === OverwriteType.Member ? (c.guild.members.cache.get(o.id)?.displayName ?? o.id) : undefined })) : [],
})
const roleJson = (r: Role) => ({ id: r.id, name: r.name, color: r.colors.primaryColor, position: r.rawPosition, hoist: r.hoist, mentionable: r.mentionable, managed: r.managed, editable: r.editable, permissions: String(r.permissions.bitfield), dangerous: isDangerous(r.permissions.bitfield), members: r.members.size })
const memberJson = (m: GuildMember) => ({ id: m.id, name: m.displayName, username: m.user.username, avatar: m.displayAvatarURL({ size: 64 }), bot: m.user.bot, owner: m.id === m.guild.ownerId, joined: m.joinedTimestamp, created: m.user.createdTimestamp, roles: m.roles.cache.filter(r => r.id !== m.guild.id).map(r => r.id), status: m.presence?.status ?? 'offline', timeout: m.communicationDisabledUntilTimestamp && m.communicationDisabledUntilTimestamp > Date.now() ? m.communicationDisabledUntilTimestamp : null, manageable: m.manageable })
const voiceJson = (g: Guild) => g.channels.cache.filter(c => c.isVoiceBased() && c.members.size > 0).map(c => ({ channel: c.id, members: c.isVoiceBased() ? c.members.map(m => ({ id: m.id, name: m.displayName, avatar: m.displayAvatarURL({ size: 64 }), bot: m.user.bot, mute: !!m.voice.serverMute, deaf: !!m.voice.serverDeaf, selfMute: !!m.voice.selfMute, selfDeaf: !!m.voice.selfDeaf, streaming: !!m.voice.streaming, video: !!m.voice.selfVideo, since: null })) : [] }))

export function panelRoutes(app: FastifyInstance, ctx: Ctx, auth: Auth) {
  const { db, client } = ctx
  const guild = (p: unknown) => { const g = client.guilds.cache.get((p as { g: string }).g); if (!g) throw new UserError('Server not found.'); return g }
  const channel = (g: Guild, x: string) => { const c = g.channels.cache.get(x); if (!c || c.isThread()) throw new UserError('Channel not found.'); return c }
  const member = async (g: Guild, x: string) => g.members.fetch(x).catch(() => { throw new UserError('Member not found.') })
  const P = (r: { params: unknown }) => r.params as Record<string, string>
  const live = (type: Live['type'], g: Guild) => ctx.bus.emit('live', { type, guild: g.id })

  const nameOf = (g: Guild, u: string | null) => (u ? (g.members.cache.get(u)?.displayName ?? client.users.cache.get(u)?.username ?? u) : null)

  /** Names for every person mentioned in a log entry. */
  const namesIn = (g: Guild, ...t: (string | null)[]) => Object.fromEntries([...t.join(' ').matchAll(/<@(\d{15,22})>/g)].map(m => [m[1]!, nameOf(g, m[1]!)!]))

  app.get('/p/version', () => ({ version }))
  app.get('/p/guilds', () => client.guilds.cache.map(g => ({ id: g.id, name: g.name, icon: g.iconURL({ size: 128 }) })))
  app.get('/p/live', (req, reply) => {
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, { ...(reply.getHeaders() as Record<string, string>), 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }).write(': ok\n\n')
    const send = (e: Live) => res.write(`data: ${JSON.stringify(e)}\n\n`)
    ctx.bus.on('live', send)
    // Ends by itself once the login is gone.
    const beat = setInterval(() => { if (auth.user(req)) res.write(': \n\n'); else res.end() }, 25_000)
    req.raw.on('close', () => { clearInterval(beat); ctx.bus.off('live', send) })
  })

  app.register(async a => {
    // ----- overview, server -----
    a.get('/overview', r => {
      const g = guild(r.params), since = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10)
      return { name: g.name, icon: g.iconURL({ size: 256 }), members: g.memberCount, online: g.members.cache.filter(m => m.presence && m.presence.status !== 'offline').size, bots: g.members.cache.filter(m => m.user.bot).size, voice: g.voiceStates.cache.filter(v => v.channelId).size, channels: g.channels.cache.filter(c => !c.isThread()).size, roles: g.roles.cache.size - 1, boosts: g.premiumSubscriptionCount ?? 0, ping: client.ws.ping, uptime: client.uptime, tickets: db.list('ticket', g.id).length, admin: g.members.me!.permissions.has('Administrator'),
        modules: Object.fromEntries((Object.keys(schemas) as ModuleName[]).map(m => [m, (ctx.settings.get(g.id, m) as { enabled?: boolean }).enabled ?? true])), stats: db.all('SELECT day,key,value FROM stats WHERE guild=? AND day>=? ORDER BY day', g.id, since), events: db.all<{ text: string }>('SELECT at,kind,text FROM events WHERE guild=? ORDER BY id DESC LIMIT 25', g.id).map(e => ({ ...e, names: namesIn(g, e.text) })) }
    })
    type EventRow = { id: number; at: number; kind: string; text: string; type: string | null; user: string | null; channel: string | null; data: string | null }
    const eventRows = (g: Guild, q: Record<string, string | undefined>, limit: number) => {
      const s = (q.q ?? '').trim(), like = `%${s.replace(/[\\%_]/g, '\\$&')}%`, who = s && !/^\d{15,22}$/.test(s) ? g.members.cache.filter(m => m.displayName.toLowerCase().includes(s.toLowerCase()) || m.user.username.includes(s.toLowerCase())).map(m => m.id).slice(0, 200) : [s]
      return db.all<EventRow>(`SELECT id,at,kind,text,type,user,channel,data FROM events WHERE guild=? AND (?='' OR kind=?) AND (?='' OR type=?) AND (?='' OR channel=?) AND (?='' OR text LIKE ? ESCAPE '\\' OR data LIKE ? ESCAPE '\\' OR user IN (${who.map(() => '?').join(',') || 'NULL'})) AND id<? ORDER BY id DESC LIMIT ?`, g.id, q.kind ?? '', q.kind ?? '', q.type ?? '', q.type ?? '', q.channel ?? '', q.channel ?? '', s, like, like, ...who, Number(q.before) || Number.MAX_SAFE_INTEGER, limit).map(e => ({ ...e, data: e.data ? JSON.parse(e.data) as { fields: [string, string][]; files: { id: string; name: string }[] } : null, names: namesIn(g, e.text, e.data), name: nameOf(g, e.user), avatar: e.user ? (client.users.cache.get(e.user)?.displayAvatarURL({ size: 64 }) ?? null) : null }))
    }
    a.get('/events', r => eventRows(guild(r.params), r.query as Record<string, string>, 100))
    a.get('/events.csv', (r, reply) => { const l = eventRows(guild(r.params), r.query as Record<string, string>, 50_000); return reply.header('content-disposition', 'attachment; filename="log.csv"').type('text/csv; charset=utf-8').send(`\ufeff${[['Time', 'Kind', 'Event', 'Person', 'Person ID', 'Text', 'Details'], ...l.map(e => [new Date(e.at).toISOString(), e.kind, e.type, e.name, e.user && `ID ${e.user}`, e.text, e.data?.fields.map(([k, v]) => `${k}: ${v}`).join('\n')])].map(csv).join('\r\n')}`) })
    a.get('/invites', r => { const g = guild(r.params); return inviters(ctx, g).slice(0, 100).map(x => ({ ...x, name: nameOf(g, x.user), avatar: client.users.cache.get(x.user)?.displayAvatarURL({ size: 64 }) ?? null })) })

    // ----- giveaways -----
    const one = (r: { params: unknown }) => [ctx, guild(r.params), P(r).x!] as const, done = async (p: Promise<unknown>) => { await p; return { ok: true } }
    a.get('/giveaways', r => { const g = guild(r.params); return db.list<gw.Giveaway>('giveaway', g.id).map(d => ({ ...d, entries: gw.entrants(ctx, d.id).length, hostName: nameOf(g, d.host), won: d.won.map(w => ({ ...w, name: nameOf(g, w.user) })) })).sort((x, y) => (x.status === 'ended' ? y.end - x.end : x.end - y.end)) })
    a.get('/giveaways/:x/entries', r => { const g = guild(r.params), d = gw.get(...one(r)); return gw.entrants(ctx, d.id).map(e => { const m = g.members.cache.get(e.user); return { ...e, name: nameOf(g, e.user), avatar: m?.displayAvatarURL({ size: 64 }) ?? null, weight: m ? gw.weight(d, m.roles.cache) : 0, no: m ? gw.refusal(ctx, d, m) : 'No longer on the server.' } }) })
    a.post('/giveaways', async r => ({ id: await gw.create(ctx, guild(r.params), giveawayBody.parse(r.body)) }))
    a.put('/giveaways/:x', r => done(gw.edit(...one(r), giveawayBody.parse(r.body))))
    a.post('/giveaways/:x/start', r => done(gw.startNow(...one(r)))); a.post('/giveaways/:x/end', r => done(gw.endNow(...one(r))))
    a.post('/giveaways/:x/pause', r => done(gw.pause(...one(r), true))); a.post('/giveaways/:x/resume', r => done(gw.pause(...one(r), false)))
    a.post('/giveaways/:x/reroll', r => done(gw.reroll(...one(r), z.object({ user: id.nullable().default(null) }).parse(r.body ?? {}).user)))
    a.delete('/giveaways/:x', r => done(gw.remove(...one(r))))

    // ----- suggestions, birthdays -----
    a.get('/suggestions', r => { const g = guild(r.params); return listSuggestions(ctx, g).slice(0, 300).map(s => ({ ...s, name: nameOf(g, s.user) ?? s.name })) })
    a.patch('/suggestions/:x', r => { const b = z.object({ status: z.enum(Object.keys(STATUS) as [keyof typeof STATUS]), answer: z.string().max(1000) }).parse(r.body); return done(decide(...one(r), b.status, b.answer)) })
    a.delete('/suggestions/:x', r => done(removeSuggestion(...one(r))))
    a.get('/birthdays', r => { const g = guild(r.params); return upcoming(ctx, g).map(b => ({ ...b, name: nameOf(g, b.user), avatar: g.members.cache.get(b.user)?.displayAvatarURL({ size: 64 }) ?? null })) })
    a.delete('/birthdays/:u', r => { const g = guild(r.params); db.del('birthday', `${g.id}:${id.parse(P(r).u)}`); return { ok: true } })
    a.get('/server', r => { const g = guild(r.params); return { name: g.name, iconUrl: g.iconURL({ size: 128 }), verification: g.verificationLevel, notifications: g.defaultMessageNotifications, filter: g.explicitContentFilter, afkChannel: g.afkChannelId, afkTimeout: g.afkTimeout, systemChannel: g.systemChannelId } })
    a.patch('/server', async r => {
      const g = guild(r.params), b = z.object({ name: z.string().trim().min(2).max(100), verification: z.number().int().min(0).max(4), notifications: z.number().int().min(0).max(1), filter: z.number().int().min(0).max(2), afkChannel: id.nullable(), afkTimeout: z.union([z.literal(60), z.literal(300), z.literal(900), z.literal(1800), z.literal(3600)]), systemChannel: id.nullable(), icon: z.string().regex(/^data:image\/(png|jpeg|gif|webp);base64,/).max(11_000_000) }).partial().parse(r.body)
      await g.edit({ name: b.name, verificationLevel: b.verification, defaultMessageNotifications: b.notifications, explicitContentFilter: b.filter, afkChannel: b.afkChannel, afkTimeout: b.afkTimeout, systemChannel: b.systemChannel, icon: b.icon, reason: why() })
      return { ok: true }
    })

    // ----- channels -----
    a.get('/channels', r => { const g = guild(r.params); return { channels: g.channels.cache.filter(c => !c.isThread()).map(channelJson), voice: voiceJson(g), rooms: db.list<Room>('autoroom', g.id).map(x => x.id), sources: db.list('autoroom_source', g.id).map(x => x.id), maxBitrate: g.maximumBitrate / 1000 } })
    a.get('/voice', r => voiceJson(guild(r.params)))
    a.post('/channels', async r => {
      const g = guild(r.params), b = channelBody.extend({ name: z.string().trim().min(1).max(100), type: z.number().refine(t => (TYPES as readonly number[]).includes(t)) }).parse(r.body), voice = b.type === ChannelType.GuildVoice || b.type === ChannelType.GuildStageVoice
      return channelJson(await g.channels.create({ name: b.name, type: b.type, parent: b.type === ChannelType.GuildCategory ? undefined : (b.parent ?? undefined), topic: voice || b.type === ChannelType.GuildCategory ? undefined : (b.topic ?? undefined), nsfw: b.nsfw, userLimit: voice ? b.userLimit : undefined, bitrate: voice && b.bitrate ? Math.min(b.bitrate * 1000, g.maximumBitrate) : undefined, reason: why() } as GuildChannelCreateOptions))
    })
    a.put('/channels/order', async r => {
      const g = guild(r.params), b = z.array(z.object({ id, parent: id.nullable(), position: z.number().int().min(0).max(1000) })).min(1).max(500).parse(r.body)
      await g.channels.setPositions(b.map(x => { const c = channel(g, x.id); return { channel: x.id, position: x.position, ...(c.type !== ChannelType.GuildCategory && c.parentId !== x.parent && { parent: x.parent, lockPermissions: false }) } }))
      return { ok: true }
    })
    a.patch('/channels/:c', async r => {
      const g = guild(r.params), c = channel(g, P(r).c!), b = channelBody.parse(r.body), voice = c.isVoiceBased(), cat = c.type === ChannelType.GuildCategory
      if (!('edit' in c)) throw new UserError('This channel cannot be edited.')
      const edit = (c as { edit(o: object): Promise<GuildBasedChannel> }).edit({ name: b.name, ...(!voice && !cat && { topic: b.topic }), ...(!cat && { nsfw: b.nsfw, rateLimitPerUser: b.slowmode }), ...(voice && { userLimit: b.userLimit, bitrate: b.bitrate && Math.min(b.bitrate * 1000, g.maximumBitrate) }), ...(b.parent !== undefined && !cat && { parent: b.parent, lockPermissions: false }), reason: why() })
      const done = await Promise.race([edit, new Promise<null>(f => setTimeout(f, 8000, null))])
      if (!done) { edit.catch(e => console.error('[channel edit]', e.message)); return { ok: true, note: 'Discord limits renames (2 per 10 minutes). The change will follow later.' } }
      return { ok: true }
    })
    a.put('/channels/:c/overwrites', async r => {
      const g = guild(r.params), c = channel(g, P(r).c!), b = overwrites.parse(r.body)
      if (!('permissionOverwrites' in c)) throw new UserError('This channel has no permissions of its own.')
      if (b.some(o => BigInt(o.allow) & BigInt(o.deny))) throw new UserError('A permission cannot be allowed and denied at the same time.')
      await c.permissionOverwrites.set(b.map(o => ({ id: o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) })), why())
      return { ok: true }
    })
    a.post('/channels/:c/sync', async r => { const c = channel(guild(r.params), P(r).c!); if (!('lockPermissions' in c) || !c.parentId) throw new UserError('The channel is not in a category.'); await c.lockPermissions(); return { ok: true } })
    a.post('/channels/:c/clone', async r => { const c = channel(guild(r.params), P(r).c!); if (!('clone' in c)) throw new UserError('This channel cannot be copied.'); return { id: (await (c as { clone(o: object): Promise<{ id: string }> }).clone({ reason: why() })).id } })
    a.delete('/channels/:c', async r => { await channel(guild(r.params), P(r).c!).delete(why()); return { ok: true } })
    a.patch('/voice/:u', async r => {
      const g = guild(r.params), m = await member(g, P(r).u!), b = z.object({ channel: id.nullable(), mute: z.boolean(), deaf: z.boolean() }).partial().parse(r.body)
      if (!m.voice.channelId) throw new UserError('This person is no longer in a voice channel.')
      if (b.channel !== undefined) { if (b.channel && !channel(g, b.channel).isVoiceBased()) throw new UserError('The target is not a voice channel.'); await m.voice.setChannel(b.channel, why()) }
      if (b.mute !== undefined) await m.voice.setMute(b.mute, why())
      if (b.deaf !== undefined) await m.voice.setDeaf(b.deaf, why())
      return { ok: true }
    })

    // ----- roles -----
    a.get('/roles', r => { const g = guild(r.params); return g.roles.cache.map(x => ({ ...roleJson(x), everyone: x.id === g.id })).sort((x, y) => y.position - x.position) })
    const roleEdit = (b: z.infer<typeof roleBody>) => ({ name: b.name, ...(b.color !== undefined && { colors: { primaryColor: b.color } }), hoist: b.hoist, mentionable: b.mentionable, ...(b.permissions !== undefined && { permissions: BigInt(b.permissions) }), reason: why() })
    a.post('/roles', async r => roleJson(await guild(r.params).roles.create(roleEdit(roleBody.parse(r.body)))))
    a.put('/roles/order', async r => { const g = guild(r.params); await g.roles.setPositions(z.array(z.object({ role: id, position: z.number().int().min(1).max(500) })).max(250).parse(r.body)); return { ok: true } })
    a.patch('/roles/:r', async r => { const g = guild(r.params), role = g.roles.cache.get(P(r).r!), b = roleBody.parse(r.body); if (!role) throw new UserError('Role not found.'); if (!role.editable) throw new UserError('This role is above mine.'); await role.edit(role.id === g.id ? { permissions: b.permissions ? BigInt(b.permissions) : undefined, reason: why() } : roleEdit(b)); return { ok: true } })
    a.delete('/roles/:r', async r => { await assertRole(guild(r.params), P(r).r!).delete(why()); return { ok: true } })

    // ----- members, moderation -----
    a.get('/members', r => {
      const g = guild(r.params), q = r.query as { q?: string; role?: string; page?: string }, s = (q.q ?? '').toLowerCase(), page = Math.max(0, Number(q.page) || 0)
      const list = [...g.members.cache.filter(m => (!s || m.displayName.toLowerCase().includes(s) || m.user.username.includes(s) || m.id === s) && (!q.role || m.roles.cache.has(q.role))).values()].sort((x, y) => y.roles.highest.position - x.roles.highest.position || x.displayName.localeCompare(y.displayName))
      return { total: list.length, members: list.slice(page * 50, page * 50 + 50).map(memberJson) }
    })
    a.get('/members/:u', async r => { const g = guild(r.params), m = await member(g, P(r).u!); return { ...memberJson(m), cases: db.all<CaseRow>('SELECT * FROM cases WHERE guild=? AND user=? ORDER BY id DESC LIMIT 50', g.id, m.id) } })
    a.patch('/members/:u', async r => {
      const g = guild(r.params), m = await member(g, P(r).u!), b = z.object({ nick: z.string().max(32).nullable(), roles: z.array(id).max(250) }).partial().parse(r.body)
      if (b.nick !== undefined) await m.setNickname(b.nick || null, why())
      if (b.roles) { const want = new Set(b.roles), has = m.roles.cache, add = b.roles.filter(x => !has.has(x)), del = has.filter(x => x.id !== g.id && !x.managed && !want.has(x.id)).map(x => x.id); for (const x of [...add, ...del]) assertRole(g, x); await changeRoles(m, add, del, why()) }
      return { ok: true }
    })
    // One role at a time, so that a quick series of clicks cannot undo each other.
    const role = (on: boolean) => async (r: { params: unknown }) => { const g = guild(r.params), m = await member(g, P(r).u!), x = assertRole(g, P(r).r!).id; await changeRoles(m, on ? [x] : [], on ? [] : [x], why()); return { ok: true } }
    a.put('/members/:u/roles/:r', role(true)); a.delete('/members/:u/roles/:r', role(false))
    a.post('/punish', async r => { const g = guild(r.params), b = z.object({ user: id, type: z.enum(['warn', 'timeout', 'untimeout', 'kick', 'ban', 'unban']), reason: z.string().max(400).default(''), minutes: z.number().int().min(1).max(5_256_000).nullable().default(null), deleteDays: z.number().int().min(0).max(7).default(0) }).parse(r.body); return { id: await punish(ctx, g, { type: b.type, userId: b.user, modId: client.user.id, reason: b.reason || why(), ms: b.minutes ? b.minutes * 6e4 : null, deleteDays: b.deleteDays }) } })
    a.get('/cases', r => db.all('SELECT * FROM cases WHERE guild=? ORDER BY id DESC LIMIT 200', guild(r.params).id))
    a.delete('/cases/:n', r => { db.run("UPDATE cases SET active=0 WHERE guild=? AND id=? AND type='warn'", guild(r.params).id, Number(P(r).n)); return { ok: true } })
    a.get('/bans', async r => (await guild(r.params).bans.fetch({ limit: 1000 })).map(b => ({ id: b.user.id, name: b.user.username, avatar: b.user.displayAvatarURL({ size: 64 }), reason: b.reason ?? '' })))

    // ----- module settings -----
    a.get('/settings/:m', r => { const g = guild(r.params), m = P(r).m!; if (!Object.hasOwn(schemas, m)) throw new UserError('Unknown module.'); return ctx.settings.get(g.id, m as ModuleName) })
    a.put('/settings/:m', r => { const g = guild(r.params), m = P(r).m!; if (!Object.hasOwn(schemas, m)) throw new UserError('Unknown module.'); const v = ctx.settings.set(g.id, m as ModuleName, r.body); if (m === 'security') live('security', g); return v })

    // ----- autoroom -----
    a.get('/autoroom', r => { const g = guild(r.params); return { sources: db.list<Source>('autoroom_source', g.id), rooms: db.list<Room>('autoroom', g.id).map(x => { const c = g.channels.cache.get(x.id); return { ...x, name: c?.name ?? '?', ownerName: g.members.cache.get(x.owner)?.displayName ?? x.owner, members: c?.isVoiceBased() ? c.members.size : 0 } }) } })
    a.put('/autoroom', r => {
      const g = guild(r.params), { channel: ch, ...b } = sourceBody.parse(r.body)
      if (channel(g, ch).type !== ChannelType.GuildVoice) throw new UserError('The source must be a voice channel.')
      if (channel(g, b.category).type !== ChannelType.GuildCategory) throw new UserError('The target must be a category.')
      if (db.doc('autoroom', ch)) throw new UserError('An AutoRoom cannot be a source itself.')
      try { for (const game of ['', 'x']) for (const n of [1, 2]) renderTemplate(b.name, templateVars('x', game, 'x', n)) } catch (e) { throw new UserError(`Name template: ${(e as Error).message}`) }
      db.put('autoroom_source', ch, g.id, { ...b, id: ch }); live('channels', g)
      return { ok: true }
    })
    a.delete('/autoroom/:c', r => { const g = guild(r.params); if (db.list('autoroom_source', g.id).some(x => x.id === P(r).c)) db.del('autoroom_source', P(r).c!); live('channels', g); return { ok: true } })

    // ----- small documents -----
    const mine = <T>(kind: string, g: Guild, x: string) => { const d = db.list<T>(kind, g.id).find(y => y.id === x); if (!d) throw new UserError('Entry not found.'); return d }
    a.get('/panels', r => db.list<Panel>('panel', guild(r.params).id))
    a.post('/panels', r => { const g = guild(r.params), n = newId(); db.put('panel', n, g.id, { ...panelBody.parse(r.body), message: null }); return { id: n } })
    a.put('/panels/:x', async r => {
      const g = guild(r.params), old = mine<Panel>('panel', g, P(r).x!), b = panelBody.parse(r.body)
      // A message cannot move between channels, so the old one goes and the next publish sends a new one.
      if (old.message && old.channel !== b.channel) { const c = g.channels.cache.get(old.channel); if (c?.isTextBased()) await c.messages.delete(old.message).catch(() => {}) }
      db.put('panel', old.id, g.id, { ...b, message: old.channel === b.channel ? old.message : null }); return { id: old.id }
    })
    a.post('/panels/:x/publish', async r => { const g = guild(r.params); return publish(ctx, g, mine<Panel>('panel', g, P(r).x!).id) })
    a.delete('/panels/:x', async r => { const g = guild(r.params), p = mine<Panel>('panel', g, P(r).x!), c = g.channels.cache.get(p.channel); if (p.message && c?.isTextBased()) await c.messages.delete(p.message).catch(() => {}); db.del('panel', p.id); return { ok: true } })

    a.get('/commands', r => { const g = guild(r.params); return { commands: db.list<Custom>('command', g.id), saved: db.list<{ name: string }>('saved', g.id).map(s => ({ id: s.id, name: s.name })) } })
    const saveCommand = async (g: Guild, body: unknown, x?: string) => {
      const b = commandBody.parse(body), all = db.list<Custom>('command', g.id)
      if (all.some(c => c.name === b.name && c.id !== x)) throw new UserError('This command already exists.')
      if (client.application.commands.cache.some(c => c.name === b.name)) throw new UserError('This name belongs to a built-in command.')
      if (!x && all.length >= 100) throw new UserError('Discord allows at most 100 custom commands.')
      const n = x ?? newId(); db.put('command', n, g.id, b); await syncCustom(ctx, g); return { id: n }
    }
    a.post('/commands', r => saveCommand(guild(r.params), r.body))
    a.put('/commands/:x', r => { const g = guild(r.params); return saveCommand(g, r.body, mine('command', g, P(r).x!).id) })
    a.delete('/commands/:x', async r => { const g = guild(r.params); db.del('command', mine('command', g, P(r).x!).id); await syncCustom(ctx, g); return { ok: true } })

    // ----- tickets -----
    a.get('/tickets', r => {
      const g = guild(r.params), closed = db.list<Closed>('ticket_closed', g.id), rated = closed.filter(t => t.rating), replied = closed.filter(t => t.firstReply)
      const avg = (l: number[]) => (l.length ? l.reduce((x, y) => x + y, 0) / l.length : null)
      return { panel: placedAt(ctx, g, 'tickets'), open: db.list<Ticket>('ticket', g.id).map(t => ({ ...t, userName: nameOf(g, t.user), claimedName: nameOf(g, t.claimed), channel: g.channels.cache.get(t.id)?.name ?? '?' })), closed: closed.sort((x, y) => y.closed - x.closed).slice(0, 200).map(({ messages, answers: _a, ...t }) => ({ ...t, count: messages.length, closedByName: nameOf(g, t.closedBy) })), stats: { total: closed.length, rating: avg(rated.map(t => t.rating!)), reply: avg(replied.map(t => t.firstReply! - t.created)), duration: avg(closed.map(t => t.closed - t.created)) } }
    })
    a.get('/tickets/:x', r => mine<Closed>('ticket_closed', guild(r.params), P(r).x!))
    a.get('/tickets/:x/text', (r, reply) => { const t = mine<Closed>('ticket_closed', guild(r.params), P(r).x!); if (t.noTranscript) throw new UserError('No transcript was saved for this ticket. Transcripts were switched off when it was closed.'); return reply.header('content-disposition', `attachment; filename="ticket-${t.number}.txt"`).type('text/plain; charset=utf-8').send(asText(t)) })
    a.get('/files/:x', (r, reply) => {
      const f = db.get<{ name: string; type: string; data: Uint8Array }>('SELECT name,type,data FROM files WHERE id=? AND guild=?', P(r).x!, guild(r.params).id)
      if (!f) throw new UserError('This file no longer exists.')
      // Members upload these. Only plain images may open in the browser, everything else (HTML, SVG) is a download.
      const image = /^image\/(png|jpeg|gif|webp)$/.test(f.type)
      return reply.header('content-disposition', `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`).type(image ? f.type : 'application/octet-stream').send(Buffer.from(f.data))
    })
    a.post('/tickets/:x/close', async r => { await closeTicket(ctx, guild(r.params), P(r).x!, client.user.id, why()); return { ok: true } })
    a.post('/tickets/publish', async r => { return { updated: await publishTickets(ctx, guild(r.params), z.object({ channel: id.nullable() }).parse(r.body).channel) } })
    a.delete('/tickets/publish', async r => { await removeAt(ctx, guild(r.params), 'tickets'); return { ok: true } })
    a.delete('/verify/publish', async r => { await removeAt(ctx, guild(r.params), 'verify'); return { ok: true } })
    a.post('/verify/publish', async r => { return { updated: await publishVerify(ctx, guild(r.params), z.object({ channel: id.nullable() }).parse(r.body).channel) } })

    // ----- security -----
    const snapInfo = (g: Guild) => db.list<Snapshot>('snapshot', g.id).map(s => ({ id: s.id, created: s.created, reason: s.reason, roles: s.roles.length, channels: s.channels.length, missingRoles: s.roles.filter(x => !g.roles.cache.has(x.id)).map(x => x.name), missingChannels: s.channels.filter(x => !g.channels.cache.has(x.id)).map(x => x.name) }))
    a.get('/security', r => { const g = guild(r.params); return { lockdown: !!db.doc('lockdown', g.id), raidUntil: raidUntil(g), verifyPanel: placedAt(ctx, g, 'verify'), quarantined: db.list<{ user: string; name: string; reason: string; at: number }>('quarantine', g.id), snapshots: snapInfo(g), botTop: g.members.me!.roles.highest.name, above: g.roles.cache.filter(x => x.comparePositionTo(g.members.me!.roles.highest) > 0).map(x => x.name), events: db.all("SELECT at,text FROM events WHERE guild=? AND kind='security' ORDER BY id DESC LIMIT 30", g.id) } })
    a.post('/security/lockdown', async r => { await lockdown(ctx, guild(r.params), z.object({ on: z.boolean() }).parse(r.body).on, why()); return { ok: true } })
    a.post('/security/raid/end', r => { const g = guild(r.params); setRaid(ctx, g, null); live('security', g); return { ok: true } })
    a.post('/security/quarantine/:u', async r => { const g = guild(r.params); await quarantine(ctx, await member(g, P(r).u!), why()); return { ok: true } })
    a.delete('/security/quarantine/:u', async r => { await release(ctx, guild(r.params), P(r).u!); return { ok: true } })
    a.post('/security/snapshots', r => ({ id: saveSnapshot(ctx, guild(r.params), 'Manual') }))
    a.post('/security/snapshots/:x/restore', async r => { const g = guild(r.params); return restore(ctx, g, mine<Snapshot>('snapshot', g, P(r).x!)) })

    // ----- levels, emojis -----
    a.get('/levels', r => leaderboard(ctx, guild(r.params), 100))
    a.put('/levels/:u', r => { const g = guild(r.params), u = id.parse(P(r).u), { xp } = z.object({ xp: z.number().int().min(0).max(1e9) }).parse(r.body); db.run('INSERT INTO levels(guild,user,xp) VALUES(?,?,?) ON CONFLICT(guild,user) DO UPDATE SET xp=excluded.xp', g.id, u, xp); return { ok: true } })
    a.get('/emojis', r => guild(r.params).emojis.cache.map(e => ({ id: e.id, name: e.name, animated: !!e.animated, url: e.imageURL({ size: 64 }) })))
    const picture = async (e: { id: string; name: string | null; animated: boolean | null }) => {
      const res = await fetch(`https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'png'}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null)
      if (!res?.ok) throw new UserError(`The emoji “${e.name}” could not be downloaded from Discord. Please try again.`)
      return { name: `${e.name}.${e.animated ? 'gif' : 'png'}`, type: e.animated ? 'image/gif' : 'image/png', data: Buffer.from(await res.arrayBuffer()) }
    }
    a.get('/emojis/:e/file', async (r, reply) => {
      const e = guild(r.params).emojis.cache.get(P(r).e!)
      if (!e) throw new UserError('Emoji not found.')
      const f = await picture(e)
      return reply.header('content-disposition', `attachment; filename="${f.name}"`).type(f.type).send(f.data)
    })
    a.get('/emojis.zip', async (r, reply) => {
      const all = [...guild(r.params).emojis.cache.values()], files: { name: string; data: Buffer }[] = [], used = new Set<string>()
      if (!all.length) throw new UserError('This server has no custom emojis.')
      for (let n = 0; n < all.length; n += 10) files.push(...await Promise.all(all.slice(n, n + 10).map(picture)))
      // Discord allows two emojis with the same name, a folder does not. Case does not count on Windows.
      for (const f of files) { const [base, ext] = f.name.split('.'); for (let n = 2; used.has(f.name.toLowerCase()); n++) f.name = `${base}_${n}.${ext}`; used.add(f.name.toLowerCase()) }
      return reply.header('content-disposition', 'attachment; filename="emojis.zip"').type('application/zip').send(makeZip(files))
    })
    a.post('/emojis', async r => { const b = z.object({ name: z.string().regex(/^\w{2,32}$/, 'Name: 2 to 32 letters, numbers or _'), image: z.string().regex(/^data:image\/(png|jpeg|gif|webp);base64,/).max(400_000, 'The image may be at most 256 KB') }).parse(r.body); return { id: (await guild(r.params).emojis.create({ name: b.name, attachment: b.image, reason: why() })).id } })
    a.patch('/emojis/:e', async r => { await guild(r.params).emojis.edit(P(r).e!, { name: z.object({ name: z.string().regex(/^\w{2,32}$/) }).parse(r.body).name }); return { ok: true } })
    a.delete('/emojis/:e', async r => { await guild(r.params).emojis.delete(P(r).e!, why()); return { ok: true } })
  }, { prefix: '/p/g/:g' })
}
