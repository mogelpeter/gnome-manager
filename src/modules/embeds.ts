import { type GuildMember, type GuildTextBasedChannel, type Guild, type MessageComponentInteraction, MessageFlags, PermissionsBitField, Routes } from 'discord.js'
import { Cron } from 'croner'
import { type ComponentI, type Ctx, every, type Module, on, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { assertRole, baseVars, outranks, quiet } from '../lib/guild.ts'
import { clip, fill, type Vars } from '../lib/text.ts'
import { card, mentioned } from '../lib/reply.ts'
import { trouble } from '../lib/trouble.ts'

// Messages designed in the panel. They are stored like Discord describes them, with `action_set_id` in place of `custom_id` and the action sets beside it.
export type Json = Record<string, any>
export interface Saved { name: string; description: string | null; data: Json; updated_at: string; versions: { id: string; created_at: string; name: string; data: Json }[] }
export interface Attachment { name: string; description: string | null; data_url: string; size: number }
const V2 = 1 << 15

const deepFill = (v: unknown, vars: Vars): any => typeof v === 'string' ? fill(v, vars) : Array.isArray(v) ? v.map(x => deepFill(x, vars)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepFill(x, vars)])) : v
const drop = (o: Json) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''))

/** Editor components to Discord components: action sets become custom ids the bot can route. */
export function toDiscord(c: Json, interactive: boolean): Json {
  const kids = (l: Json[] = []) => l.map(x => toDiscord(x, interactive))
  const need = () => { if (!interactive) throw new UserError('Buttons with actions and select menus only work when the bot sends the message.') }
  switch (c.type) {
    case 1: return { type: 1, components: kids(c.components) }
    case 2: case 26: {
      const link = c.type === 2 ? c.style === 5 : !!c.url
      if (!link) need()
      return drop({ type: c.type, style: c.style || 1, label: c.label, emoji: c.emoji, disabled: c.disabled || undefined, description: c.type === 26 ? c.description : undefined, ...(link ? { url: c.url } : { custom_id: `action:${c.action_set_id}` }) })
    }
    case 3: need(); return drop({ type: 3, custom_id: `actsel:${c.reset_selection ? 'r' : 'k'}:${newId()}`, placeholder: c.placeholder, min_values: c.min_values, max_values: c.max_values || 1, disabled: c.disabled || undefined, options: (c.options ?? []).map((o: Json) => drop({ label: o.label, value: String(o.action_set_id), description: o.description, emoji: o.emoji, default: o.default || undefined })) })
    case 5: case 6: case 7: case 8: need(); return drop({ type: c.type, custom_id: `actent:${c.reset_selection ? 'r:' : ''}${c.action_set_id}`, placeholder: c.placeholder, min_values: c.min_values, max_values: c.max_values || 1, disabled: c.disabled || undefined })
    case 9: return { type: 9, components: kids(c.components), accessory: c.accessory ? toDiscord(c.accessory, interactive) : undefined }
    case 17: return drop({ type: 17, components: kids(c.components), accent_color: c.accent_color || undefined, spoiler: c.spoiler || undefined })
    case 24: return { ...c, items: (c.items ?? []).map((x: Json) => ({ ...x, components: kids(x.components) })) }
    case 25: return drop({ type: 25, groups: (c.groups ?? []).map((g: Json) => drop({ label: g.label, components: kids(g.components) })) })
    case 10: return { type: 10, content: c.content }
    default: { const { id: _id, ...rest } = c; return drop(rest) }
  }
}
export function toBody(data: Json, interactive: boolean, vars: Vars, sentAt = new Date()): Json {
  const d = deepFill({ content: data.content, embeds: data.embeds, username: data.username, avatar_url: data.avatar_url }, vars) as Json
  const v2 = !!((data.flags ?? 0) & V2)
  const comps = (deepFill(data.components ?? [], vars) as Json[]).map(c => toDiscord(c, interactive))
  return {
    ...(v2 ? {} : { content: d.content ?? '', tts: !!data.tts, embeds: (d.embeds ?? []).map(({ id: _i, timestamp_now, timestamp, components: _c, ...e }: Json) => ({ ...e, ...(timestamp_now ? { timestamp: sentAt.toISOString() } : timestamp ? { timestamp } : {}) })) }),
    components: comps, flags: data.embeds?.length ? (data.flags ?? 0) & ~4 : (data.flags ?? 0),
    allowed_mentions: data.allowed_mentions ?? { parse: ['users', 'roles', 'everyone'] }, username: d.username || undefined, avatar_url: d.avatar_url || undefined, poll: data.poll || undefined,
  }
}
/** The same body for discord.js, which ignores the raw `allowed_mentions` key. Members trigger these, so only people are pinged by default. */
export function forMember(data: Json, vars: Vars, interactive = false): Json {
  const { username: _u, avatar_url: _a, poll: _p, allowed_mentions: _m, ...b } = toBody(data, interactive, vars), allow = data.allowed_mentions
  return { ...b, allowedMentions: { parse: allow?.parse ?? ['users'], ...(allow?.roles?.length && { roles: allow.roles }) } }
}
/** Remembers what the buttons of a message do. Discord never says when one that only one person sees is gone, so those are forgotten after a week. */
export function keepSets(ctx: Ctx, guild: string, message: string | undefined, data: Json, brief: boolean, channel?: string) {
  if (!message) return
  if (Object.keys(data.actions ?? {}).length) ctx.db.put('actions', message, guild, { sets: data.actions, ...(channel && { channel }), ...(brief && { until: Date.now() + 7 * 864e5 }) }); else ctx.db.del('actions', message)
}
/** How a file is announced to Discord. */
export const listed = (list: Attachment[] = []) => list.map((x, id) => ({ id, filename: x.name, ...(x.description && { description: x.description }) }))
export function files(list: (Attachment | undefined)[] = []) {
  return list.filter(x => !!x).map(a => { const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(a.data_url); if (!m) throw new UserError(`Attachment “${a.name}” is invalid.`); return { name: a.name, data: m[2] ? Buffer.from(m[3]!, 'base64') : Buffer.from(decodeURIComponent(m[3]!)), contentType: m[1] || undefined } })
}
/** The bot's avatar for its webhooks. discord.js labels every upload as JPEG and Discord then drops the transparency, so the type is set here. */
async function face(ctx: Ctx) {
  const r = await fetch(ctx.client.user.displayAvatarURL({ extension: 'png', forceStatic: true, size: 1024 }), { signal: AbortSignal.timeout(8000) })
  if (!r.ok) throw new Error(`Avatar: ${r.status}`)
  return `data:image/png;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`
}
async function hook(ctx: Ctx, ch: GuildTextBasedChannel) {
  const base = ch.isThread() ? ch.parent! : ch
  if (!('fetchWebhooks' in base)) throw new UserError('Webhooks do not work in this channel.')
  const mine = (await base.fetchWebhooks()).find(w => w.applicationId === ctx.client.application.id && w.token)
  const w = mine ?? (await base.createWebhook({ name: ctx.client.user.username, reason: 'Messages from the panel' }))
  // Follows the bot's avatar. A picture that cannot be loaded must not keep the message from being sent.
  const now = ctx.client.user.avatar
  if (now && ctx.db.doc<{ avatar: string }>('hook_face', w.id)?.avatar !== now) try { await w.edit({ avatar: await face(ctx) }); ctx.db.put('hook_face', w.id, base.guildId, { avatar: now }) } catch (e) { console.error('[webhook avatar]', (e as Error).message) }
  return w
}
/** The files a message in Discord carries. */
export const attached = (m: { attachments?: Json[] }) => (m.attachments ?? []).map(x => ({ id: x.id, name: x.filename, size: x.size, url: x.url }))
/** Whether it is sent silently is decided once, a change cannot carry it. */
export const changed = (b: Json): Json => ({ ...b, flags: (b.flags ?? 0) & ~(1 << 12) })
/** Sends or edits an editor message through the bot's own webhook, so name and avatar can be custom. */
export async function sendEditor(ctx: Ctx, g: Guild, channelId: string, data: Json, o: { attachments?: Attachment[]; keep?: string[]; threadName?: string | null; messageId?: string | null; member?: GuildMember | null; vars?: Vars } = {}) {
  const ch = g.channels.cache.get(channelId) ?? (await g.channels.fetch(channelId).catch(() => null))
  if (!ch) throw new UserError('Channel not found.')
  const forum = !ch.isTextBased() && 'threads' in ch
  if (!ch.isTextBased() && !forum) throw new UserError('Nothing can be sent to this channel.')
  const body = toBody(data, true, { ...baseVars(g, o.member), ...o.vars, 'channel.name': ch.name, 'channel.mention': `<#${ch.id}>` })
  if (o.member && !data.allowed_mentions) body.allowed_mentions = { parse: ['users'] }
  const w = await hook(ctx, ch as GuildTextBasedChannel), f = files(o.attachments)
  const query = new URLSearchParams({ wait: 'true', with_components: 'true', ...(ch.isThread() && { thread_id: ch.id }) })
  if (f.length || o.keep) body.attachments = [...(o.keep ?? []).map(id => ({ id })), ...listed(o.attachments)]
  let msg: { id: string; channel_id: string; attachments?: Json[] }
  if (o.messageId) {
    const { username: _u, avatar_url: _a, tts: _t, poll: _p, ...edit } = body
    msg = (await ctx.client.rest.patch(Routes.webhookMessage(w.id, w.token!, o.messageId), { body: changed(edit), files: f, query, auth: false })) as typeof msg
  } else msg = (await ctx.client.rest.post(Routes.webhook(w.id, w.token!), { body: { ...body, ...(o.threadName && { thread_name: o.threadName }) }, files: f, query, auth: false })) as typeof msg
  keepSets(ctx, g.id, msg.id, data, false, msg.channel_id)
  return { message_id: msg.id, channel_id: msg.channel_id, files: attached(msg) }
}

