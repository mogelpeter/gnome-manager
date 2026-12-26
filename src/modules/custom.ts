import { type Guild, MessageFlags } from 'discord.js'
import { type Ctx, type GuildCommand, UserError } from '../ctx.ts'
import { assertRole, baseVars } from '../lib/guild.ts'
import { fill } from '../lib/text.ts'
import { forMember, keepSets, type Saved } from './embeds.ts'
import { card } from '../lib/reply.ts'

export interface Custom { name: string; description: string; text: string; saved: string | null; ephemeral: boolean; role: string | null; toggleRole: string | null; enabled: boolean }
export async function syncCustom(ctx: Ctx, g: Guild) {
  const list = ctx.db.list<Custom>('command', g.id).filter(c => c.enabled)
  await g.commands.set(list.map(c => ({ name: c.name, description: c.description || c.name })))
}
export async function runCustom(ctx: Ctx, i: GuildCommand) {
  const c = ctx.db.list<Custom>('command', i.guildId).find(x => x.name === i.commandName && x.enabled)
  if (!c) throw new UserError('This command no longer exists.')
  if (c.role && !i.member.roles.cache.has(c.role)) throw new UserError(`You need this role: <@&${c.role}>.`)
  await i.deferReply({ flags: c.ephemeral ? MessageFlags.Ephemeral : undefined })
  if (c.toggleRole) { if (ctx.db.doc('quarantine', `${i.guildId}:${i.user.id}`)) throw new UserError('You are in quarantine.'); const r = assertRole(i.guild, c.toggleRole); await (i.member.roles.cache.has(r.id) ? i.member.roles.remove(r) : i.member.roles.add(r)) }
  const vars = baseVars(i.guild, i.member), saved = c.saved ? ctx.db.doc<Saved>('saved', c.saved) : null
  if (saved) keepSets(ctx, i.guildId, (await i.editReply(forMember(saved.data, vars, true) as any)).id, saved.data, c.ephemeral, i.channelId)
  else await i.editReply(card(fill(c.text, vars) || 'Done.'))
}
