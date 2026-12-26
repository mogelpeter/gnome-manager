import { AuditLogEvent as A, type Attachment, EmbedBuilder, type Guild, type GuildAuditLogsEntry, type GuildMember, type GuildTextBasedChannel, type Message, type PartialMessage, PermissionsBitField } from 'discord.js'
import { type Ctx, every, type Module, on } from '../ctx.ts'
import { newId } from '../db.ts'
import { EVENTS, type EventType, type Kind } from '../lib/events.ts'
import { clip } from '../lib/text.ts'
import { invitedBy } from './invites.ts'

const COLORS: Record<Kind, number> = { messages: 0x5b8def, members: 0x3fb68b, voice: 0x9b7bea, moderation: 0xe8a13a, server: 0x7d8590, security: 0xe5484d }
type File = { id?: string; name: string; data: Buffer }
interface Extra { type?: EventType; user?: string | null; channel?: string | null; files?: File[] }

// ---------- writing to Discord ----------
interface Out { embed: EmbedBuilder; size: number; files: File[] }
const lines = new Map<string, { list: Out[]; pump: Promise<void> }>()
/** While one message is on its way, further entries collect and leave together. A burst then costs a few messages instead of dozens. */
function post(ch: GuildTextBasedChannel, o: Out): Promise<void> {
  const line = lines.get(ch.id)
  if (line) { line.list.push(o); return line.pump }
  const list = [o], mine = { list, pump: Promise.resolve() }
  lines.set(ch.id, mine)
  mine.pump = (async () => {
    while (list.length) {
      const take = [list.shift()!]
      // Discord allows 10 embeds with 6000 characters in total. Entries with files go alone, so that the files are below the right one.
      while (list.length && take.length < 10 && !take[0]!.files.length && !list[0]!.files.length && take.reduce((n, x) => n + x.size, list[0]!.size) < 5800) take.push(list.shift()!)
      await ch.send({ embeds: take.map(x => x.embed), files: take[0]!.files.map(f => ({ attachment: f.data, name: f.name })), allowedMentions: { parse: [] } }).catch(err => console.error('[log]', err.message))
    }
    lines.delete(ch.id)
  })()
  return mine.pump
}
/** Discord takes 10 files and 10 MB per message. Whatever is over stays in the panel. */
const sendable = (files: File[]) => { let room = 9 << 20; return files.slice(0, 10).filter(f => (f.data.length <= room ? ((room -= f.data.length), true) : false)) }
/** Panel feed plus, when configured, the Discord log channel. Never throws. */
export async function log(ctx: Ctx, guild: Guild, kind: Kind, title: string, text = '', fields: [string, string][] = [], o: Extra = {}) {
  const s = ctx.settings.get(guild.id, 'logs'), own = o.type && s.events[o.type]
  if (own?.off) return
  const full = fields.filter(([, v]) => v), files = o.files ?? []
  ctx.db.event(guild.id, kind, clip(text ? `${title}: ${text}` : title, 500), { type: o.type, user: o.user, channel: o.channel, data: full.length || files.length ? { fields: full.map(([k, v]) => [k, clip(v, 4000)]), files: files.filter(f => f.id).map(f => ({ id: f.id, name: f.name })) } : undefined })
  ctx.bus.emit('live', { type: 'log', guild: guild.id })
  const to = own?.channel ?? s[kind], channel = s.enabled && to ? guild.channels.cache.get(to) : null
  if (!channel?.isTextBased()) return
  const e = new EmbedBuilder().setColor(o.type ? EVENTS[o.type][2] : COLORS[kind]).setTitle(clip(title, 256)).setTimestamp()
  if (text) e.setDescription(clip(text, 1500))
  // A field holds 1024 characters, a message up to 4000.
  const parts = full.flatMap(([name, value]) => (clip(value, 3900).match(/[^]{1,1024}/g) ?? []).map((v, n) => ({ name: n ? '\u200b' : name, value: v.trim() ? v : '\u200b' })))
  let room = 5500 - (e.data.title?.length ?? 0) - (e.data.description?.length ?? 0)
  const fit = parts.slice(0, 25).filter(f => (room -= f.name.length + f.value.length) > 0)
  if (fit.length) e.addFields(fit)
  if (o.user) e.setFooter({ text: `User ID ${o.user}` })
  await post(channel, { embed: e, size: 5500 - room + 30, files: sendable(files) })
}