// ---------- action sets ----------
/** `at` says which set this is and where to go on after the window with questions was sent. */
export async function runActions(ctx: Ctx, i: ComponentI, set: { actions: Json[] }, selected: string[] = [], at: { id?: string; from: number } = { from: 0 }) {
  const start = async () => { if (!i.deferred && !i.replied) await i.deferReply({ flags: set.actions.find(a => [1, 5].includes(a.type))?.public ? undefined : MessageFlags.Ephemeral }) }
  const g = i.guild, vars: Vars = { ...baseVars(g, i.member), 'channel.name': i.channel && 'name' in i.channel ? (i.channel.name ?? '') : '', 'channel.mention': `<#${i.channelId}>` }
  let replied = false
  const answers: Vars = {}
  if (i.isModalSubmit?.()) for (const [n] of (set.actions[at.from]?.questions ?? []).entries()) answers[`answer.${LETTERS[n]}`] = quiet(answer(i, n)) || '–'
  Object.assign(vars, answers)
  const say = async (body: Json, open = false): Promise<{ id?: string } | undefined> => { const payload = { ...body, flags: ((body.flags ?? 0) & V2) | (open ? 0 : 64) } as any; if (replied) return i.followUp(payload); delete payload.flags; if ((body.flags ?? 0) & V2) payload.flags = V2; replied = true; return i.editReply(payload) }
  const people = async (ref: Json | undefined) => !ref || ref.source === 'invoker' ? [i.member] : ref.source === 'selected' ? (await Promise.all(selected.slice(0, 10).map(x => g.members.fetch(x).catch(() => null)))).filter(x => !!x) : []
  const saved = (a: Json) => { const d = a.message ?? ctx.db.doc<Saved>('saved', String(a.target_id))?.data; if (!d) throw new UserError('The saved message no longer exists.'); return d }
  // Webhook-only keys are not accepted in interaction replies, DMs or bot messages.
  const plain = (d: Json, interactive = true) => forMember(d, vars, interactive)
  const text = (a: Json) => { const s = fill(String(a.text ?? ''), vars); return card(s, 'info', mentioned(s, a.allow_role_mentions)) }
  const channel = (a: Json) => { const c = g.channels.cache.get(String(a.channel_id || a.target_id)); if (!c?.isTextBased()) throw new UserError('The target channel no longer exists.'); return c }
  /** Why it ends here, or null when it may go on. */
  const refuse = async (a: Json): Promise<string | null> => {
    if (a.type === 10) {
      const okPerm = !a.permissions || a.permissions === '0' || i.member.permissions.has(BigInt(a.permissions)), okRole = (a.role_ids ?? []).every((r: string) => i.member.roles.cache.has(r))
      return okPerm && okRole ? null : a.disable_default_response && a.text ? fill(a.text, vars) : 'You are missing permissions or roles for this.'
    }
    for (const c of a.conditions ?? []) { const who = await people(c.user); if (!who.length || !who.every(m => condition(c, i.member, m, vars))) return a.text ? fill(a.text, vars) : 'The requirements are not met.' }
    return null
  }
  // A window can only be the very first answer, so what comes before it is looked at without answering.
  const ask = set.actions.findIndex(a => a.type === 20)
  if (ask >= 0 && !i.isModalSubmit?.() && !i.deferred && !i.replied && at.id && set.actions.slice(0, ask).every(a => [10, 15].includes(a.type))) {
    for (const a of set.actions.slice(0, ask)) { const no = await refuse(a); if (no) { await start(); await say(card(no, 'bad')); return } }
    const wait = selected.length ? newId() : ''; if (wait) ctx.db.put('formwait', wait, g.id, { selected, until: Date.now() + 864e5 })
    const a = set.actions[ask]!
    await (i as MessageComponentInteraction).showModal({ custom_id: `actform:${at.id}:${ask}:${wait}`, title: fill(String(a.title ?? ''), vars).slice(0, 45) || 'Questions', components: (a.questions ?? []).slice(0, 5).map((q: Json, n: number) => ({ type: 18, label: String(q.label).slice(0, 45), component: drop({ type: 4, custom_id: `q${n}`, style: q.long ? 2 : 1, required: !!q.needed, max_length: 1000, placeholder: String(q.placeholder ?? '').slice(0, 100) }) })) } as any)
    return
  }
  await start()
  // The window may have been open for long, so what stands before it has to be true again.
  for (const a of set.actions.slice(0, at.from)) { const no = await refuse(a); if (no) { await say(card(no, 'bad')); return } }
  for (const a of set.actions.slice(at.from)) switch (a.type) {
    case 1: await say(text(a), a.public); break
    case 2: case 3: case 4: {
      const role = assertRole(g, String(a.target_id)), out: string[] = []
      for (const m of await people(a.user)) {
        if (ctx.db.doc('quarantine', `${g.id}:${m.id}`)) throw new UserError('This person is in quarantine.')
        const add = a.type === 3 || (a.type === 2 && !m.roles.cache.has(role.id))
        await (add ? m.roles.add(role) : m.roles.remove(role)); out.push(`${add ? '➕' : '➖'} <@&${role.id}>${m.id === i.user.id ? '' : ` <@${m.id}>`}`)
      }
      if (!a.disable_default_response && out.length) await say(card(out.join('\n'), 'good'))
      break
    }
    case 5: { const d = saved(a), first = !replied, m = await say(plain(d), a.public); keepSets(ctx, g.id, m?.id, d, !(first ? set.actions.find(x => [1, 5].includes(x.type))?.public : a.public)); break }
    case 20: {
      if (!i.isModalSubmit?.()) throw new UserError('Questions in a window have to come first.')
      const qs: Json[] = a.questions ?? []
      if (a.channel_id) await channel(a).send({ embeds: [{ color: 0x58c08a, title: clip(fill(String(a.title ?? ''), vars), 256), author: { name: clip(i.member.displayName, 256), icon_url: i.member.displayAvatarURL({ size: 128 }) }, description: `<@${i.user.id}>`, fields: qs.map((q, n) => ({ name: clip(String(q.label), 256), value: answer(i, n) || '–' })), timestamp: new Date().toISOString() }], allowedMentions: { parse: [] } } as any)
      await say(card(fill(String(a.text ?? ''), vars) || 'Thank you, that was sent.', 'good')); break
    }
    case 6: await i.user.send(text(a) as any).catch(() => { throw new UserError('I cannot send you a direct message.') }); break
    case 7: await i.user.send(plain(saved(a), false) as any).catch(() => { throw new UserError('I cannot send you a direct message.') }); break
    case 8: case 9: if (i.message) { const d = a.type === 9 ? saved(a) : null; await i.webhook.editMessage(i.message.id, (a.type === 8 ? { content: fill(String(a.text ?? ''), vars).slice(0, 2000) || '\u200b', allowedMentions: { parse: ['users'] } } : plain(d!)) as any).catch(() => { throw new UserError('The message could not be edited.') }); if (d) keepSets(ctx, g.id, i.message.id, d, !!i.message.flags?.has?.(MessageFlags.Ephemeral)) } break
    case 10: case 15: { const no = await refuse(a); if (no) { await say(card(no, 'bad')); return } break }
    case 11: await channel(a).send(text(a) as any); break
    case 12: await sendEditor(ctx, g, channel(a).id, saved(a), { member: i.member, vars: answers }); break
    default: throw new UserError('This action is not supported here.')
  }
  if (!replied) await i.deleteReply().catch(() => {})
}
export function condition(c: Json, me: GuildMember, target: GuildMember, vars: Vars): boolean {
  switch (c.type) {
    case 'has_permissions': return target.permissions.has(new PermissionsBitField(BigInt(c.permissions || 0)))
    case 'has_roles': return (c.role_ids ?? []).every((r: string) => target.roles.cache.has(r))
    case 'lacks_roles': return !(c.role_ids ?? []).some((r: string) => target.roles.cache.has(r))
    case 'not_self': return target.id !== me.id
    case 'outranks': return outranks(me, target)
    case 'compare': { const [x, y] = [c.text, c.value].map(s => fill(String(s ?? ''), vars).trim().toLowerCase()) as [string, string]; return c.operator === 'contains' ? x.includes(y) : (x === y) === (c.operator !== 'not_equals') }
    // An unknown condition must not open what it was meant to guard.
    default: return false
  }
}
const LETTERS = 'abcde'
const answer = (i: ComponentI, n: number) => { try { return (i as unknown as { fields: { getTextInputValue(x: string): string } }).fields.getTextInputValue(`q${n}`).trim() } catch { return '' } }
const setOf = (ctx: Ctx, i: ComponentI, id: string) => { const s = i.message && ctx.db.doc<{ sets: Record<string, { actions: Json[] }> }>('actions', i.message.id)?.sets[id]; if (!s) throw new UserError('No actions are stored for this button any more.'); return s }
/** Shows a menu without the choice again. The message belongs to a webhook, so only the answer to the press may change it. */
async function clear(i: ComponentI, sets: { actions: Json[] }[]) {
  if (!i.message || sets.some(s => s.actions.some(a => a.type === 9))) return // 9 has put another message there
  await i.webhook.editMessage(i.message.id, { components: i.message.components.map(c => c.toJSON()) as any }).catch(e => console.error('[menu]', trouble(e)))
}

