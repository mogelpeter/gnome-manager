import type { GuildMember, PartialGuildMember } from 'discord.js'
import { type Ctx, type Module, on } from '../ctx.ts'
import { baseVars, changeRoles } from '../lib/guild.ts'
import { clip, fill } from '../lib/text.ts'
import { turnedAway, verdicts } from './security.ts'
import { about, card } from '../lib/reply.ts'

async function greet(ctx: Ctx, m: GuildMember | PartialGuildMember, channelId: string | null, text: string, tone: 'good' | 'info') {
  const ch = channelId && m.guild.channels.cache.get(channelId)
  if (!ch || !ch.isTextBased() || !text) return
  const said = fill(text, baseVars(m.guild, m as GuildMember))
  await ch.send(card(said, tone, about(said, m.id), { thumbnail: { url: m.displayAvatarURL({ size: 128 }) } }))
}
export const welcome: Module = {
  init(ctx) {
    on(ctx, 'guildMemberAdd', async m => {
      const s = ctx.settings.get(m.guild.id, 'welcome')
      // The security check decides first: nobody it turned away gets roles or a greeting.
      if (await verdicts.get(m)?.catch(() => true)) return
      if (!s.enabled || ctx.db.doc('quarantine', `${m.guild.id}:${m.id}`)) return
      const roles = (m.user.bot ? s.botRoles : s.autoRoles).filter(r => m.guild.roles.cache.get(r)?.editable)
      await changeRoles(m, roles, [], 'Automatic role').catch(e => console.error('[autorole]', e.message))
      if (m.user.bot) return
      await greet(ctx, m, s.joinChannel, s.joinText, 'good')
      if (s.dmText) await m.send(card(fill(s.dmText, baseVars(m.guild, m)), 'good', {}, { author: { name: clip(m.guild.name, 200), icon_url: m.guild.iconURL({ size: 64 }) ?? undefined } })).catch(() => {})
    })
    on(ctx, 'guildMemberRemove', async m => { const s = ctx.settings.get(m.guild.id, 'welcome'); if (!turnedAway.delete(`${m.guild.id}:${m.id}`) && s.enabled && !m.user.bot && !ctx.db.doc('quarantine', `${m.guild.id}:${m.id}`)) await greet(ctx, m, s.leaveChannel, s.leaveText, 'info') })
  },
}
