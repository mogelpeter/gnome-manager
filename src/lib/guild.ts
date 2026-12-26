import { type Guild, type GuildMember, PermissionFlagsBits as P, type Role } from 'discord.js'
import { type Ctx, UserError } from '../ctx.ts'
import type { Vars } from './text.ts'

export const DANGEROUS = P.Administrator | P.ManageGuild | P.ManageRoles | P.ManageChannels | P.ManageWebhooks | P.BanMembers | P.KickMembers | P.MentionEveryone
export const isDangerous = (bits: bigint) => (bits & DANGEROUS) !== 0n

/** Names are chosen by members, so they must not be able to ping everyone or a role. */
export const quiet = (s: string) => s.replace(/@(?=everyone|here)|<(?=@)/g, '$&\u200b')

export const baseVars = (guild: Guild, member?: GuildMember | null): Vars => ({
  'server.name': guild.name, 'server.id': guild.id, 'server.member_count': guild.memberCount,
  ...(member && { 'user.name': quiet(member.displayName), 'user.username': quiet(member.user.username), 'user.mention': `<@${member.id}>`, 'user.id': member.id, 'user.avatar_url': member.displayAvatarURL({ size: 256 }) }),
})

export function assertRole(guild: Guild, roleId: string): Role {
  const role = guild.roles.cache.get(roleId)
  if (!role || role.id === guild.id) throw new UserError('This role no longer exists.')
  if (role.managed) throw new UserError(`“${role.name}” is managed by an integration and cannot be assigned.`)
  if (!role.editable) throw new UserError(`“${role.name}” is above my highest role. Move the bot role further up in Discord.`)
  return role
}
/** Whether `actor` may act on `target`, judged like Discord does. */
export function outranks(actor: GuildMember, target: GuildMember) {
  if (target.id === target.guild.ownerId) return false
  return actor.id === actor.guild.ownerId || actor.roles.highest.comparePositionTo(target.roles.highest) > 0
}
/** Channels the bot is about to delete itself, so that the security module does not take it for damage. */
export const expected = new Set<string>()
/** One request per role. discord.js turns a list into one request built from its cache, which undoes changes made a moment ago. */
export async function changeRoles(m: GuildMember, add: string[], remove: string[], reason: string) {
  for (const r of add) await m.roles.add(r, reason)
  for (const r of remove) await m.roles.remove(r, reason)
}
export interface Quarantined { user: string; name: string; reason: string; at: number; roles: string[]; parked?: Record<string, { allow: string; deny: string }> }
export const quarantined = (ctx: Ctx, guildId: string, userId: string) => ctx.db.doc<Quarantined>('quarantine', `${guildId}:${userId}`)
/** Someone was removed from a channel on purpose, so release must not bring that access back. */
export function forgetParked(ctx: Ctx, guildId: string, userId: string, channelId: string) {
  const q = quarantined(ctx, guildId, userId)
  if (!q?.parked?.[channelId]) return
  const { [channelId]: _gone, ...parked } = q.parked
  ctx.db.put('quarantine', `${guildId}:${userId}`, guildId, { ...q, parked })
}
export const parseEmoji = (raw: string) => {
  const m = /^<?(a)?:?(\w{2,32}):(\d{15,22})>?$/.exec(raw.trim())
  return m ? { id: m[3]!, name: m[2]!, animated: !!m[1] } : { name: raw.trim() }
}
