import { ApplicationCommandOptionType as O, MessageFlags } from 'discord.js'
import { type Ctx, every, type Module, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { final } from '../lib/placed.ts'
import { clip, parseDuration } from '../lib/text.ts'
import { card } from '../lib/reply.ts'

interface Reminder { user: string; text: string; at: number; every: number | null; channel: string; made: number }
const mine = (ctx: Ctx, g: string, user: string) => ctx.db.list<Reminder>('reminder', g).filter(r => r.user === user).sort((a, b) => a.at - b.at)
const line = (r: Reminder) => `<t:${Math.floor(r.at / 1000)}:R> · ${clip(r.text, 120)}${r.every ? ' · repeats' : ''}`
export async function remind(ctx: Ctx, now = Date.now()) {
  for (const g of ctx.client.guilds.cache.values()) if (g.available) for (const { id, ...r } of ctx.db.list<Reminder>('reminder', g.id)) {
    if (r.at > now) continue
    try { await ctx.client.users.send(r.user, card(`⏰ ${clip(r.text, 1500)}`, 'info', {}, { footer: { text: clip(g.name, 100) }, timestamp: new Date(r.made).toISOString() })) } catch (e) {
      if (!final(e)) continue // no connection, so the timer tries again
      // Direct messages are closed. The text was private, so the channel only gets the hint.
      const ch = g.channels.cache.get(r.channel)
      if (ch?.isTextBased() && g.members.cache.has(r.user)) await ch.send(card('⏰ Your reminder is due, but I cannot send you direct messages.', 'warn', { users: [r.user] })).catch(() => {})
    }
    // Only someone who has really left loses a repeated reminder.
    if (r.every && await g.members.fetch(r.user).then(() => true, e => ![10007, 10013].includes(e.code))) { let at = r.at + r.every; if (at <= now) at += Math.ceil((now - at + 1) / r.every) * r.every; ctx.db.patch('reminder', id, { at }) } else ctx.db.del('reminder', id)
  }
}
export const reminders: Module = {
  commands: [{ data: { name: 'remind', description: 'Let the bot remind you by direct message', contexts: [0], options: [
    { type: O.Subcommand, name: 'me', description: 'New reminder', options: [{ name: 'in', description: 'e.g. 20m, 3h, 2d', type: O.String, required: true }, { name: 'about', description: 'What about?', type: O.String, required: true, max_length: 1500 }, { name: 'repeat', description: 'Again and again after this time, e.g. 1d', type: O.String }] },
    { type: O.Subcommand, name: 'list', description: 'Show your reminders' }, { type: O.Subcommand, name: 'delete', description: 'Delete a reminder', options: [{ name: 'number', description: 'Number from /remind list', type: O.Integer, required: true, min_value: 1 }] },
  ] }, async run(i, ctx) {
    const sub = i.options.getSubcommand(), list = mine(ctx, i.guildId, i.user.id), say = (content: string) => i.reply({ ...card(content), flags: MessageFlags.Ephemeral })
    if (sub === 'list') return say(list.map((r, n) => `**${n + 1}.** ${line(r)}`).join('\n') || 'You have no reminders.')
    if (sub === 'delete') { const r = list[i.options.getInteger('number', true) - 1]; if (!r) throw new UserError('There is no reminder with this number. See /remind list.'); ctx.db.del('reminder', r.id); return say(`Deleted: ${clip(r.text, 200)}`) }
    const ms = parseDuration(i.options.getString('in', true)), raw = i.options.getString('repeat'), again = raw ? parseDuration(raw) : null
    if (!ms) throw new UserError('Please give the time like this: 20m, 3h, 2d')
    if (raw && (!again || again < 36e5)) throw new UserError('Please repeat at most once an hour, for example 1h or 1d.')
    if (list.length >= 25) throw new UserError('You already have 25 reminders. Delete one first.')
    const r: Reminder = { user: i.user.id, text: i.options.getString('about', true), at: Date.now() + ms, every: again, channel: i.channelId, made: Date.now() }
    ctx.db.put('reminder', newId(), i.guildId, r)
    return say(`I will remind you ${line(r)}`)
  } }],
  init(ctx) { every(10_000, () => remind(ctx)) },
}