// ---------- schedules ----------
export interface Schedule { channel_id: string; message_id: string | null; thread_name: string | null; crosspost: boolean; saved_message_id: string; name: string; description: string | null; cron_expression: string | null; cron_timezone: string | null; cron_interval: number; start_at: string; end_at: string | null; run_times: string[] | null; enabled: boolean; created_at: string; updated_at: string; next_at: string; last_sent_at: string | null; last_error: string | null; last_error_at: string | null; last_crosspost_error: string | null }
type Plan = Pick<Schedule, 'cron_expression' | 'cron_timezone' | 'cron_interval' | 'start_at' | 'end_at' | 'run_times'>
/** The next runs after `after`. `cron_interval` N keeps every Nth hour, day, week or month from the first run. */
export function nextRuns(s: Plan, after: Date, count: number): Date[] {
  const end = s.end_at ? new Date(s.end_at) : null
  if (!s.cron_expression) return (s.run_times ?? [s.start_at]).map(x => new Date(x)).filter(d => d > after).sort((a, b) => +a - +b).slice(0, count)
  const tz = s.cron_timezone || 'UTC', start = new Date(s.start_at), expr = s.cron_expression.trim().replace(/\?/g, '*').replace(/\b[01]\/1\b/g, '*')
  const cron = new Cron(expr, { timezone: tz, paused: true })
  const [, hour = '*', dom = '*', , dow = '*'] = expr.split(/\s+/)
  const unit = hour === '*' ? 'h' : dow !== '*' ? 'w' : dom !== '*' ? 'm' : 'd'
  const period = (d: Date) => {
    if (unit === 'h') return Math.floor(+d / 36e5)
    const [y, m, day] = new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(d).split('-').map(Number) as [number, number, number]
    if (unit === 'm') return y * 12 + m
    const n = Math.floor(Date.UTC(y, m - 1, day) / 864e5)
    return unit === 'd' ? n : Math.floor((n + 3) / 7) // 1970-01-01 was a Thursday, weeks start on Monday
  }
  const first = cron.nextRun(new Date(+start - 1000)), every = Math.max(1, s.cron_interval || 1), out: Date[] = []
  if (!first) return out
  let at: Date | null = new Date(Math.max(+after, +start - 1000))
  for (let n = 0; n < 20_000 && out.length < count; n++) {
    at = cron.nextRun(at)
    if (!at || (end && at > end)) break
    if ((period(at) - period(first)) % every === 0) out.push(at)
  }
  return out
}
export async function fire(ctx: Ctx, g: Guild, s: Pick<Schedule, 'channel_id' | 'message_id' | 'thread_name' | 'saved_message_id' | 'crosspost'>) {
  const m = ctx.db.doc<Saved>('saved', s.saved_message_id)
  if (!m) throw new UserError('The saved message no longer exists.')
  const r = await sendEditor(ctx, g, s.channel_id, m.data, { messageId: s.message_id, threadName: s.thread_name })
  if (s.crosspost) await ctx.client.rest.post(Routes.channelMessageCrosspost(r.channel_id, r.message_id)).catch(e => console.error('[crosspost]', e.message))
}
export interface Sticky { channel_id: string; saved_message_id: string; name: string; cooldown_seconds: number; enabled: boolean; created_at: string; updated_at: string; last_posted_at: string | null; last_error: string | null; last_error_at: string | null; message?: string | null }
const stickyTimers = new Map<string, NodeJS.Timeout>()
export function pokeSticky(ctx: Ctx, g: Guild, id: string, force = false) {
  const s = ctx.db.doc<Sticky>('sticky', id)
  if (!s?.enabled || stickyTimers.has(id)) return
  const wait = force ? 0 : Math.max(1500, s.cooldown_seconds * 1000 - (Date.now() - Date.parse(s.last_posted_at ?? '1970-01-01')))
  stickyTimers.set(id, setTimeout(async () => {
    const cur = ctx.db.doc<Sticky>('sticky', id), now = new Date().toISOString()
    try {
      if (!cur?.enabled) return
      const m = ctx.db.doc<Saved>('saved', cur.saved_message_id)
      if (!m) throw new UserError('The saved message no longer exists.')
      const old = cur.message, r = await sendEditor(ctx, g, cur.channel_id, m.data)
      const after = ctx.db.doc<Sticky>('sticky', id)
      // Deleted, switched off or moved while sending: the message just sent must not stay behind.
      if (!after?.enabled || after.channel_id !== cur.channel_id) { await ctx.client.rest.delete(Routes.channelMessage(cur.channel_id, r.message_id)).catch(() => {}); return }
      ctx.db.patch('sticky', id, { message: r.message_id, last_posted_at: now, last_error: null, last_error_at: null })
      if (old) { await ctx.client.rest.delete(Routes.channelMessage(cur.channel_id, old)).catch(() => {}); ctx.db.del('actions', old) }
    } catch (e) { ctx.db.patch('sticky', id, { enabled: false, last_error: (e as Error).message, last_error_at: now }) } finally { stickyTimers.delete(id) }
  }, wait))
}