// ---------- copies of messages ----------
interface Kept { id: string; author: string; at: number; content: string; files: { id: string | null; name: string }[] }
const MAX_FILE = 8 << 20, MAX_ALL = 300 << 20
let used = 0
const measure = (ctx: Ctx) => { used = ctx.db.get<{ n: number | null }>("SELECT SUM(LENGTH(data)) n FROM files WHERE owner LIKE 'msg:%' OR owner LIKE 'log:%'")!.n ?? 0 }
const kept = (ctx: Ctx, id: string): Kept | undefined => { const r = ctx.db.get<Omit<Kept, 'files'> & { files: string }>('SELECT id,author,at,content,files FROM messages WHERE id=?', id); return r && { ...r, files: JSON.parse(r.files) } }
const forget = (ctx: Ctx, id: string) => { ctx.db.run('DELETE FROM files WHERE owner=?', `msg:${id}`); ctx.db.run('DELETE FROM messages WHERE id=?', id) }
async function keepMessage(ctx: Ctx, m: Message<true>, withFiles: boolean) {
  const list = [...m.attachments.values()]
  ctx.db.run('INSERT OR REPLACE INTO messages VALUES(?,?,?,?,?,?,?)', m.id, m.guildId, m.channelId, m.author.id, m.createdTimestamp, m.content, JSON.stringify(list.map(a => ({ id: null, name: a.name }))))
  if (!withFiles || !list.length) return
  const load = async (a: Attachment) => {
    if (a.size > MAX_FILE || used + a.size > MAX_ALL) return { id: null, name: a.name }
    used += a.size
    const r = await fetch(a.url, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
    if (!r?.ok) return { id: null, name: a.name }
    const id = newId(); ctx.db.run('INSERT INTO files VALUES(?,?,?,?,?,?)', id, m.guildId, `msg:${m.id}`, a.name, a.contentType ?? '', Buffer.from(await r.arrayBuffer()))
    return { id, name: a.name }
  }
  const files: { id: string | null; name: string }[] = []
  for (const a of list) files.push(await load(a))
  // Deleted while its files were loading: then nobody will ever ask for them.
  if (!ctx.db.run('UPDATE messages SET files=? WHERE id=?', JSON.stringify(files), m.id).changes) ctx.db.run('DELETE FROM files WHERE owner=?', `msg:${m.id}`)
}
/** Takes the files of a deleted message over into the log. */
function takeFiles(ctx: Ctx, k: Kept): File[] {
  const out: File[] = []
  for (const f of k.files) { const r = f.id && ctx.db.get<{ data: Uint8Array }>('SELECT data FROM files WHERE id=?', f.id); if (r) out.push({ id: f.id!, name: f.name, data: Buffer.from(r.data) }) }
  ctx.db.run('UPDATE files SET owner=? WHERE owner=?', `log:${Date.now()}`, `msg:${k.id}`)
  return out
}
export function prune(ctx: Ctx, now = Date.now()) {
  for (const g of ctx.client.guilds.cache.values()) {
    const s = ctx.settings.get(g.id, 'logs'), old = now - s.keepDays * 864e5, history = now - s.historyDays * 864e5
    ctx.db.run("DELETE FROM files WHERE guild=? AND owner IN (SELECT 'msg:'||id FROM messages WHERE guild=? AND at<?)", g.id, g.id, old)
    ctx.db.run('DELETE FROM messages WHERE guild=? AND at<?', g.id, old)
    ctx.db.run('DELETE FROM events WHERE guild=? AND at<?', g.id, history)
    ctx.db.run("DELETE FROM files WHERE guild=? AND owner LIKE 'log:%' AND CAST(SUBSTR(owner,5) AS INTEGER)<?", g.id, history)
  }
  measure(ctx)
}

// ---------- the audit log ----------
type Entry = GuildAuditLogsEntry
const AUDIT: Partial<Record<A, [EventType, string]>> = {
  [A.ChannelCreate]: ['channel_create', 'Channel created'], [A.ChannelDelete]: ['channel_delete', 'Channel deleted'], [A.ChannelUpdate]: ['channel_update', 'Channel changed'],
  [A.ChannelOverwriteCreate]: ['channel_perms', 'Channel permissions added'], [A.ChannelOverwriteUpdate]: ['channel_perms', 'Channel permissions changed'], [A.ChannelOverwriteDelete]: ['channel_perms', 'Channel permissions removed'],
  [A.ThreadCreate]: ['thread_create', 'Thread created'], [A.ThreadDelete]: ['thread_delete', 'Thread deleted'], [A.ThreadUpdate]: ['thread_update', 'Thread changed'],
  [A.RoleCreate]: ['role_create', 'Role created'], [A.RoleDelete]: ['role_delete', 'Role deleted'], [A.RoleUpdate]: ['role_update', 'Role changed'], [A.GuildUpdate]: ['server_update', 'Server changed'],
  [A.WebhookCreate]: ['webhook', 'Webhook created'], [A.WebhookUpdate]: ['webhook', 'Webhook changed'], [A.WebhookDelete]: ['webhook', 'Webhook deleted'], [A.BotAdd]: ['bot', 'Bot added'], [A.IntegrationCreate]: ['bot', 'Integration added'], [A.IntegrationDelete]: ['bot', 'Integration removed'],
  [A.EmojiCreate]: ['emoji', 'Emoji created'], [A.EmojiUpdate]: ['emoji', 'Emoji changed'], [A.EmojiDelete]: ['emoji', 'Emoji deleted'], [A.StickerCreate]: ['emoji', 'Sticker created'], [A.StickerUpdate]: ['emoji', 'Sticker changed'], [A.StickerDelete]: ['emoji', 'Sticker deleted'],
  [A.SoundboardSoundCreate]: ['emoji', 'Sound created'], [A.SoundboardSoundUpdate]: ['emoji', 'Sound changed'], [A.SoundboardSoundDelete]: ['emoji', 'Sound deleted'],
  [A.InviteCreate]: ['invite', 'Invite created'], [A.InviteDelete]: ['invite', 'Invite deleted'], [A.InviteUpdate]: ['invite', 'Invite changed'],
  [A.GuildScheduledEventCreate]: ['schedule', 'Event created'], [A.GuildScheduledEventUpdate]: ['schedule', 'Event changed'], [A.GuildScheduledEventDelete]: ['schedule', 'Event deleted'], [A.StageInstanceCreate]: ['schedule', 'Stage started'], [A.StageInstanceUpdate]: ['schedule', 'Stage changed'], [A.StageInstanceDelete]: ['schedule', 'Stage ended'],
  [A.AutoModerationRuleCreate]: ['automod_rule', 'AutoMod rule created'], [A.AutoModerationRuleUpdate]: ['automod_rule', 'AutoMod rule changed'], [A.AutoModerationRuleDelete]: ['automod_rule', 'AutoMod rule deleted'], [A.AutoModerationBlockMessage]: ['automod', 'Message blocked by Discord'], [A.AutoModerationFlagToChannel]: ['automod', 'Message reported by Discord'], [A.AutoModerationUserCommunicationDisabled]: ['automod', 'Timeout by Discord'],
  [A.MessagePin]: ['message_pin', 'Message pinned'], [A.MessageUnpin]: ['message_pin', 'Message unpinned'], [A.MemberRoleUpdate]: ['member_roles', 'Roles changed'], [A.MemberMove]: ['voice_moderator', 'People moved'], [A.MemberDisconnect]: ['voice_moderator', 'People disconnected'],
  [A.MemberKick]: ['mod_kick', 'Kick'], [A.MemberBanAdd]: ['mod_ban', 'Ban'], [A.MemberBanRemove]: ['mod_unban', 'Unban'], [A.MemberPrune]: ['mod_kick', 'Inactive members removed'],
}
const PERSON = new Set<A>([A.MemberRoleUpdate, A.MemberKick, A.MemberBanAdd, A.MemberBanRemove, A.BotAdd, A.AutoModerationBlockMessage, A.AutoModerationFlagToChannel, A.AutoModerationUserCommunicationDisabled, A.MemberUpdate, A.MessagePin, A.MessageUnpin])
const names = (bits: unknown) => { try { return new PermissionsBitField(BigInt(String(bits ?? 0))).toArray() } catch { return [] } }
const words = (k: string) => { const s = k.replace(/^\$/, '').replace(/_/g, ' '); return s[0]!.toUpperCase() + s.slice(1) }
const show = (v: unknown): string => v === undefined || v === null || v === '' ? 'nothing' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : clip(typeof v === 'object' ? JSON.stringify(v) : String(v), 300)
/** What changed, one line each. Permissions are listed by name. */
export function changes(list: readonly { key: string; old?: unknown; new?: unknown }[]): string {
  const out: string[] = []
  for (const c of list) {
    if (/^(id|type|guild_id|application_id|position|permission_overwrites|available_tags|flags|.*_hash|colors)$/.test(c.key)) { if (/_hash$/.test(c.key)) out.push(`${words(c.key.replace(/_hash$/, ''))}: new picture`); continue }
    if (/^(permissions|allow|deny)$/.test(c.key)) {
      const a = names(c.old), b = names(c.new), plus = b.filter(x => !a.includes(x)), minus = a.filter(x => !b.includes(x))
      if (plus.length) out.push(`${c.key === 'deny' ? 'Now denied' : 'Now allowed'}: ${plus.join(', ')}`)
      if (minus.length) out.push(`${c.key === 'deny' ? 'No longer denied' : 'No longer allowed'}: ${minus.join(', ')}`)
    } else if (c.key === 'color') out.push(`Color: ${[c.old, c.new].map(x => `#${Number(x ?? 0).toString(16).padStart(6, '0')}`).join(' → ')}`)
    else if (c.old === undefined) out.push(`${words(c.key)}: ${show(c.new)}`)
    else out.push(`${words(c.key)}: ${show(c.old)} → ${show(c.new)}`)
  }
  return out.join('\n')
}
async function audit(ctx: Ctx, e: Entry, g: Guild) {
  const me = e.executorId === ctx.client.user.id, by = e.executorId && !me ? ` by <@${e.executorId}>` : me ? ' by the bot' : ''
  const list = e.changes as { key: string; old?: unknown; new?: unknown }[], reason: [string, string] = ['Reason', e.reason ?? '']
  if (e.action === A.MemberUpdate) {
    const t = e.targetId, quiet = ignored(ctx, g, null, t), of = (k: string) => (quiet && k !== 'communication_disabled_until' ? undefined : list.find(c => c.key === k))
    const nick = of('nick'), mute = of('mute'), deaf = of('deaf'), out = of('communication_disabled_until')
    if (nick) await log(ctx, g, 'members', 'Nickname changed', `<@${t}>${e.executorId === t ? '' : by}`, [['Before', show(nick.old)], ['After', show(nick.new)]], { type: 'member_name', user: t })
    for (const [c, on, off] of [[mute, 'Muted', 'Unmuted'], [deaf, 'Deafened', 'Undeafened']] as const) if (c) await log(ctx, g, 'voice', c.new ? on : off, `<@${t}>${by}`, [], { type: 'voice_mute', user: t })
    // Timeouts given through the bot are logged with their case.
    if (out && !me) { const end = out.new ? Date.parse(String(out.new)) : 0; await log(ctx, g, 'moderation', end ? 'Timeout' : 'Timeout removed', `<@${t}>${by}`, [reason, ['Ends', end ? `<t:${Math.floor(end / 1000)}:R>` : '']], { type: end ? 'mod_timeout' : 'mod_untimeout', user: t }) }
    return
  }
  const known = AUDIT[e.action]
  if (!known) return
  const [type, title] = known, kind = EVENTS[type][0]
  if (me && (type === 'mod_kick' || type === 'mod_ban' || type === 'mod_unban')) return
  // Rooms come and go all day. They are not changes to the server.
  if (me && (e.reason?.startsWith('AutoRoom') || (e.targetId && (ctx.db.doc('autoroom', e.targetId) || ctx.db.doc('ticket', e.targetId))))) return
  const x = e.extra as { channel?: { id: string }; count?: number; removed?: number; messageId?: string; id?: string; name?: string; autoModerationRuleName?: string } | null
  const name = list.find(c => c.key === 'name' || c.key === 'code'), named = String(name?.new ?? name?.old ?? '')
  const where = x?.channel?.id ?? (type.startsWith('channel') || type.startsWith('thread') ? e.targetId : null)
  const target = PERSON.has(e.action) ? (e.targetId ? `<@${e.targetId}>` : '') : type.startsWith('channel') && e.action !== A.ChannelDelete || type.startsWith('thread') && e.action !== A.ThreadDelete ? `<#${e.targetId}>` : type.startsWith('role') && e.action !== A.RoleDelete ? `<@&${e.targetId}>` : named || (e.target && 'name' in e.target && e.target.name ? String(e.target.name) : '')
  const count = x?.count ?? x?.removed
  if (['messages', 'members', 'voice'].includes(kind) && ignored(ctx, g, where ? ((g.channels.cache.get(where) as Where | undefined) ?? { id: where }) : null, PERSON.has(e.action) ? e.targetId : null)) return
  const text = [target, count ? `${count} ${Number(count) === 1 ? 'person' : 'people'}` : '', x?.channel?.id ? `in <#${x.channel.id}>` : ''].filter(Boolean).join(' ')
  const fields: [string, string][] = [reason]
  if (e.action === A.MemberRoleUpdate) for (const [k, l] of [['$add', 'Given'], ['$remove', 'Taken']] as const) fields.push([l, ((list.find(c => c.key === k)?.new ?? []) as { id: string }[]).map(r => `<@&${r.id}>`).join(' ')])
  else if (type === 'channel_perms') fields.push(['For', x?.id ? (g.roles.cache.has(x.id) ? `<@&${x.id}>` : `<@${x.id}>`) : ''], ['Changes', changes(list)])
  else if (x?.autoModerationRuleName) fields.push(['Rule', x.autoModerationRuleName])
  else if (x?.messageId) fields.push(['Message', `https://discord.com/channels/${g.id}/${x.channel?.id}/${x.messageId}`])
  else if (!/_delete$/.test(type)) fields.push(['Changes', changes(list.filter(c => !(c.key === 'name' && c.old === undefined)))])
  // Reordering changes only the position, which is not worth an entry.
  if (['channel_update', 'role_update', 'thread_update', 'server_update'].includes(type) && !fields.some(([k, v]) => k === 'Changes' && v)) return
  await log(ctx, g, kind, title, `${text}${by}`, fields, { type, user: PERSON.has(e.action) ? e.targetId : e.executorId, channel: where })
}

// ---------- what is left out ----------
type Where = { id: string; parentId?: string | null; parent?: { parentId?: string | null } | null }
/** Channels count with their threads, categories with everything inside. */
export const ignoredChannel = (list: string[], c: Where | null | undefined) => !!c && [c.id, c.parentId, c.parent?.parentId].some(x => !!x && list.includes(x))
function ignored(ctx: Ctx, g: Guild, c: Where | null, user: string | null | undefined, m?: { roles: { cache: Map<string, unknown> } } | null) {
  const s = ctx.settings.get(g.id, 'logs'), member = m ?? (user ? g.members.cache.get(user) : null)
  return ignoredChannel(s.ignoreChannels, c) || (!!user && s.ignoreUsers.includes(user)) || s.ignoreRoles.some(r => member?.roles.cache.has(r))
}
/** Tickets promise not to store what was written while transcripts are off. That goes for the log as well. */
const secret = (ctx: Ctx, g: Guild, c: Where) => [c.id, c.parentId].some(x => x && ctx.db.doc('ticket', x)) && !ctx.settings.get(g.id, 'tickets').transcripts
const off = (ctx: Ctx, g: Guild, type: EventType) => !!ctx.settings.get(g.id, 'logs').events[type]?.off
const HIDDEN = '(not shown, transcripts are off)'
const ts = (t: number | null | undefined) => (t ? `<t:${Math.floor(t / 1000)}:R>` : '')

export const logs: Module = {
  init(ctx) {
    const deletions: { by: string; user: string | null; channel: string; at: number }[] = []
    const bot = (g: Guild, author: { bot: boolean } | null | undefined, id?: string) => ctx.settings.get(g.id, 'logs').ignoreBots && (author ?? (id ? ctx.client.users.cache.get(id) : null))?.bot
    const mine = (m: { author?: { id: string } | null }) => m.author?.id === ctx.client.user.id
    on(ctx, 'messageCreate', async m => {
      if (!m.inGuild() || m.system || mine(m)) return
      const s = ctx.settings.get(m.guildId, 'logs')
      if (!s.keepDays || bot(m.guild, m.author) || ignored(ctx, m.guild, m.channel, m.author.id, m.member) || secret(ctx, m.guild, m.channel)) return
      await keepMessage(ctx, m, s.keepFiles)
    })
    const content = (m: Message | PartialMessage, k: Kept | undefined) => m.content || k?.content || (m.embeds?.length ? `(${m.embeds.length} embed)` : '')
    on(ctx, 'messageDelete', async m => {
      const g = m.guild, k = kept(ctx, m.id), author = m.author?.id ?? k?.author
      if (!g) return
      if (mine(m) || bot(g, m.author, k?.author) || ignored(ctx, g, m.channel as Where, author) || off(ctx, g, 'message_delete')) return forget(ctx, m.id)
      if (!author) return
      const hide = secret(ctx, g, m.channel as Where), files = k && !hide ? takeFiles(ctx, k) : []
      forget(ctx, m.id)
      // Discord reports who did it a moment later, and only for messages of other people.
      await new Promise(r => setTimeout(r, 900))
      const by = deletions.find(d => d.user === author && d.channel === m.channelId && Date.now() - d.at < 5000)
      const pinged = m.partial ? [] : [...m.mentions.users.filter(u => u.id !== author && !u.bot).map(u => `<@${u.id}>`), ...m.mentions.roles.map(r => `<@&${r.id}>`), ...(m.mentions.everyone ? ['everyone'] : [])]
      const missing = [...(m.attachments?.map(a => a.name) ?? k?.files.map(f => f.name) ?? [])].filter(n => !files.some(f => f.name === n))
      const text = content(m, k), sent = sendable(files)
      await log(ctx, g, 'messages', pinged.length ? 'Message with a ping deleted' : 'Message deleted', `<@${author}> in <#${m.channelId}>${by ? `, deleted by <@${by.by}>` : ''}`, [['Content', hide ? HIDDEN : text || (files.length || missing.length ? '' : '(unknown)')], ['Pinged', pinged.slice(0, 20).join(' ')], ['Files', hide ? '' : [...missing, ...files.filter(f => !sent.includes(f)).map(f => `${f.name} (in the panel)`)].join('\n')], ['Written', ts(m.createdTimestamp ?? k?.at)]], { type: 'message_delete', user: author, channel: m.channelId, files })
    })
    on(ctx, 'messageUpdate', async (a, b) => {
      const g = b.guild, k = kept(ctx, b.id)
      if (!g || !b.author || mine(b) || bot(g, b.author) || ignored(ctx, g, b.channel as Where, b.author.id, b.member)) return
      const before = a.partial ? k?.content : (a.content ?? '')
      // Discord also sends this event when it adds a link preview. Without the old text only the time of the edit tells.
      if (before === undefined ? !b.editedTimestamp || Date.now() - b.editedTimestamp > 60_000 : before === b.content) return
      if (k) ctx.db.run('UPDATE messages SET content=? WHERE id=?', b.content ?? '', b.id)
      const hide = secret(ctx, g, b.channel as Where)
      await log(ctx, g, 'messages', 'Message edited', `<@${b.author.id}> in <#${b.channelId}> · [Open](${b.url})`, hide ? [['Content', HIDDEN]] : [['Before', before ?? '(unknown)'], ['After', b.content || '(empty)']], { type: 'message_edit', user: b.author.id, channel: b.channelId })
    })
    on(ctx, 'messageDeleteBulk', async (ms, ch) => {
      const g = ch.guild, hide = secret(ctx, g, ch as Where), skip = ignored(ctx, g, ch as Where, null) || off(ctx, g, 'message_bulk'), rows: string[] = [], files: File[] = []
      for (const m of [...ms.values()].sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1))) {
        const k = kept(ctx, m.id), author = m.author?.id ?? k?.author, leave = skip || mine(m) || bot(g, m.author, k?.author) || ignored(ctx, g, null, author)
        if (k && !leave && !hide) files.push(...takeFiles(ctx, k))
        forget(ctx, m.id)
        if (leave) continue
        const with_ = (m.attachments?.map(a => a.name) ?? k?.files.map(x => x.name) ?? []).map(n => ` [File: ${n}]`).join('')
        rows.push(`[${new Date(m.createdTimestamp).toISOString().slice(0, 16).replace('T', ' ')}] ${m.author?.username ?? ctx.client.users.cache.get(author ?? '')?.username ?? author ?? '?'}: ${content(m, k) || (with_ ? '' : '(unknown)')}${with_}`)
      }
      if (skip) return
      const id = newId(), data = Buffer.from(rows.join('\n'))
      if (!hide && rows.length) ctx.db.run('INSERT INTO files VALUES(?,?,?,?,?,?)', id, g.id, `log:${Date.now()}`, 'messages.txt', 'text/plain', data)
      await log(ctx, g, 'messages', `${ms.size} messages deleted`, `<#${ch.id}>`, [], { type: 'message_bulk', channel: ch.id, files: hide || !rows.length ? [] : [{ id, name: 'messages.txt', data }, ...files] })
    })
    on(ctx, 'messageReactionRemove', async (r, u) => {
      const m = r.message, g = m.guild
      if (!g || u.bot || u.id === ctx.client.user.id || ignored(ctx, g, m.channel as Where, u.id)) return
      await log(ctx, g, 'messages', 'Reaction removed', `<@${u.id}> in <#${m.channelId}> · [Open](${m.url})`, [['Reaction', String(r.emoji)]], { type: 'reaction_remove', user: u.id, channel: m.channelId })
    })
    on(ctx, 'messageReactionRemoveAll', async m => { if (m.guild && !ignored(ctx, m.guild, m.channel as Where, null)) await log(ctx, m.guild, 'messages', 'All reactions removed', `<#${m.channelId}> · [Open](${m.url})`, [], { type: 'reaction_clear', channel: m.channelId }) })
    // Nothing in a deleted channel can be deleted one by one any more.
    for (const e of ['channelDelete', 'threadDelete'] as const) on(ctx, e, ch => { ctx.db.run("DELETE FROM files WHERE owner IN (SELECT 'msg:'||id FROM messages WHERE channel=?)", ch.id); ctx.db.run('DELETE FROM messages WHERE channel=?', ch.id) })

    on(ctx, 'guildMemberAdd', async m => {
      ctx.db.stat(m.guild.id, 'joins')
      if (ignored(ctx, m.guild, null, m.id, m)) return
      const inv = await invitedBy(ctx, m)
      await log(ctx, m.guild, 'members', 'Joined', `<@${m.id}> (${m.user.username})`, [['Account created', ts(m.user.createdTimestamp)], ['Invited by', inv ? `${inv.inviter ? `<@${inv.inviter}> ` : ''}(${inv.code})` : ''], ['Members', String(m.guild.memberCount)]], { type: 'member_join', user: m.id })
    })
    on(ctx, 'guildMemberRemove', async m => {
      ctx.db.stat(m.guild.id, 'leaves')
      if (ignored(ctx, m.guild, null, m.id, m)) return
      const roles = m.roles?.cache.filter(r => r.id !== m.guild.id).map(r => `<@&${r.id}>`).slice(0, 30).join(' ')
      await log(ctx, m.guild, 'members', 'Left', `<@${m.id}> (${m.user.username})`, [['Joined', ts(m.joinedTimestamp)], ['Roles', roles]], { type: 'member_leave', user: m.id })
    })
    on(ctx, 'guildMemberUpdate', async (a, b) => {
      if (a.partial || ignored(ctx, b.guild, null, b.id, b)) return
      if (!!a.premiumSinceTimestamp !== !!b.premiumSinceTimestamp) await log(ctx, b.guild, 'members', b.premiumSinceTimestamp ? 'Boosts the server' : 'No longer boosts the server', `<@${b.id}>`, [], { type: 'member_boost', user: b.id })
      if (a.avatar !== b.avatar) await log(ctx, b.guild, 'members', 'Server avatar changed', `<@${b.id}> · [Picture](${b.displayAvatarURL({ size: 512 })})`, [], { type: 'member_avatar', user: b.id })
    })
    on(ctx, 'userUpdate', async (a, b) => {
      if (a.partial) return
      for (const g of ctx.client.guilds.cache.values()) {
        if (!g.members.cache.has(b.id) || ignored(ctx, g, null, b.id)) continue
        if (a.username !== b.username || a.globalName !== b.globalName) await log(ctx, g, 'members', 'Name changed', `<@${b.id}>`, [['Before', `${a.displayName} (${a.username})`], ['After', `${b.displayName} (${b.username})`]], { type: 'member_name', user: b.id })
        if (a.avatar !== b.avatar) await log(ctx, g, 'members', 'Avatar changed', `<@${b.id}> · [Picture](${b.displayAvatarURL({ size: 512 })})`, [], { type: 'member_avatar', user: b.id })
      }
    })
    on(ctx, 'voiceStateUpdate', async (a, b) => {
      const m = b.member as GuildMember | null, g = b.guild
      if (ignored(ctx, g, b.channel ?? a.channel, b.id, m)) return
      if (a.channelId !== b.channelId) {
        const [type, title, t] = !a.channelId ? ['voice_join', 'Joined a voice channel', `<#${b.channelId}>`] as const : !b.channelId ? ['voice_leave', 'Left a voice channel', `<#${a.channelId}>`] as const : ['voice_move', 'Changed the voice channel', `<#${a.channelId}> → <#${b.channelId}>`] as const
        return log(ctx, g, 'voice', title, `<@${b.id}> ${t}`, [], { type, user: b.id, channel: b.channelId ?? a.channelId })
      }
      for (const [x, y, name] of [[a.streaming, b.streaming, 'stream'], [a.selfVideo, b.selfVideo, 'camera']] as const) if (!!x !== !!y) await log(ctx, g, 'voice', `${y ? 'Started' : 'Stopped'} the ${name}`, `<@${b.id}> in <#${b.channelId}>`, [], { type: 'voice_stream', user: b.id, channel: b.channelId })
    })
    on(ctx, 'guildAuditLogEntryCreate', async (e, g) => {
      if (e.action === A.MessageDelete && e.executorId) {
        while (deletions.length && Date.now() - deletions[0]!.at > 5000) deletions.shift()
        deletions.push({ by: e.executorId, user: e.targetId, channel: (e.extra as { channel: { id: string } }).channel.id, at: Date.now() })
      }
      await audit(ctx, e as Entry, g)
    })
    prune(ctx); every(3_600_000, () => prune(ctx))
  },
}
