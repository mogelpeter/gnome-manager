import { ApplicationCommandOptionType as O, AuditLogEvent, ChannelType, type Guild, type GuildAuditLogsEntry, type GuildChannelCreateOptions, type GuildMember, MessageFlags, OverwriteType, PermissionFlagsBits as P, type Role } from 'discord.js'
import { type Ctx, every, type Module, on, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { expected, isDangerous, type Quarantined } from '../lib/guild.ts'
import { RateWindow } from '../lib/heat.ts'
import { clip } from '../lib/text.ts'
import type { Settings } from '../settings.ts'
import { refreshRooms } from './autoroom.ts'
import { log } from './logs.ts'
import { card } from '../lib/reply.ts'

type LimitKey = keyof Settings<'security'>['limits']
const WATCH: Partial<Record<AuditLogEvent, LimitKey>> = {
  [AuditLogEvent.ChannelDelete]: 'channelDelete', [AuditLogEvent.ChannelCreate]: 'channelCreate', [AuditLogEvent.RoleDelete]: 'roleDelete', [AuditLogEvent.RoleCreate]: 'roleCreate',
  [AuditLogEvent.MemberBanAdd]: 'ban', [AuditLogEvent.MemberKick]: 'kick', [AuditLogEvent.WebhookCreate]: 'webhook', [AuditLogEvent.WebhookDelete]: 'webhook', [AuditLogEvent.MemberPrune]: 'prune',
}
const NAMES: Record<LimitKey, string> = { channelDelete: 'Channels deleted', channelCreate: 'Channels created', roleDelete: 'Roles deleted', roleCreate: 'Roles created', ban: 'Bans', kick: 'Kicks', webhook: 'Webhooks changed', prune: 'Members removed (prune)', dangerousRole: 'Dangerous permissions granted' }

// ---------- snapshots ----------
interface SnapOverwrite { id: string; type: OverwriteType; allow: string; deny: string }
export interface Snapshot {
  created: number; reason: string
  roles: { id: string; name: string; color: number; hoist: boolean; mentionable: boolean; permissions: string; position: number; members: string[] }[]
  channels: { id: string; name: string; type: ChannelType; parent: string | null; position: number; topic: string | null; nsfw: boolean; slowmode: number; bitrate: number | null; userLimit: number | null; overwrites: SnapOverwrite[] }[]
}
export function capture(ctx: Ctx, g: Guild, reason: string): Snapshot {
  const temp = new Set([...ctx.db.list('autoroom', g.id), ...ctx.db.list('ticket', g.id)].map(x => x.id))
  return {
    created: Date.now(), reason,
    roles: g.roles.cache.filter(r => !r.managed && r.id !== g.id).map(r => ({ id: r.id, name: r.name, color: r.colors.primaryColor, hoist: r.hoist, mentionable: r.mentionable, permissions: String(r.permissions.bitfield), position: r.rawPosition, members: [...r.members.keys()] })),
    channels: g.channels.cache.filter(c => !c.isThread() && !temp.has(c.id)).map(c => ({
      id: c.id, name: c.name, type: c.type, parent: c.parentId, position: 'rawPosition' in c ? c.rawPosition : 0, topic: 'topic' in c ? c.topic : null, nsfw: 'nsfw' in c ? c.nsfw : false, slowmode: 'rateLimitPerUser' in c ? (c.rateLimitPerUser ?? 0) : 0,
      bitrate: c.isVoiceBased() ? c.bitrate : null, userLimit: c.isVoiceBased() ? c.userLimit : null,
      overwrites: 'permissionOverwrites' in c ? c.permissionOverwrites.cache.map(o => ({ id: o.id, type: o.type, allow: String(o.allow.bitfield), deny: String(o.deny.bitfield) })) : [],
    })),
  }
}
export function saveSnapshot(ctx: Ctx, g: Guild, reason: string) {
  const id = newId()
  ctx.db.put('snapshot', id, g.id, capture(ctx, g, reason))
  for (const old of ctx.db.list<Snapshot>('snapshot', g.id).slice(20)) ctx.db.del('snapshot', old.id)
  return id
}
/** Recreates what is missing. Never deletes or changes anything that exists. `only` limits it to these ids. */
export async function restore(ctx: Ctx, g: Guild, snap: Snapshot, only?: Set<string>) {
  const map = new Map<string, string>(), want = (id: string) => !only || only.has(id)
  let roles = 0, channels = 0, failed = 0
  const mine = g.members.me!.permissions.bitfield
  for (const r of [...snap.roles].sort((a, b) => a.position - b.position)) {
    if (g.roles.cache.has(r.id) || !want(r.id)) continue
    try {
      const made = await g.roles.create({ name: r.name, colors: { primaryColor: r.color }, hoist: r.hoist, mentionable: r.mentionable, permissions: g.members.me!.permissions.has(P.Administrator) ? BigInt(r.permissions) : BigInt(r.permissions) & mine, reason: 'Restore' })
      map.set(r.id, made.id); roles++
      for (const m of r.members) if (!ctx.db.doc('quarantine', `${g.id}:${m}`)) await g.members.cache.get(m)?.roles.add(made).catch(() => {})
    } catch (e) { failed++; console.error('[restore role]', (e as Error).message) }
  }
  // Categories first, so that children can be put back into them.
  for (const c of [...snap.channels].sort((a, b) => Number(b.type === ChannelType.GuildCategory) - Number(a.type === ChannelType.GuildCategory) || a.position - b.position)) {
    if (g.channels.cache.has(c.id) || !want(c.id)) continue
    try {
      const parent = c.parent && (map.get(c.parent) ?? c.parent)
      const made = await g.channels.create({
        name: c.name, type: c.type as GuildChannelCreateOptions['type'], parent: parent && g.channels.cache.has(parent) ? parent : undefined, position: c.position, topic: c.topic ?? undefined, nsfw: c.nsfw, rateLimitPerUser: c.slowmode || undefined, bitrate: c.bitrate ? Math.min(c.bitrate, g.maximumBitrate) : undefined, userLimit: c.userLimit ?? undefined, reason: 'Restore',
        permissionOverwrites: c.overwrites.map(o => ({ id: map.get(o.id) ?? o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) })).filter(o => o.type === OverwriteType.Member ? g.members.cache.has(o.id) : g.roles.cache.has(o.id)),
      } as GuildChannelCreateOptions)
      map.set(c.id, made.id); channels++
      if (c.type === ChannelType.GuildCategory) for (const k of snap.channels) if (k.parent === c.id) { const child = g.channels.cache.get(k.id); if (child && !child.parentId && 'setParent' in child) await child.setParent(made.id, { lockPermissions: false }).catch(() => {}) }
    } catch (e) { failed++; console.error('[restore channel]', (e as Error).message) }
  }
  return { roles, channels, failed }
}

