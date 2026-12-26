import { time } from '../config.ts'
import { ActionRowBuilder, ApplicationCommandOptionType as O, AttachmentBuilder, type ButtonInteraction, ButtonBuilder, ButtonStyle, ChannelType, type Guild, type GuildMember, MessageFlags, type ModalSubmitInteraction, PermissionFlagsBits as P, StringSelectMenuBuilder, type TextChannel } from 'discord.js'
import { type ComponentI, type Ctx, every, type GuildCommand, type Module, on, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { baseVars, parseEmoji, expected, forgetParked, quarantined } from '../lib/guild.ts'
import { clip, fill } from '../lib/text.ts'
import type { Settings } from '../settings.ts'
import { publishAt, type Step } from '../lib/placed.ts'
import { log } from './logs.ts'
import { about, card } from '../lib/reply.ts'
import { trouble } from '../lib/trouble.ts'

type S = Settings<'tickets'>
type Category = S['categories'][number]
export type Priority = 'low' | 'medium' | 'high'
export interface Ticket { number: number; user: string; category: string; topic: string; created: number; claimed: string | null; lastAt: number; warned: number | null; priority: Priority | null; firstReply: number | null; answers: { q: string; a: string }[]; base: string; /** The bot account that sent the buttons. */ by?: string }
export interface Closed extends Omit<Ticket, 'warned' | 'base'> { userName: string; closed: number; closedBy: string; reason: string; messages: { at: number; author: string; name: string; text: string; files: { name: string; id: string | null }[] }[]; truncated: boolean; rating: number | null; comment: string; /** Set when transcripts were switched off, so nothing that was written is stored. */ noTranscript?: true }
const PRIO: Record<Priority, string> = { low: '🟢', medium: '🟠', high: '🔴' }

/** Whether the team is there at `now`. `to` earlier than `from` means past midnight. */
export function isOpen(h: S['hours'], now = new Date(), tz = time.zone): boolean {
  if (!h.enabled) return true
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]))
  const d = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday!), t = `${p.hour}:${p.minute}`
  const today = h.days[d]!, before = h.days[(d + 6) % 7]!
  if (before.open && before.to < before.from && t < before.to) return true
  if (!today.open) return false
  return today.to < today.from ? t >= today.from : t >= today.from && t < today.to
}
const staffOf = (s: S, c?: Category) => [...new Set([...s.staffRoles, ...(c?.staffRoles ?? [])])]
const isStaff = (s: S, c: Category | undefined, m: GuildMember) => m.permissions.has(P.ManageChannels) || m.roles.cache.some(r => staffOf(s, c).includes(r.id))
const ACCESS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true }
const ALLOW = P.ViewChannel | P.SendMessages | P.ReadMessageHistory | P.AttachFiles | P.EmbedLinks

export async function publishTickets(ctx: Ctx, guild: Guild, channelId: string | null) {
  const s = ctx.settings.get(guild.id, 'tickets')
  if (!s.categories.length) throw new UserError('Create at least one category first.')
  const row = s.categories.length <= 5
    ? new ActionRowBuilder<any>().addComponents(s.categories.map(t => { const b = new ButtonBuilder().setCustomId(`tk:open:${t.id}`).setLabel(t.name).setStyle(ButtonStyle.Primary); if (t.emoji) b.setEmoji(parseEmoji(t.emoji)); return b }))
    : new ActionRowBuilder<any>().addComponents(new StringSelectMenuBuilder().setCustomId('tk:open').setPlaceholder('Choose a topic').addOptions(s.categories.map(t => ({ label: t.name, value: t.id, ...(t.description && { description: t.description }), ...(t.emoji && { emoji: parseEmoji(t.emoji) }) }))))
  return publishAt(ctx, guild, 'tickets', channelId, { embeds: [{ title: s.panelTitle, description: s.panelText, color: 0x5b8def }], components: [row] })
}

