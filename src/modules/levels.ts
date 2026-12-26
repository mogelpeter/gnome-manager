import { ApplicationCommandOptionType as O, EmbedBuilder, type Guild, type GuildMember, MessageFlags } from 'discord.js'
import { type Ctx, every, type Module, on } from '../ctx.ts'
import { baseVars, changeRoles } from '../lib/guild.ts'
import { fill } from '../lib/text.ts'
import { about, card } from '../lib/reply.ts'

export const xpFor = (level: number) => 5 * level ** 2 + 50 * level + 100
export function levelOf(xp: number) { let level = 0; while (xp >= xpFor(level)) { xp -= xpFor(level); level++ } return { level, into: xp, need: xpFor(level) } }

async function grant(ctx: Ctx, m: GuildMember, xp: number, kind: 'messages' | 'voice', channelId: string | null) {
  if (ctx.db.doc('quarantine', `${m.guild.id}:${m.id}`)) return
  const old = ctx.db.get<{ xp: number }>('SELECT xp FROM levels WHERE guild=? AND user=?', m.guild.id, m.id)?.xp ?? 0
  ctx.db.run(`INSERT INTO levels(guild,user,xp,${kind}) VALUES(?,?,?,1) ON CONFLICT(guild,user) DO UPDATE SET xp=xp+excluded.xp, ${kind}=${kind}+1`, m.guild.id, m.id, xp)
  const { level } = levelOf(old + xp)
  if (level <= levelOf(old).level) return
  const s = ctx.settings.get(m.guild.id, 'levels')
  const roles = s.rewards.filter(r => r.level <= level && !m.roles.cache.has(r.role) && m.guild.roles.cache.get(r.role)?.editable).map(r => r.role)
  await changeRoles(m, roles, [], `Level ${level}`)
  const target = s.channel ?? channelId
  const ch = s.announce && target ? m.guild.channels.cache.get(target) : null
  if (!ch?.isTextBased()) return
  const text = fill(s.message, { ...baseVars(m.guild, m), level })
  await ch.send(card(text, 'good', about(text, m.id), { thumbnail: { url: m.displayAvatarURL({ size: 128 }) } }))
}
export const leaderboard = (ctx: Ctx, guild: Guild, limit: number) =>
  ctx.db.all<{ user: string; xp: number; messages: number; voice: number }>('SELECT user,xp,messages,voice FROM levels WHERE guild=? ORDER BY xp DESC LIMIT ?', guild.id, limit).map(r => ({ ...r, ...levelOf(r.xp), name: guild.members.cache.get(r.user)?.displayName ?? r.user, avatar: guild.members.cache.get(r.user)?.displayAvatarURL({ size: 64 }) ?? null }))

export const levels: Module = {
  commands: [
    { data: { name: 'rank', description: 'Show your level', contexts: [0], options: [{ name: 'user', description: 'Another person', type: O.User }] }, async run(i, ctx) {
      const u = i.options.getUser('user') ?? i.user
      const xp = ctx.db.get<{ xp: number }>('SELECT xp FROM levels WHERE guild=? AND user=?', i.guildId, u.id)?.xp ?? 0
      const l = levelOf(xp), rank = ctx.db.get<{ n: number }>('SELECT COUNT(*)+1 n FROM levels WHERE guild=? AND xp>?', i.guildId, xp)!.n
      const bar = Math.round((l.into / l.need) * 12)
      await i.reply({ embeds: [new EmbedBuilder().setColor(0x3fb68b).setAuthor({ name: u.displayName, iconURL: u.displayAvatarURL() }).setDescription(`**Level ${l.level}** · Rank ${rank}\n\`${'█'.repeat(bar)}${'░'.repeat(12 - bar)}\` ${l.into}/${l.need} XP`)] })
    } },
    { data: { name: 'leaderboard', description: 'Show the leaderboard', contexts: [0] }, async run(i, ctx) {
      const rows = leaderboard(ctx, i.guild, 10)
      await i.reply({ embeds: [new EmbedBuilder().setColor(0x3fb68b).setTitle('Leaderboard').setDescription(rows.map((r, n) => `**${n + 1}.** <@${r.user}> · Level ${r.level} · ${r.xp} XP`).join('\n') || 'No entries yet.')], flags: rows.length ? undefined : MessageFlags.Ephemeral })
    } },
  ],
  init(ctx) {
    const cooldown = new Map<string, number>()
    on(ctx, 'messageCreate', async m => {
      if (!m.inGuild() || m.author.bot || m.webhookId || m.system) return
      ctx.db.stat(m.guildId, 'messages')
      const s = ctx.settings.get(m.guildId, 'levels'), key = `${m.guildId}:${m.author.id}`, now = Date.now()
      if (!s.enabled || !m.member || s.ignoreChannels.includes(m.channelId) || now - (cooldown.get(key) ?? 0) < s.cooldown * 1000) return
      cooldown.set(key, now)
      await grant(ctx, m.member, s.xpMin + Math.floor(Math.random() * (Math.max(s.xpMax, s.xpMin) - s.xpMin + 1)), 'messages', m.channelId)
    })
    every(60_000, async () => {
      const now = Date.now()
      for (const [k, t] of cooldown) if (now - t > 3_600_000) cooldown.delete(k)
      for (const g of ctx.client.guilds.cache.values()) {
        ctx.db.statSet(g.id, 'members', g.memberCount)
        const s = ctx.settings.get(g.id, 'levels')
        for (const ch of g.channels.cache.values()) {
          if (!ch.isVoiceBased() || ch.id === g.afkChannelId) continue
          const people = [...ch.members.values()].filter(m => !m.user.bot)
          if (people.length) ctx.db.stat(g.id, 'voice', people.length)
          const active = people.filter(m => !m.voice.deaf)
          if (s.enabled && s.voicePerMinute && active.length >= 2 && !s.ignoreChannels.includes(ch.id)) for (const m of active) await grant(ctx, m, s.voicePerMinute, 'voice', null).catch(e => console.error('[levels]', e.message))
        }
      }
    })
  },
}