// ---------- quarantine ----------
const making = new Map<string, Promise<Role>>()
/** Shared, so that a raid does not create one role per person. */
export function quarantineRole(ctx: Ctx, g: Guild): Promise<Role> {
  const p = making.get(g.id) ?? makeRole(ctx, g).finally(() => making.delete(g.id))
  making.set(g.id, p)
  return p
}
async function makeRole(ctx: Ctx, g: Guild): Promise<Role> {
  const known = ctx.db.doc<{ role: string }>('quarantine_role', g.id)
  const old = known && g.roles.cache.get(known.role)
  if (old) return old
  const role = await g.roles.create({ name: 'Quarantine', permissions: 0n, colors: { primaryColor: 0x5c5f66 }, reason: 'Protection' })
  ctx.db.put('quarantine_role', g.id, g.id, { role: role.id })
  for (const c of g.channels.cache.values()) if ('permissionOverwrites' in c) await c.permissionOverwrites.edit(role, { ViewChannel: false, SendMessages: false, Connect: false }).catch(() => {})
  return role
}
export async function quarantine(ctx: Ctx, m: GuildMember, reason: string) {
  const g = m.guild, key = `${g.id}:${m.id}`
  if (m.id === g.ownerId || !m.manageable) throw new UserError('This person is above me, I cannot put them in quarantine.')
  const known = ctx.db.doc<{ role: string }>('quarantine_role', g.id)?.role, there = known && g.roles.cache.has(known) ? known : null
  if (!ctx.db.doc('quarantine', key)) ctx.db.put('quarantine', key, g.id, { user: m.id, name: m.user.username, reason, at: Date.now(), roles: m.roles.cache.filter(r => !r.managed && r.id !== g.id && r.id !== there).map(r => r.id) })
  // Power goes first. Making the role can take minutes on a big server.
  await m.roles.set([...m.roles.cache.filter(r => r.managed).keys(), ...(there ? [there] : [])], reason)
  if (!there) await m.roles.add((await quarantineRole(ctx, g)).id, reason)
  if (m.voice.channel) await m.voice.disconnect(reason).catch(() => {})
  // Permissions given to the person directly would beat the role, so they are parked until release.
  await inTurn(g, async () => { for (const c of g.channels.cache.values()) if ('permissionOverwrites' in c) {
    const o = c.permissionOverwrites.cache.get(m.id)
    if (!o || !(o.allow.bitfield & (P.ViewChannel | P.Connect | P.SendMessages))) continue
    const q = ctx.db.doc<Quarantined>('quarantine', key)
    if (!q) return // released while waiting
    if (!ctx.db.doc('autoroom', c.id)) ctx.db.put('quarantine', key, g.id, { ...q, parked: { ...q.parked, [c.id]: { allow: String(o.allow.bitfield), deny: String(o.deny.bitfield) } } })
    await o.delete(reason).catch(e => console.error('[quarantine]', c.name, e.message))
  } })
  // Again, in case they rejoined before their permissions were gone.
  if (m.voice.channel) await m.voice.disconnect(reason).catch(() => {})
  ctx.bus.emit('live', { type: 'security', guild: g.id })
}
const queue = new Map<string, Promise<unknown>>()
/** Release and lockdown both rewrite channel permissions, so per server only one of them runs at a time. */
function inTurn<T>(g: Guild, job: () => Promise<T>): Promise<T> {
  const p = (queue.get(g.id) ?? Promise.resolve()).then(job, job)
  queue.set(g.id, p.catch(() => {}))
  return p
}
export const release = (ctx: Ctx, g: Guild, userId: string) => inTurn(g, () => releaseNow(ctx, g, userId))
async function releaseNow(ctx: Ctx, g: Guild, userId: string) {
  const key = `${g.id}:${userId}`, q = ctx.db.doc<Quarantined>('quarantine', key)
  if (!q) throw new UserError('This person is not in quarantine.')
  // Giving back personal permissions would open locked channels.
  if (ctx.db.doc('lockdown', g.id)) throw new UserError('End the lockdown first, then you can release this person.')
  const m = await g.members.fetch(userId).catch(() => null)
  // Removed first, or the watcher below would take the returned roles away again.
  ctx.db.del('quarantine', key)
  try { if (m) await m.roles.set([...m.roles.cache.filter(r => r.managed).keys(), ...q.roles.filter(r => g.roles.cache.get(r)?.editable)], 'Quarantine lifted') } catch (e) { ctx.db.put('quarantine', key, g.id, q); throw e }
  if (m) for (const [id, o] of Object.entries(q.parked ?? {})) {
    const c = g.channels.cache.get(id)
    // Permissions set in the meantime are the newer decision.
    if (!c || !('permissionOverwrites' in c) || c.permissionOverwrites.cache.has(userId)) continue
    await ctx.client.rest.put(`/channels/${id}/permissions/${userId}`, { body: { type: 1, ...o }, reason: 'Quarantine lifted' }).catch(e => console.error('[release]', e.message))
  }
  if (m) await refreshRooms(ctx, g, userId)
  ctx.bus.emit('live', { type: 'security', guild: g.id })
}