// ---------- opening ----------
function check(ctx: Ctx, m: GuildMember, id: string): { s: S; c: Category } {
  const g = m.guild, s = ctx.settings.get(g.id, 'tickets'), c = s.categories.find(x => x.id === id)
  if (!s.enabled || !c) throw new UserError('Tickets are not available right now.')
  if (quarantined(ctx, m.guild.id, m.id)) throw new UserError('You are in quarantine.')
  if (s.blockedUsers.includes(m.id) || m.roles.cache.some(r => s.blockedRoles.includes(r.id))) throw new UserError('You cannot open tickets.')
  if (!c.requiredRoles.every(r => m.roles.cache.has(r))) throw new UserError(`For this you need: ${c.requiredRoles.map(r => `<@&${r}>`).join(' ')}`)
  const open = ctx.db.list<Ticket>('ticket', g.id).filter(t => t.category === c.id), mine = open.filter(t => t.user === m.id)
  if (mine.length >= c.memberLimit) throw new UserError(`You already have an open ticket: <#${mine[0]!.id}>`)
  if (open.length >= c.totalLimit) throw new UserError('Too many tickets are open right now. Please try again later.')
  const last = ctx.db.doc<{ at: number }>('ticket_last', `${g.id}:${c.id}:${m.id}`)?.at ?? 0, wait = last + c.cooldownMinutes * 6e4 - Date.now()
  if (wait > 0) throw new UserError(`You can open another ticket <t:${Math.ceil((Date.now() + wait) / 1000)}:R>.`)
  return { s, c }
}
export const modalFor = (c: Category) => ({ custom_id: `tk:form:${c.id}`, title: clip(c.name, 45), components: c.questions.map((q, n) => ({ type: 18, label: q.label, component: q.options.length ? { type: 3, custom_id: `q${n}`, required: q.required, placeholder: q.placeholder || undefined, options: q.options.map(o => ({ label: o, value: o })) } : { type: 4, custom_id: `q${n}`, style: q.paragraph ? 2 : 1, required: q.required, placeholder: q.placeholder || undefined, max_length: q.paragraph ? 1000 : 200 } })) })
/** Discord allows 6000 characters per message; the first one also carries the welcome text. */
export function packFields(list: { name: string; value: string }[]) {
  const out: { name: string; value: string }[][] = [[]]
  let size = 0
  for (const f of list) { const n = f.name.length + f.value.length; if (size + n > 3000) { out.push([]); size = 0 } out.at(-1)!.push(f); size += n }
  return out
}
const ticketButtons = (s: S) => [...(s.claiming ? [new ButtonBuilder().setCustomId('tk:claim').setLabel('Claim').setEmoji('🙋').setStyle(ButtonStyle.Secondary)] : []), new ButtonBuilder().setCustomId('tk:close').setLabel('Close').setEmoji('🔒').setStyle(ButtonStyle.Danger)]
/** Open tickets of another bot account get buttons that work. The old message stays, because it holds the answers. */
export async function renewTickets(ctx: Ctx, g: Guild, step: Step) {
  for (const t of ctx.db.list<Ticket>('ticket', g.id)) {
    const ch = g.channels.cache.get(t.id)
    if (t.by === ctx.client.user.id || !ch?.isTextBased()) continue
    await step(`ticket ${t.number}`, async () => {
      // Tickets of early versions do not say who made them, but their first message does.
      const first = t.by ? null : (await ch.messages.fetch({ after: '0', limit: 1 })).first()
      if (first?.author.id !== ctx.client.user.id) await ch.send({ ...card('The bot has a new account. Please use these buttons from now on.'), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(ticketButtons(ctx.settings.get(g.id, 'tickets'))).toJSON()] })
      ctx.db.patch('ticket', t.id, { by: ctx.client.user.id })
    })
  }
}
const opening = new Set<string>()
export async function openTicket(ctx: Ctx, m: GuildMember, categoryId: string, answers: Ticket['answers'] = [], topic = '', quote?: { author: string; content: string; url: string }) {
  const g = m.guild, key = `${g.id}:${m.id}`
  if (opening.has(key)) throw new UserError('Your ticket is already being created.')
  opening.add(key)
  try {
    const { s, c } = check(ctx, m, categoryId)
    const number = (ctx.db.doc<{ n: number }>('ticket_seq', g.id)?.n ?? 0) + 1
    ctx.db.put('ticket_seq', g.id, g.id, { n: number })
    const base = clip(fill(c.channelName.replaceAll('{number}', String(number).padStart(4, '0')), baseVars(g, m)), 90)
    const ch = await g.channels.create({ name: base, type: ChannelType.GuildText, parent: c.parent && g.channels.cache.has(c.parent) ? c.parent : undefined, topic: clip(`${c.name} · ${m.user.username}${topic ? ` · ${topic}` : ''}`, 1024), reason: `Ticket #${number}`,
      permissionOverwrites: [{ id: g.id, deny: P.ViewChannel }, { id: m.id, allow: ALLOW }, { id: ctx.client.user.id, allow: ALLOW | P.ManageChannels | P.ManageMessages }, ...staffOf(s, c).filter(r => g.roles.cache.has(r)).map(id => ({ id, allow: ALLOW }))] })
    const now = Date.now()
    ctx.db.put('ticket', ch.id, g.id, { number, user: m.id, category: c.id, topic: topic || c.name, created: now, claimed: null, lastAt: now, warned: null, priority: null, firstReply: null, answers, base, by: ctx.client.user.id } satisfies Ticket)
    ctx.db.put('ticket_last', `${g.id}:${c.id}:${m.id}`, g.id, { at: now })
    const buttons = ticketButtons(s)
    const ping = c.pingRoles.filter(r => g.roles.cache.has(r))
    const [first = [], ...more] = packFields([...answers.filter(a => a.a).map(a => ({ name: clip(a.q, 256), value: clip(a.a, 1024) })), ...(quote ? [{ name: `Message from ${quote.author}`, value: clip(`${quote.content || '(no text)'}\n${quote.url}`, 1024) }] : [])])
    const msg = await ch.send({ content: [`<@${m.id}>`, ...ping.map(r => `<@&${r}>`)].join(' '), allowedMentions: { users: [m.id], roles: ping }, embeds: [{ title: `${c.name} #${number}`, description: clip(fill(c.welcome, baseVars(g, m)), 2500), color: 0x5b8def, fields: first }], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons).toJSON()] }).catch(async e => {
      // Without this message there is no close button, so do not leave the channel behind.
      expected.add(ch.id); ctx.db.del('ticket', ch.id); ctx.db.del('ticket_last', `${g.id}:${c.id}:${m.id}`); await ch.delete('The ticket could not be created').catch(() => {}); throw e
    })
    for (const fields of more) await ch.send({ embeds: [{ color: 0x5b8def, fields }] })
    await msg.pin().catch(() => {})
    if (!isOpen(s.hours)) await ch.send(card(`🕐 ${s.hours.text}`, 'warn'))
    ctx.bus.emit('live', { type: 'tickets', guild: g.id })
    return ch
  } finally { opening.delete(key) }
}