export const embeds: Module = {
  components: {
    action: async (i, [id], ctx) => runActions(ctx, i, setOf(ctx, i, id!), [], { id: id!, from: 0 }),
    /** The window with questions was sent: go on where it was opened. */
    async actform(i, [id, n, wait], ctx) {
      const set = setOf(ctx, i, id!), from = Number(n)
      if (set.actions[from]?.type !== 20) throw new UserError('The questions were changed in the meantime. Please press the button again.')
      const kept = wait ? ctx.db.doc<{ selected: string[] }>('formwait', wait) : null; if (wait) ctx.db.del('formwait', wait)
      await runActions(ctx, i, set, kept?.selected ?? [], { id: id!, from })
    },
    async actsel(i, [reset], ctx) {
      if (!i.isStringSelectMenu()) return
      const sets = i.values.map(v => setOf(ctx, i, v))
      if (sets.length > 1 && sets.some(s => s.actions.some(a => a.type === 20))) throw new UserError('Please choose only one entry. This one asks you questions.')
      await runActions(ctx, i, { actions: sets.flatMap(s => s.actions) }, [], { id: i.values.length === 1 ? i.values[0]! : undefined, from: 0 })
      if (reset === 'r') await clear(i, sets)
    },
    async actent(i, args, ctx) {
      const id = args.at(-1)!, set = setOf(ctx, i, id); await runActions(ctx, i, set, (i as MessageComponentInteraction & { values?: string[] }).values ?? [], { id, from: 0 })
      if (args[0] === 'r' && args.length > 1) await clear(i, [set])
    },
  },
  init(ctx) {
    on(ctx, 'messageDelete', m => { ctx.db.del('actions', m.id) })
    on(ctx, 'messageCreate', m => {
      if (!m.inGuild() || m.applicationId === ctx.client.application.id || m.author.id === ctx.client.user.id) return
      for (const s of ctx.db.list<Sticky>('sticky', m.guildId)) if (s.enabled && s.channel_id === m.channelId && s.message !== m.id) pokeSticky(ctx, m.guild, s.id)
    })
    // People may have written below a sticky message while the bot was away.
    void (async () => {
      for (const g of ctx.client.guilds.cache.values()) for (const s of ctx.db.list<Sticky>('sticky', g.id)) {
        const ch = g.channels.cache.get(s.channel_id)
        if (!s.enabled || !ch?.isTextBased() || !ch.lastMessageId || ch.lastMessageId === s.message) continue
        const last = await ch.messages.fetch(ch.lastMessageId).catch(() => null)
        if (last && last.author.id !== ctx.client.user.id) pokeSticky(ctx, g, s.id)
      }
    })().catch(e => console.error('[sticky]', trouble(e)))
    every(36e5, () => { for (const g of ctx.client.guilds.cache.values()) for (const kind of ['actions', 'formwait', 'shared']) for (const x of ctx.db.list<{ until?: number }>(kind, g.id)) if (x.until && x.until < Date.now()) ctx.db.del(kind, x.id) })
    every(5000, async () => {
      const now = Date.now()
      for (const g of ctx.client.guilds.cache.values()) for (const { id, ...s } of ctx.db.list<Schedule>('schedule', g.id)) {
        if (!s.enabled || Date.parse(s.next_at) > now) continue
        const next = nextRuns(s, new Date(), 1)[0]
        // Advance before sending: a crash must skip a message rather than post it over and over.
        const upd: Schedule = { ...s, enabled: !!next, next_at: next?.toISOString() ?? s.next_at }
        ctx.db.put('schedule', id, g.id, upd)
        // Missed by more than an hour (bot was off): skip instead of posting stale news.
        if (now - Date.parse(s.next_at) > 36e5) { ctx.db.put('schedule', id, g.id, { ...upd, last_error: 'Missed because the bot was offline', last_error_at: new Date().toISOString() }); continue }
        const at = new Date().toISOString()
        try { await fire(ctx, g, s); ctx.db.patch('schedule', id, { last_sent_at: at, last_error: null, last_error_at: null }) } catch (e) { ctx.db.patch('schedule', id, { last_error: (e as Error).message, last_error_at: at }) }
      }
    })
  },
}