// ---------- lockdown ----------
const LOCK = P.SendMessages | P.SendMessagesInThreads | P.CreatePublicThreads | P.CreatePrivateThreads | P.AddReactions | P.Connect
/** Which bits to give back to @everyone when a lockdown ends. */
export const unlockBits = (now: { allow: bigint; deny: bigint }, before: { allow: bigint; deny: bigint }) => ({ allow: (now.allow & ~LOCK) | (before.allow & LOCK), deny: (now.deny & ~LOCK) | (before.deny & LOCK) })
type Bits = { type: OverwriteType; allow: string; deny: string }
type Locked = Record<string, Record<string, Bits>>
const STAFF = P.Administrator | P.ManageGuild | P.ManageChannels | P.ManageMessages | P.ModerateMembers
/** Codes that mean the bot can never edit this channel: no access, no permission, channel gone. */
const HOPELESS = new Set<unknown>([50001, 50013, 10003])
export const lockdown = (ctx: Ctx, g: Guild, on: boolean, reason: string) => inTurn(g, () => lockdownNow(ctx, g, on, reason))
async function lockdownNow(ctx: Ctx, g: Guild, on: boolean, reason: string) {
  const state = ctx.db.doc<Locked>('lockdown', g.id)
  if (on === !!state) return
  const save = (s: Locked) => ctx.db.put('lockdown', g.id, g.id, s)
  const write = (id: string, list: { id: string; type: OverwriteType; allow: bigint; deny: bigint }[]) => ctx.client.rest.patch(`/channels/${id}`, { body: { permission_overwrites: list.map(o => ({ id: o.id, type: o.type, allow: String(o.allow), deny: String(o.deny) })) }, reason })
  // The cache can still hold a permission that quarantine has just parked. Writing the list must not bring it back.
  const parked = new Set(ctx.db.list<Quarantined>('quarantine', g.id).flatMap(q => Object.keys(q.parked ?? {}).map(c => `${c}:${q.user}`)))
  // AutoRoom permissions are removed without being parked, because release computes them anew.
  const barred = (c: string, o: { id: string; allow: { bitfield: bigint } }) => parked.has(`${c}:${o.id}`) || ((o.allow.bitfield & (P.ViewChannel | P.Connect | P.SendMessages)) !== 0n && !!ctx.db.doc('autoroom', c) && !!ctx.db.doc('quarantine', `${g.id}:${o.id}`))
  const current = (c: { id: string; permissionOverwrites: { cache: Map<string, { id: string; type: OverwriteType; allow: { bitfield: bigint }; deny: { bitfield: bigint } }> } }) => [...c.permissionOverwrites.cache.values()].filter(o => !barred(c.id, o)).map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }))
  const exempt = (id: string) => { const r = g.roles.cache.get(id); if (r) return r.managed || (r.permissions.bitfield & STAFF) !== 0n; const m = g.members.cache.get(id); return !!m && (m.user.bot || (m.permissions.bitfield & STAFF) !== 0n) }
  if (on) {
    const before: Locked = {}, jobs: [string, ReturnType<typeof current>][] = []
    for (const c of g.channels.cache.values()) {
      // Tickets stay open: that is how members reach the team meanwhile.
      if (!('permissionOverwrites' in c) || c.type === ChannelType.GuildCategory || ctx.db.doc('ticket', c.id)) continue
      const list = current(c)
      if (!list.some(o => o.id === g.id)) list.push({ id: g.id, type: OverwriteType.Role, allow: 0n, deny: 0n })
      const saved: Record<string, Bits> = {}
      // An allow on a role or person beats the deny for @everyone, so those are taken out as well.
      const next = list.map(o => {
        if (o.id !== g.id && (!(o.allow & LOCK) || exempt(o.id))) return o
        saved[o.id] = { type: o.type, allow: String(o.allow), deny: String(o.deny) }
        return { ...o, allow: o.allow & ~LOCK, deny: o.id === g.id ? o.deny | LOCK : o.deny }
      })
      before[c.id] = saved; jobs.push([c.id, next])
    }
    // Written first: if the bot dies half way, the original permissions are still known.
    save(before)
    await Promise.all(jobs.map(([id, next]) => write(id, next).catch(e => { console.error('[lockdown]', id, e.message); if (HOPELESS.has(e.code)) delete before[id] })))
    save(before)
  } else {
    let failed = 0
    await Promise.all(Object.entries(state!).map(async ([id, saved]) => {
      const c = g.channels.cache.get(id)
      try {
        if (c && 'permissionOverwrites' in c) await write(id, current(c).map(o => { const b = saved[o.id]; return b ? { ...o, ...unlockBits(o, { allow: BigInt(b.allow), deny: BigInt(b.deny) }) } : o }))
      } catch (e) { if (!HOPELESS.has((e as { code?: unknown }).code)) { failed++; return } }
      delete state![id]
    }))
    if (failed) { save(state!); throw new UserError(`${failed} channels could not be unlocked. Please try again.`) }
    ctx.db.del('lockdown', g.id)
  }
  await log(ctx, g, 'security', on ? '🔒 Lockdown started' : '🔓 Lockdown ended', reason)
  ctx.bus.emit('live', { type: 'security', guild: g.id })
}

