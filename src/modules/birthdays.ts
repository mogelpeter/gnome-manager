import { ApplicationCommandOptionType as O, type Guild, MessageFlags } from 'discord.js'
import { time } from '../config.ts'
import { type Ctx, every, type Module, UserError } from '../ctx.ts'
import { today } from '../db.ts'
import { baseVars, quarantined } from '../lib/guild.ts'
import { fill } from '../lib/text.ts'
import { about, card } from '../lib/reply.ts'

export interface Birthday { user: string; day: number; month: number; year: number | null }
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
/** Days until the next birthday. Someone born on 29 February celebrates on the 28th in other years. */
export function daysUntil(b: Pick<Birthday, 'day' | 'month'>, date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number], now = Date.UTC(y, m - 1, d)
  const on = (year: number) => Date.UTC(year, b.month - 1, b.month === 2 && b.day === 29 && !leap(year) ? 28 : b.day)
  return Math.round(((on(y) < now ? on(y + 1) : on(y)) - now) / 864e5)
}
const hourNow = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: time.zone, hour: '2-digit', hourCycle: 'h23' }).format(d))
export const upcoming = (ctx: Ctx, g: Guild) => ctx.db.list<Birthday>('birthday', g.id).filter(b => g.members.cache.has(b.user)).map(b => ({ ...b, days: daysUntil(b, today()) })).sort((a, b) => a.days - b.days)
export async function celebrate(ctx: Ctx, g: Guild, now = new Date()) {
  const s = ctx.settings.get(g.id, 'birthdays'), date = today(now)
  for (const r of ctx.db.list<{ user: string; role: string; date: string; tried?: number }>('birthday_role', g.id)) if (r.date !== date && +now - (r.tried ?? 0) > 36e5) {
    const m = await g.members.fetch(r.user).catch(e => { if (e.code === 10007 || e.code === 10013) return null; throw e })
    // Forgotten only once the role is really gone. Otherwise it is tried again every hour.
    const ok = !m?.roles.cache.has(r.role) || await m.roles.remove(r.role, 'Birthday is over').then(() => true, e => { console.error('[birthday role]', e.message); return false })
    if (ok) ctx.db.del('birthday_role', r.id); else ctx.db.patch('birthday_role', r.id, { tried: +now })
  }
  if (!s.enabled || hourNow(now) < s.hour) return
  for (const b of ctx.db.list<Birthday>('birthday', g.id)) {
    if (daysUntil(b, date) !== 0 || ctx.db.doc<{ date: string }>('birthday_done', b.id)?.date === date) continue
    const m = g.members.cache.get(b.user), ch = s.channel ? g.channels.cache.get(s.channel) : null
    ctx.db.put('birthday_done', b.id, g.id, { date })
    if (!m || quarantined(ctx, g.id, m.id)) continue
    if (ch?.isTextBased() && s.message) { const text = fill(s.message, { ...baseVars(g, m), age: b.year ? Number(date.slice(0, 4)) - b.year : '' }); await ch.send(card(text, 'fun', about(text, m.id), { color: 0xf47fff, thumbnail: { url: m.displayAvatarURL({ size: 128 }) } })).catch(e => console.error('[birthday]', e.message)) }
    if (s.role && !m.roles.cache.has(s.role) && g.roles.cache.get(s.role)?.editable) { ctx.db.put('birthday_role', b.id, g.id, { user: m.id, role: s.role, date }); await m.roles.add(s.role, 'Birthday').catch(e => console.error('[birthday role]', e.message)) }
  }
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const birthdays: Module = {
  commands: [{ data: { name: 'birthday', description: 'Birthdays on this server', contexts: [0], options: [
    { type: O.Subcommand, name: 'set', description: 'Save your birthday', options: [{ name: 'day', description: 'Day', type: O.Integer, required: true, min_value: 1, max_value: 31 }, { name: 'month', description: 'Month', type: O.Integer, required: true, choices: MONTHS.map((name, n) => ({ name, value: n + 1 })) }, { name: 'year', description: 'Only needed if your age may be shown', type: O.Integer, min_value: 1900, max_value: 2020 }] },
    { type: O.Subcommand, name: 'remove', description: 'Delete your birthday' }, { type: O.Subcommand, name: 'next', description: 'Show the next birthdays' },
  ] }, async run(i, ctx) {
    const sub = i.options.getSubcommand(), key = `${i.guildId}:${i.user.id}`, ephemeral = { flags: MessageFlags.Ephemeral } as const
    if (!ctx.settings.get(i.guildId, 'birthdays').enabled && sub !== 'remove') throw new UserError('Birthdays are switched off on this server.')
    if (sub === 'remove') return i.reply({ ...card(ctx.db.del('birthday', key) ? 'Your birthday was deleted.' : 'No birthday was saved.'), ...ephemeral })
    if (sub === 'next') { const l = upcoming(ctx, i.guild).slice(0, 10); return i.reply({ embeds: [{ color: 0xf47fff, title: 'Next birthdays', description: l.map(b => `**${b.day} ${MONTHS[b.month - 1]}** · <@${b.user}>${b.days === 0 ? ' · today 🎂' : b.days === 1 ? ' · tomorrow' : ` · in ${b.days} days`}`).join('\n') || 'Nobody has saved a birthday yet. Use /birthday set.' }], ...ephemeral }) }
    const day = i.options.getInteger('day', true), month = i.options.getInteger('month', true), year = i.options.getInteger('year')
    if (day > new Date(Date.UTC(year ?? 2024, month, 0)).getUTCDate()) throw new UserError('This date does not exist.')
    ctx.db.put('birthday', key, i.guildId, { user: i.user.id, day, month, year } satisfies Birthday); ctx.bus.emit('live', { type: 'community', guild: i.guildId })
    return i.reply({ ...card(`Saved: ${day} ${MONTHS[month - 1]}${year ? ` ${year}` : ''}.`, 'good'), ...ephemeral })
  } }],
  init(ctx) { const run = async () => { for (const g of ctx.client.guilds.cache.values()) if (g.available) await celebrate(ctx, g).catch(e => console.error('[birthday]', e.message)) }; every(60_000, run) },
}