// ---------- closing ----------
const FILE_MAX = 25 << 20, TICKET_MAX = 100 << 20
/** Discord's file addresses expire within a day and die with the channel, so the files themselves are kept. */
async function keepFiles(ctx: Ctx, ch: TextChannel, list: { name: string; url: string; size: number; type: string }[]) {
  const ids = new Map<string, string>()
  let total = 0
  for (const f of list) {
    if (f.size > FILE_MAX || total + f.size > TICKET_MAX) continue
    try {
      const r = await fetch(f.url, { signal: AbortSignal.timeout(30_000) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const data = new Uint8Array(await r.arrayBuffer()), id = newId()
      ctx.db.run('INSERT INTO files VALUES(?,?,?,?,?,?)', id, ch.guildId, ch.id, f.name, f.type, data)
      ids.set(f.url, id); total += f.size
    } catch (e) { console.error('[ticket file]', f.name, (e as Error).message) }
  }
  return ids
}
async function read(ctx: Ctx, ch: TextChannel, keep: boolean) {
  const found: Parameters<typeof keepFiles>[2] = []
  const out: Closed['messages'] = []
  let before: string | undefined, truncated = true
  for (let n = 0; n < 50; n++) {
    const page = await ch.messages.fetch({ limit: 100, before })
    for (const m of page.values()) out.push({ at: m.createdTimestamp, author: m.author.id, name: m.author.displayName, text: [m.content, ...m.embeds.map(e => [e.title, e.description, ...e.fields.map(f => `${f.name}: ${f.value}`)].filter(Boolean).join('\n'))].filter(Boolean).join('\n'), files: m.attachments.map(a => { found.push({ name: a.name, url: a.url, size: a.size, type: a.contentType?.split(';')[0] ?? '' }); return { name: a.name, id: a.url as string | null } }) })
    if (page.size < 100) { truncated = false; break }
    before = page.last()!.id
  }
  const ids = await keepFiles(ctx, ch, keep ? found : [])
  for (const m of out) for (const f of m.files) f.id = ids.get(f.id!) ?? null
  return { messages: out.reverse(), truncated }
}
export const asText = (t: Pick<Closed, 'number' | 'topic' | 'messages' | 'truncated'>) => `Ticket #${t.number}: ${t.topic}\n${t.truncated ? '(only the last 5000 messages)\n' : ''}\n${t.messages.map(m => `[${new Date(m.at).toLocaleString('en-GB', { timeZone: time.zone })}] ${m.name}: ${m.text}${m.files.map(f => ` [File: ${f.name}]`).join('')}`).join('\n')}`
/** The direct message after closing. Without a rating it asks for one, with a rating it shows it and has no buttons left. */
const closedDm = (id: string, t: Pick<Closed, 'number' | 'reason' | 'rating'>, server: string, ask: boolean) => ({
  ...card(`Your ticket on **${server}** was closed.${t.reason ? `\n**Reason:** ${t.reason}` : ''}${t.rating ? `\n\nYour rating: ${'⭐'.repeat(t.rating)}\nThank you! 💚` : ask ? '\n\nHow would you rate our support?' : ''}`, 'info', {}, { title: `Ticket #${t.number}` }),
  components: ask && !t.rating ? [new ActionRowBuilder<ButtonBuilder>().addComponents([1, 2, 3, 4, 5].map(n => new ButtonBuilder().setCustomId(`tkr:${id}:${n}`).setLabel(`${n} ⭐`).setStyle(ButtonStyle.Secondary))).toJSON()] : [],
})
const closing = new Set<string>()
export async function closeTicket(ctx: Ctx, g: Guild, channelId: string, by: string, reason = '') {
  const t = ctx.db.doc<Ticket>('ticket', channelId), ch = g.channels.cache.get(channelId)
  if (!t || ch?.type !== ChannelType.GuildText) throw new UserError('Ticket not found.')
  if (closing.has(channelId)) return
  closing.add(channelId)
  const undo = () => { ctx.db.del('ticket_closed', channelId); ctx.db.run('DELETE FROM files WHERE owner=?', channelId) }
  try {
    undo()
    const s = ctx.settings.get(g.id, 'tickets'), { warned: _w, base: _b, ...rest } = t, id = channelId
    const user = await ctx.client.users.fetch(t.user).catch(() => null)
    const kept = s.transcripts ? await read(ctx, ch, true) : { messages: [], truncated: false, answers: [], noTranscript: true as const }
    const done: Closed = { ...rest, ...kept, userName: user?.username ?? t.user, closed: Date.now(), closedBy: by, reason, rating: null, comment: '' }
    // Archived before the channel is gone. If this fails the ticket simply stays open.
    ctx.db.put('ticket_closed', id, g.id, done)
    const files = () => (s.transcripts ? [new AttachmentBuilder(Buffer.from(asText(done), 'utf8'), { name: `ticket-${t.number}.txt` })] : [])
    expected.add(ch.id)
    await ch.delete(`Ticket #${t.number} closed`).catch(e => { if (e.code !== 10003) { expected.delete(ch.id); undo(); throw e } })
    ctx.db.del('ticket', channelId)
    const target = s.transcripts && s.transcriptChannel && g.channels.cache.get(s.transcriptChannel)
    if (target && target.isTextBased()) await target.send({ ...card(`${t.topic} by <@${t.user}>, closed by <@${by}>${reason ? `\n**Reason:** ${reason}` : ''}`, 'info', {}, { title: `Ticket #${t.number}` }), files: files() }).catch(e => console.error('[ticket transcript]', e.message))
    await user?.send({ ...closedDm(id, done, g.name, s.feedback), files: files() }).catch(() => {})
    await log(ctx, g, 'moderation', `Ticket #${t.number} closed`, `${t.topic} by <@${t.user}>, closed by <@${by}>`, [], { type: 'ticket', user: t.user })
  } finally { closing.delete(channelId) }
}

// ---------- commands ----------
function here(ctx: Ctx, i: GuildCommand | ComponentI, staffOnly = true) {
  const id = i.channelId!, t = ctx.db.doc<Ticket>('ticket', id), s = ctx.settings.get(i.guildId, 'tickets')
  if (!t || i.channel?.type !== ChannelType.GuildText) throw new UserError('This only works in an open ticket.')
  const staff = isStaff(s, s.categories.find(c => c.id === t.category), i.member)
  if (staffOnly && !staff) throw new UserError('Only the team may do that.')
  return { id, t, s, staff, ch: i.channel, save: (p: Partial<Ticket>) => { ctx.db.put('ticket', id, i.guildId, { ...ctx.db.doc<Ticket>('ticket', id)!, ...p }); ctx.bus.emit('live', { type: 'tickets', guild: i.guildId }) } }
}
const sub = (name: string, description: string, options: any[] = []) => ({ type: O.Subcommand as const, name, description, options })
const who = [{ type: O.User, name: 'user', description: 'Who?', required: true }]
const named = (name: string, description: string, max = 100) => [{ type: O.String, name, description, required: true, max_length: max }]
async function command(i: GuildCommand, ctx: Ctx) {
  const name = i.options.getSubcommand()
  if (name === 'new') {
    const s = ctx.settings.get(i.guildId, 'tickets'), q = (i.options.getString('category') ?? '').toLowerCase()
    const c = q ? s.categories.find(x => x.id === q || x.name.toLowerCase() === q) : s.categories[0]
    if (!c) throw new UserError(`Categories: ${s.categories.map(x => x.name).join(', ')}`)
    return begin(ctx, i, c.id)
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral })
  const { id, t, s, ch, staff, save } = here(ctx, i, name !== 'close')
  switch (name) {
    case 'close': if (!staff && t.user !== i.user.id) throw new UserError('You are not allowed to do that.'); await i.editReply({ ...card('The ticket is being closed …', 'warn'), components: [] }); return closeTicket(ctx, i.guild, id, i.user.id, i.options.getString('reason') ?? '')
    case 'claim': if (t.claimed) throw new UserError(`Already claimed by <@${t.claimed}>.`); save({ claimed: i.user.id }); return i.editReply(card('Claimed.', 'good'))
    case 'release': save({ claimed: null }); return i.editReply(card('Released again.', 'good'))
    case 'add': { const u = i.options.getUser('user', true); if (quarantined(ctx, i.guildId, u.id)) throw new UserError('This person is in quarantine.'); await ch.permissionOverwrites.edit(u, ACCESS); await ch.send(card(`➕ <@${u.id}> was added.`, 'good', { users: [u.id] })); return i.editReply(card('Done.', 'good')) }
    case 'remove': { const u = i.options.getUser('user', true); if (u.id === t.user || u.id === ctx.client.user.id) throw new UserError('This person cannot be removed.'); forgetParked(ctx, i.guildId, u.id, ch.id); await ch.permissionOverwrites.delete(u).catch(e => { if (e.code !== 10009) throw e }); return i.editReply(card('Removed.', 'good')) }
    case 'transfer': { const m = i.options.getMember('user'); if (!m || m.user.bot) throw new UserError('This person is not on the server.'); if (quarantined(ctx, i.guildId, m.id)) throw new UserError('This person is in quarantine.'); await ch.permissionOverwrites.edit(m, ACCESS); save({ user: m.id }); return i.editReply(card(`The ticket now belongs to <@${m.id}>.`, 'good')) }
    case 'rename': { const base = i.options.getString('name', true); save({ base }); await ch.setName(`${t.priority ? PRIO[t.priority] : ''}${base}`); return i.editReply(card('Renamed.', 'good')) }
    case 'topic': { const topic = i.options.getString('topic', true); save({ topic }); await ch.setTopic(topic); return i.editReply(card('Topic changed.', 'good')) }
    case 'priority': { const p = i.options.getString('level', true) as Priority | 'none', priority = p === 'none' ? null : p; save({ priority }); void ch.setName(`${priority ? PRIO[priority] : ''}${t.base}`).catch(() => {}); return i.editReply(card('Priority set.', 'good')) }
    case 'move': {
      const q = i.options.getString('category', true).toLowerCase(), c = s.categories.find(x => x.id === q || x.name.toLowerCase() === q), old = s.categories.find(x => x.id === t.category)
      if (!c) throw new UserError(`Categories: ${s.categories.map(x => x.name).join(', ')}`)
      if (c.parent) await ch.setParent(c.parent, { lockPermissions: false })
      for (const r of staffOf(s, c)) if (i.guild.roles.cache.has(r)) await ch.permissionOverwrites.edit(r, ACCESS)
      for (const r of staffOf(s, old)) if (!staffOf(s, c).includes(r)) await ch.permissionOverwrites.delete(r).catch(() => {})
      save({ category: c.id }); return i.editReply(card(`Moved to “${c.name}”.`, 'good'))
    }
    case 'tag': { const q = i.options.getString('name', true).toLowerCase(), tag = s.tags.find(x => x.name.toLowerCase() === q); if (!tag) throw new UserError(`Text snippets: ${s.tags.map(x => x.name).join(', ') || 'none'}`); const text = fill(tag.content, baseVars(i.guild, i.guild.members.cache.get(t.user))); await ch.send(card(text, 'info', about(text, t.user))); return i.editReply(card('Sent.', 'good')) }
    case 'transcript': if (!s.transcripts) throw new UserError('Transcripts are switched off. Turn them on in the panel under Tickets, Settings.'); return i.editReply({ ...card(`The transcript of ticket #${t.number}.`), files: [new AttachmentBuilder(Buffer.from(asText({ ...t, ...(await read(ctx, ch, false)) }), 'utf8'), { name: `ticket-${t.number}.txt` })] })
  }
}
/** Shows the questions of a category, or opens the ticket right away when it has none. */
async function begin(ctx: Ctx, i: GuildCommand | ComponentI, categoryId: string) {
  const { c } = check(ctx, i.member, categoryId)
  if (c.questions.length && !i.isModalSubmit()) return i.showModal(modalFor(c) as any)
  if (!i.deferred) await i.deferReply({ flags: MessageFlags.Ephemeral })
  const answers = i.isModalSubmit() ? c.questions.map((q, n) => ({ q: q.label, a: q.options.length ? i.fields.getStringSelectValues(`q${n}`).join(', ') : i.fields.getTextInputValue(`q${n}`) })) : []
  return i.editReply(card(`Your ticket: <#${(await openTicket(ctx, i.member, c.id, answers)).id}>`, 'good'))
}

export const tickets: Module = {
  commands: [{ data: { name: 'ticket', description: 'Tickets', contexts: [0], options: [
    sub('new', 'Open a ticket', [{ type: O.String, name: 'category', description: 'Name of the category' }]), sub('close', 'Close the ticket', [{ type: O.String, name: 'reason', description: 'Reason', max_length: 300 }]), sub('claim', 'Claim the ticket'), sub('release', 'Release the ticket'), sub('add', 'Add a person', who), sub('remove', 'Remove a person', who), sub('transfer', 'Transfer the ticket to a person', who),
    sub('rename', 'Rename the ticket', named('name', 'New name', 90)), sub('topic', 'Change the topic', named('topic', 'New topic', 200)), sub('move', 'Move to another category', named('category', 'Name of the category')), sub('tag', 'Send a text snippet', named('name', 'Name of the text snippet')), sub('transcript', 'Download the transcript'),
    sub('priority', 'Set the priority', [{ type: O.String, name: 'level', description: 'Level', required: true, choices: [{ name: '🔴 High', value: 'high' }, { name: '🟠 Medium', value: 'medium' }, { name: '🟢 Low', value: 'low' }, { name: 'None', value: 'none' }] }]),
  ] }, run: command }],
  menus: [{ data: { type: 3, name: 'Ticket from message', contexts: [0] }, async run(i, ctx) {
    await i.deferReply({ flags: MessageFlags.Ephemeral })
    const m = i.targetMessage, c = ctx.settings.get(i.guildId, 'tickets').categories[0]
    if (!c) throw new UserError('There is no ticket category.')
    await i.editReply(card(`Your ticket: <#${(await openTicket(ctx, i.member, c.id, [], '', { author: m.author.username, content: m.content, url: m.url })).id}>`, 'good'))
  } }],
  components: {
    async tk(i, [action, arg], ctx) {
      if (action === 'open' || action === 'form') return begin(ctx, i, arg ?? (i.isStringSelectMenu() ? i.values[0]! : ''))
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const { id, t, s, staff, ch, save } = here(ctx, i, false)
      if (action === 'claim') {
        if (!staff) throw new UserError('Only the team can claim tickets.')
        if (t.claimed) throw new UserError(`Already claimed by <@${t.claimed}>.`)
        save({ claimed: i.user.id })
        await ch.send(card(`🙋 <@${i.user.id}> is taking care of this ticket.`))
        return i.editReply(card('Claimed.', 'good'))
      }
      if (!staff && t.user !== i.user.id) throw new UserError('You are not allowed to do that.')
      if (action === 'close') return i.editReply({ ...card(`Really close the ticket? The channel will be deleted, ${s.transcripts ? 'the transcript stays saved' : 'and no transcript is saved'}.`, 'warn'), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('tk:yes').setLabel('Yes, close it').setStyle(ButtonStyle.Danger))] })
      if (action === 'yes') { await i.editReply({ ...card('The ticket is being closed …', 'warn'), components: [] }); await closeTicket(ctx, i.guild, id, i.user.id) }
    },
  },
  dm: {
    async tkr(i: ButtonInteraction | ModalSubmitInteraction, [id, n], ctx) {
      const t = ctx.db.doc<Closed>('ticket_closed', id!), guild = ctx.db.get<{ guild: string }>("SELECT guild FROM docs WHERE kind='ticket_closed' AND id=?", id!)?.guild
      if (!t || !guild || t.user !== i.user.id) throw new UserError('This ticket no longer exists.')
      const server = ctx.client.guilds.cache.get(guild)?.name ?? 'the server', live = () => ctx.bus.emit('live', { type: 'tickets', guild })
      // The first rating counts, also when someone presses twice before the buttons are gone.
      const rating = t.rating ?? Math.min(5, Math.max(1, Number(n) || 1)), message = closedDm(id!, { ...t, rating }, server, false)
      if (i.isButton()) {
        if (t.rating) return i.update(message)
        // Saved before the comment window opens: closing that window must not lose the rating.
        ctx.db.patch('ticket_closed', id!, { rating }); live()
        await i.showModal({ custom_id: `tkr:${id}:${n}`, title: 'Thanks for your rating', components: [{ type: 18, label: 'Would you like to add anything?', component: { type: 4, custom_id: 'c', style: 2, required: false, max_length: 1000 } }] } as any).catch(e => console.error('[ticket rating]', e.message))
        // The window already used up the answer to this press, so the message is edited directly.
        return i.message.edit(message)
      }
      ctx.db.patch('ticket_closed', id!, { rating, comment: i.fields.getTextInputValue('c') }); live()
      if (i.isFromMessage()) await i.update(message)
      else await i.reply({ ...card('Thank you! 💚', 'good'), flags: MessageFlags.Ephemeral })
    },
  },
  init(ctx) {
    on(ctx, 'channelDelete', ch => { if (ctx.db.del('ticket', ch.id) && 'guildId' in ch) ctx.bus.emit('live', { type: 'tickets', guild: ch.guildId }) })
    on(ctx, 'messageCreate', async m => {
      if (!m.inGuild() || m.author.bot || !m.member) return
      const t = ctx.db.doc<Ticket>('ticket', m.channelId)
      if (!t) return
      const s = ctx.settings.get(m.guildId, 'tickets')
      ctx.db.put('ticket', m.channelId, m.guildId, { ...t, lastAt: Date.now(), warned: null, firstReply: t.firstReply ?? (m.author.id !== t.user ? Date.now() : null) })
      if (m.author.id !== t.user) return
      // Plain comma separated keywords, not regular expressions: a bad pattern could freeze the whole bot.
      const low = m.content.toLowerCase(), tag = s.tags.find(x => x.match.split(',').some(k => k.trim() && low.includes(k.trim().toLowerCase())))
      if (tag) await m.reply(card(fill(tag.content, baseVars(m.guild, m.member))))
    })
    // Catch up on what happened while the bot was away: deleted channels, and messages that keep a ticket alive. The listeners above already run.
    const caught = (async () => {
      // The channels of a server that Discord reports as unavailable are unknown, not deleted.
      for (const g of ctx.client.guilds.cache.values()) if (g.available) for (const t of ctx.db.list<Ticket>('ticket', g.id)) {
        const ch = g.channels.cache.get(t.id)
        if (!ch) { ctx.db.del('ticket', t.id); continue }
        const last = ch.isTextBased() && ch.lastMessageId ? await ch.messages.fetch(ch.lastMessageId).catch(() => null) : null
        if (last && !last.author.bot && last.createdTimestamp > (ctx.db.doc<Ticket>('ticket', t.id)?.lastAt ?? Infinity)) ctx.db.patch('ticket', t.id, { lastAt: last.createdTimestamp, warned: null })
      }
    })().catch(e => console.error('[ticket]', trouble(e)))
    every(300_000, async () => {
      await caught
      for (const g of ctx.client.guilds.cache.values()) {
        const s = ctx.settings.get(g.id, 'tickets')
        if (!s.enabled || !s.staleHours) continue
        for (const { id, ...t } of ctx.db.list<Ticket>('ticket', g.id)) {
          const ch = g.channels.cache.get(id), now = Date.now()
          if (ch?.type !== ChannelType.GuildText) continue
          if (t.warned && now - t.warned > s.closeHours * 36e5) await closeTicket(ctx, g, id, ctx.client.user.id, 'Automatic, no activity').catch(e => console.error('[ticket]', e.message))
          else if (!t.warned && now - t.lastAt > s.staleHours * 36e5) { await ch.send(card(`⏳ Nothing has happened here for a while. Without a new message this ticket closes <t:${Math.floor((now + s.closeHours * 36e5) / 1000)}:R>.`, 'warn', { users: [t.user] })); ctx.db.patch('ticket', id, { warned: now }) }
        }
      }
    })
  },
}