// ---------- detection ----------
const rate = new RateWindow(), joins = new RateWindow(), handled = new Map<string, number>()
const raids = new Map<string, number>()
/** Raid mode survives a restart, so it is kept in the database as well. */
export const raidUntil = (g: Guild) => raids.get(g.id) ?? null
export function setRaid(ctx: Ctx, g: Guild, until: number | null) {
  if (until) { raids.set(g.id, until); ctx.db.put('raid', g.id, g.id, { until }) } else { raids.delete(g.id); ctx.db.del('raid', g.id) }
}
const deleted = new Map<string, { at: number; id: string }[]>()

async function respond(ctx: Ctx, g: Guild, userId: string, why: string, mode: Settings<'security'>['response']) {
  const key = `${g.id}:${userId}`
  // One response per attacker; the rest of the burst only extends the list of things to restore.
  if (Date.now() - (handled.get(key) ?? 0) < 60_000) return
  handled.set(key, Date.now())
  const m = await g.members.fetch(userId).catch(() => null)
  let done = 'Only reported'
  try {
    if (mode !== 'alert' && m) {
      // Integration roles cannot be taken from a bot, so quarantine would leave it with its rights.
      const act = m.user.bot && mode === 'quarantine' ? 'kick' : mode
      if (act === 'quarantine') { await quarantine(ctx, m, why); done = 'Put in quarantine' }
      else if (act === 'kick') { if (!m.kickable) throw new UserError('Person is above me'); await m.kick(why); done = 'Kicked' }
      else { if (!m.bannable) throw new UserError('Person is above me'); await m.ban({ reason: why }); done = 'Banned' }
    }
  } catch (e) { done = `⚠️ Countermeasure failed: ${(e as Error).message}` }
  await log(ctx, g, 'security', '🚨 Attack detected', `<@${userId}>: ${why}`, [['Response', done]])
  const owner = await g.fetchOwner().catch(() => null)
  await owner?.send(card(`<@${userId}> triggered the protection limit (${why}).\n**Response:** ${done}`, 'bad', {}, { title: `🚨 ${clip(g.name, 200)}` })).catch(() => {})
}
const trusted = (g: Guild, s: Settings<'security'>, id: string) => id === g.ownerId || s.trustedUsers.includes(id) || !!g.members.cache.get(id)?.roles.cache.some(r => s.trustedRoles.includes(r.id))
/** Counts one action against someone's limit and responds when it is reached. Returns whether it was. */
export async function countAction(ctx: Ctx, g: Guild, by: string, key: LimitKey): Promise<boolean> {
  const s = ctx.settings.get(g.id, 'security'), lim = s.limits[key]
  if (!s.enabled || trusted(g, s, by) || !rate.hit(`${g.id}:${by}:${key}`, lim.count, lim.seconds)) return false
  await respond(ctx, g, by, `${NAMES[key]}: ${lim.count} in ${lim.seconds} s`, s.response)
  return true
}
/** Whether a join was turned away. Set before any other module sees the member. */
export const verdicts = new WeakMap<GuildMember, Promise<boolean>>()
/** People kicked at the door, who get no goodbye either. */
export const turnedAway = new Set<string>()
const grantsPower = (g: Guild, e: GuildAuditLogsEntry): boolean => {
  if (e.action === AuditLogEvent.MemberRoleUpdate) return e.changes.some(c => c.key === '$add' && (c.new as { id: string }[] | undefined)?.some(r => isDangerous(g.roles.cache.get(r.id)?.permissions.bitfield ?? 0n)))
  if (e.action === AuditLogEvent.RoleUpdate) return e.changes.some(c => String(c.key) === 'permissions' && isDangerous(BigInt(String(c.new ?? 0)) & ~BigInt(String(c.old ?? 0))))
  return false
}

