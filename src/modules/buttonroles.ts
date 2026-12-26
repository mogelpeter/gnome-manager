import { ActionRowBuilder, ButtonBuilder, type ButtonStyle, type Guild, MessageFlags, StringSelectMenuBuilder } from 'discord.js'
import { type Ctx, type Module, on, UserError } from '../ctx.ts'
import { type Placed, place } from '../lib/placed.ts'
import { assertRole, changeRoles, parseEmoji } from '../lib/guild.ts'
import { card } from '../lib/reply.ts'

export interface Panel {
  name: string; channel: string; message: string | null; title: string; text: string; color: number; image: string
  /** toggle: any number, single: exactly one of the panel, add/remove: one way only. */
  mode: 'toggle' | 'single' | 'add' | 'remove'; layout: 'buttons' | 'menu'; requiredRole: string | null
  items: { role: string; label: string; emoji: string; style: 1 | 2 | 3 | 4; description: string }[]
}
export function decide(mode: Panel['mode'], picked: string, has: Set<string>, all: string[]): { add: string[]; remove: string[] } {
  const owned = has.has(picked)
  if (mode === 'add') return { add: owned ? [] : [picked], remove: [] }
  if (mode === 'remove') return { add: [], remove: owned ? [picked] : [] }
  if (owned) return { add: [], remove: [picked] }
  return { add: [picked], remove: mode === 'single' ? all.filter(r => r !== picked && has.has(r)) : [] }
}
export function render(id: string, p: Panel, guild: Guild) {
  const nameOf = (role: string) => (guild.roles.cache.get(role)?.name ?? 'Role').slice(0, 80)
  const rows: ActionRowBuilder<any>[] = []
  if (p.layout === 'menu') {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`rp:${id}`).setPlaceholder('Choose a role').addOptions(p.items.map(x => ({ label: x.label || nameOf(x.role), value: x.role, ...(x.description && { description: x.description.slice(0, 100) }), ...(x.emoji && { emoji: parseEmoji(x.emoji) }) })))))
  } else for (let n = 0; n < p.items.length; n += 5) rows.push(new ActionRowBuilder().addComponents(p.items.slice(n, n + 5).map(x => {
    const b = new ButtonBuilder().setCustomId(`rp:${id}:${x.role}`).setStyle(x.style as ButtonStyle)
    if (x.label) b.setLabel(x.label)
    if (x.emoji) b.setEmoji(parseEmoji(x.emoji))
    if (!x.label && !x.emoji) b.setLabel(nameOf(x.role))
    return b
  })))
  return { content: '', embeds: [{ title: p.title || undefined, description: p.text || (p.title ? undefined : '\u200b'), color: p.color, ...(p.image && { image: { url: p.image } }) }], components: rows.map(r => r.toJSON()) }
}
export async function publish(ctx: Ctx, guild: Guild, id: string): Promise<Panel> {
  const p = ctx.db.doc<Panel>('panel', id)
  if (!p) throw new UserError('Panel not found.')
  if (!p.items.length) throw new UserError('Add at least one role first.')
  for (const x of p.items) assertRole(guild, x.role)
  const body = render(id, p, guild)
  const { message } = await place(guild, p.message ? { channel: p.channel, message: p.message } : null, p.channel, body)
  ctx.db.patch('panel', id, { message })
  return { ...p, message }
}
export const buttonroles: Module = {
  init(ctx) {
    // A panel message deleted in Discord is no longer published.
    on(ctx, 'messageDelete', m => {
      if (!m.guildId || m.author?.id !== undefined && m.author.id !== ctx.client.user.id) return
      for (const x of ctx.db.list<Placed>('placed', m.guildId)) if (x.message === m.id) { ctx.db.del('placed', x.id); ctx.bus.emit('live', { type: x.id.endsWith('verify') ? 'security' : 'tickets', guild: m.guildId }) }
      for (const x of ctx.db.list<Panel>('panel', m.guildId)) if (x.message === m.id) ctx.db.patch('panel', x.id, { message: null })
    })
  },
  components: {
    async rp(i, [id, fromButton], ctx) {
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const p = ctx.db.doc<Panel>('panel', id!), picked = fromButton ?? (i.isStringSelectMenu() ? i.values[0] : undefined)
      if (!p || !picked || !p.items.some(x => x.role === picked)) throw new UserError('This choice is out of date.')
      if (p.requiredRole && !i.member.roles.cache.has(p.requiredRole)) throw new UserError(`You need this role: <@&${p.requiredRole}>.`)
      if (ctx.db.doc('quarantine', `${i.guildId}:${i.user.id}`)) throw new UserError('You are in quarantine.')
      const { add, remove } = decide(p.mode, picked, new Set(i.member.roles.cache.keys()), p.items.map(x => x.role))
      for (const r of [...add, ...remove]) assertRole(i.guild, r)
      await changeRoles(i.member, add, remove, 'Button role')
      const t = [...add.map(r => `➕ <@&${r}>`), ...remove.map(r => `➖ <@&${r}>`)].join('\n') || 'No change.'
      await i.editReply(card(t, 'good'))
      // Puts the menu back to its placeholder so the same entry can be picked again.
      if (i.isStringSelectMenu()) await i.message.edit({ components: render(id!, p, i.guild).components }).catch(() => {})
    },
  },
}