export const security: Module = {
  commands: [
    { data: { name: 'lockdown', description: 'Lock or unlock the server', contexts: [0], default_member_permissions: String(P.Administrator), options: [{ name: 'active', description: 'Lock?', type: O.Boolean, required: true }] }, async run(i, ctx) {
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const on = i.options.getBoolean('active', true)
      await lockdown(ctx, i.guild, on, `By ${i.user.username}`)
      await i.editReply(card(on ? '🔒 All channels are locked.' : '🔓 All channels are open again.', on ? 'warn' : 'good'))
    } },
    { data: { name: 'quarantine', description: 'Put a person in quarantine or release them', contexts: [0], default_member_permissions: String(P.Administrator), options: [{ name: 'user', description: 'Who?', type: O.User, required: true }, { name: 'release', description: 'End the quarantine', type: O.Boolean }] }, async run(i, ctx) {
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const u = i.options.getUser('user', true)
      if (i.options.getBoolean('release')) await release(ctx, i.guild, u.id)
      else await quarantine(ctx, await i.guild.members.fetch(u.id), `By ${i.user.username}`)
      await i.editReply(card('Done.', 'good'))
    } },
  ],
  init(ctx) {
    on(ctx, 'channelDelete', ch => { if ('guildId' in ch && !expected.delete(ch.id) && !ctx.db.doc('autoroom', ch.id) && !ctx.db.doc('ticket', ch.id)) (deleted.get(ch.guildId) ?? deleted.set(ch.guildId, []).get(ch.guildId)!).push({ at: Date.now(), id: ch.id }) })
    on(ctx, 'channelCreate', async ch => { const q = ctx.db.doc<{ role: string }>('quarantine_role', ch.guild.id); if (q && ch.guild.roles.cache.has(q.role) && !ctx.db.doc('autoroom', ch.id)) await ch.permissionOverwrites.edit(q.role, { ViewChannel: false, SendMessages: false, Connect: false }) })
    const targets = new Map<string, Set<string>>()
    on(ctx, 'guildAuditLogEntryCreate', async (e, g) => {
      const s = ctx.settings.get(g.id, 'security'), by = e.executorId
      if (!s.enabled || !by || by === ctx.client.user.id || trusted(g, s, by)) return
      if (e.action === AuditLogEvent.BotAdd && s.blockUnknownBots && e.targetId) {
        const bot = await g.members.fetch(e.targetId).catch(() => null)
        const ok = await bot?.kick('Bot was not added by a trusted person').then(() => true, () => false)
        return log(ctx, g, 'security', 'Unknown bot', `<@${e.targetId}> added by <@${by}>`, [['Response', ok ? 'Removed' : 'Could not be removed']])
      }
      const key = WATCH[e.action] ?? (grantsPower(g, e as GuildAuditLogsEntry) ? 'dangerousRole' : undefined)
      if (!key) return
      const id = `${g.id}:${by}`
      if ((e.action === AuditLogEvent.ChannelDelete || e.action === AuditLogEvent.RoleDelete) && e.targetId) (targets.get(id) ?? targets.set(id, new Set()).get(id)!).add(e.targetId)
      if (!(await countAction(ctx, g, by, key))) return
      if (!s.autoRestore || restoring.has(id)) return
      restoring.add(id)
      try {
        // Let the last entries of the burst arrive before rebuilding.
        await new Promise(r => setTimeout(r, 4000))
        const snap = ctx.db.list<Snapshot>('snapshot', g.id)[0], ids = targets.get(id)
        targets.delete(id)
        if (!snap || !ids?.size) return
        const r = await restore(ctx, g, snap, ids)
        await log(ctx, g, 'security', 'Restore', `${r.roles} roles and ${r.channels} channels created again${r.failed ? `, ${r.failed} failed` : ''}. Messages from deleted channels cannot be recovered.`)
      } finally { restoring.delete(id) }
    })
    // Whatever hands a role to someone in quarantine (button, level, another bot): it is taken back.
    on(ctx, 'guildMemberUpdate', async (_a, m) => {
      if (!ctx.db.doc('quarantine', `${m.guild.id}:${m.id}`)) return
      const role = await quarantineRole(ctx, m.guild), extra = m.roles.cache.filter(r => !r.managed && r.id !== m.guild.id && r.id !== role.id && r.editable)
      for (const r of extra.keys()) await m.roles.remove(r, 'Person is in quarantine')
    })
    on(ctx, 'voiceStateUpdate', async (_a, b) => { if (b.channelId && b.member && ctx.db.doc('quarantine', `${b.guild.id}:${b.id}`)) await b.disconnect('Person is in quarantine') })
    on(ctx, 'guildMemberAdd', m => { const v = screen(m); verdicts.set(m, v); return v })
    /** Raids that were already over when the bot found out about them. Everyone who joined up to this time belongs to them. */
    const past = new Map<string, number>()
    const screen = async (m: GuildMember): Promise<boolean> => {
      const g = m.guild, s = ctx.settings.get(g.id, 'security')
      // Leaving and rejoining must not shake off a quarantine.
      if (ctx.db.doc('quarantine', `${g.id}:${m.id}`)) { await m.roles.add(await quarantineRole(ctx, g)); return true }
      if (!s.enabled || m.user.bot || s.trustedUsers.includes(m.id)) return false
      const act = async (mode: 'alert' | 'kick' | 'quarantine', why: string) => {
        if (mode === 'kick') { turnedAway.add(`${g.id}:${m.id}`); await m.kick(why).catch(e => { turnedAway.delete(`${g.id}:${m.id}`); throw e }) } else if (mode === 'quarantine') await quarantine(ctx, m, why)
        await log(ctx, g, 'security', 'Join blocked', `<@${m.id}> (${m.user.username}): ${why}`, [['Response', { alert: 'Only reported', kick: 'Kicked', quarantine: 'Quarantine' }[mode]]])
        return mode !== 'alert'
      }
      if (s.raid.enabled) {
        // The time of the join, not of the check: after a restart several joins are checked at once.
        const until = raids.get(g.id) ?? 0, at = m.joinedTimestamp ?? Date.now(), end = at + s.raid.minutes * 6e4
        if (joins.hit(g.id, s.raid.joins, s.raid.seconds, at) && until < Date.now() && at > (past.get(g.id) ?? 0)) {
          if (end > Date.now()) setRaid(ctx, g, end); else past.set(g.id, end)
          await log(ctx, g, 'security', '🚨 Raid detected', `${s.raid.joins} joins in ${s.raid.seconds} s. Raid mode for ${s.raid.minutes} minutes.`)
          ctx.bus.emit('live', { type: 'security', guild: g.id })
          if (s.raid.lockdown && end > Date.now()) await lockdown(ctx, g, true, 'Raid detected')
          if (s.raid.action !== 'alert') for (const x of g.members.cache.filter(x => x.id !== m.id && !x.user.bot && !s.trustedUsers.includes(x.id) && Math.abs(at - (x.joinedTimestamp ?? 0)) < s.raid.seconds * 1000).values()) await (s.raid.action === 'kick' ? x.kick('Raid') : quarantine(ctx, x, 'Raid')).catch(() => {})
        }
        if ((raids.get(g.id) ?? 0) > Date.now() || at <= (past.get(g.id) ?? 0)) { if (await act(s.raid.action, 'Raid mode active')) return true }
      }
      if (s.gate.enabled) {
        const days = (Date.now() - m.user.createdTimestamp) / 864e5
        if (days < s.gate.minAccountDays) return act(s.gate.action, `Account is only ${Math.floor(days)} days old`)
        if (s.gate.requireAvatar && !m.user.avatar) return act(s.gate.action, 'No avatar')
      }
      return false
    }
    const restoring = new Set<string>()
    every(600_000, () => {
      rate.sweep(); joins.sweep()
      for (const [g, l] of deleted) deleted.set(g, l.filter(x => Date.now() - x.at < 600_000))
      for (const g of ctx.client.guilds.cache.values()) {
        const h = ctx.settings.get(g.id, 'security').snapshotHours, latest = ctx.db.list<Snapshot>('snapshot', g.id)[0]
        // No snapshot while something is going on, or the damage would become the backup.
        const calm = !(deleted.get(g.id)?.length ?? 0) && !raids.has(g.id) && !ctx.db.doc('lockdown', g.id)
        if (h && calm && (!latest || Date.now() - latest.created > h * 36e5)) saveSnapshot(ctx, g, 'Automatic')
        if ((raids.get(g.id) ?? Infinity) < Date.now()) { setRaid(ctx, g, null); ctx.bus.emit('live', { type: 'security', guild: g.id }) }
      }
    })
    for (const g of ctx.client.guilds.cache.values()) { const r = ctx.db.doc<{ until: number }>('raid', g.id); if (r) raids.set(g.id, r.until) }
    for (const g of ctx.client.guilds.cache.values()) if (!ctx.db.list('snapshot', g.id).length) saveSnapshot(ctx, g, 'First start')
  },
}
