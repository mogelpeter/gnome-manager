import { ApplicationCommandOptionType as O, EmbedBuilder, type Guild, MessageFlags, PermissionFlagsBits as P, type User } from 'discord.js'
import { type Command, type Ctx, every, type GuildCommand, type Module, on, UserError } from '../ctx.ts'
import { outranks } from '../lib/guild.ts'
import { clip, parseDuration } from '../lib/text.ts'
import { log } from './logs.ts'
import { countAction } from './security.ts'
import { card } from '../lib/reply.ts'

export type CaseType = 'warn' | 'timeout' | 'untimeout' | 'kick' | 'ban' | 'unban'
export interface CaseRow { id: number; guild: string; user: string; user_name: string; mod: string; type: CaseType; reason: string; created: number; expires: number | null; active: number }
const LABEL: Record<CaseType, string> = { warn: 'Warning', timeout: 'Timeout', untimeout: 'Timeout removed', kick: 'Kick', ban: 'Ban', unban: 'Unbanned' }
const MAX_TIMEOUT = 28 * 864e5

/** The one path for every punishment: hierarchy, DM, Discord call, case, log, escalation. */
export async function punish(ctx: Ctx, guild: Guild, o: { type: CaseType; userId: string; modId: string; reason?: string; ms?: number | null; deleteDays?: number; notes?: string[] }, escalate = true): Promise<number> {
  const { type, userId } = o
  const reason = (o.reason?.trim() || 'No reason given').slice(0, 400)
  const user: User = await ctx.client.users.fetch(userId).catch(() => { throw new UserError('This user does not exist.') })
  const member = await guild.members.fetch(userId).catch(() => null)
  if (userId === ctx.client.user.id) throw new UserError('I cannot punish myself.')
  if (userId === guild.ownerId && type !== 'untimeout') throw new UserError('The server owner cannot be punished.')
  if (o.modId !== ctx.client.user.id && member) {
    const mod = await guild.members.fetch(o.modId).catch(() => null)
    if (mod && !outranks(mod, member)) throw new UserError('This person is not below you in the role list.')
  }
  if (!member && ['warn', 'timeout', 'untimeout', 'kick'].includes(type)) throw new UserError('This person is not on the server.')
  if (type === 'timeout' && (!o.ms || o.ms > MAX_TIMEOUT)) throw new UserError('A timeout needs a duration of at most 28 days.')
  if (member && ((type === 'ban' && !member.bannable) || (type === 'kick' && !member.kickable) || (type === 'timeout' && !member.moderatable))) throw new UserError('I am not allowed to do that to this person. My role is too low.')

  const expires = o.ms ? Date.now() + o.ms : null
  if (ctx.settings.get(guild.id, 'moderation').dmOnPunish && ['warn', 'timeout', 'kick', 'ban'].includes(type) && !user.bot)
    await user.send(card(`**Reason:** ${reason}${expires ? `\n**Ends:** <t:${Math.floor(expires / 1000)}:R>` : ''}`, type === 'warn' || type === 'timeout' ? 'warn' : 'bad', {}, { title: `${LABEL[type]} on ${clip(guild.name, 200)}` })).catch(() => {})
  const audit = `${reason}`.slice(0, 512)
  if (type === 'timeout') await member!.timeout(o.ms!, audit)
  else if (type === 'untimeout') await member!.timeout(null, audit)
  else if (type === 'kick') await member!.kick(audit)
  else if (type === 'ban') await guild.members.ban(userId, { reason: audit, deleteMessageSeconds: Math.min(7, o.deleteDays ?? 0) * 86400 })
  else if (type === 'unban') { await guild.members.unban(userId, audit).catch(() => { throw new UserError('This person is not banned.') }); ctx.db.run("UPDATE cases SET active=0 WHERE guild=? AND user=? AND type='ban'", guild.id, userId) }

  // A newer ban replaces an older one, or the old expiry would lift it.
  if (type === 'ban') ctx.db.run("UPDATE cases SET active=0 WHERE guild=? AND user=? AND type='ban'", guild.id, userId)
  const id = Number(ctx.db.run('INSERT INTO cases(guild,user,user_name,mod,type,reason,created,expires) VALUES(?,?,?,?,?,?,?,?)', guild.id, userId, user.username, o.modId, type, reason, Date.now(), expires).lastInsertRowid)
  await log(ctx, guild, 'moderation', `${LABEL[type]} · Case #${id}`, `<@${userId}> (${user.username}) by <@${o.modId}>`, [['Reason', reason], ...(expires ? [['Ends', `<t:${Math.floor(expires / 1000)}:R>`] as [string, string]] : [])], { type: `mod_${type}`, user: userId })

  // Audit entries name the bot for these, so the limit is counted for the person behind the command.
  if ((type === 'ban' || type === 'kick') && o.modId !== ctx.client.user.id) await countAction(ctx, guild, o.modId, type)
  if (type === 'warn' && escalate) {
    const n = ctx.db.get<{ n: number }>("SELECT COUNT(*) n FROM cases WHERE guild=? AND user=? AND type='warn' AND active=1", guild.id, userId)!.n
    const step = ctx.settings.get(guild.id, 'moderation').escalation.find(e => e.warns === n)
    // The warning is already stored, so a failing follow-up must not look like a failed warning.
    if (step) try {
      await punish(ctx, guild, { type: step.action, userId, modId: ctx.client.user.id, reason: `Automatic after ${n} warnings`, ms: step.action === 'timeout' ? Math.max(1, step.minutes) * 6e4 : null }, false)
      if (step.action !== 'timeout' && o.modId !== ctx.client.user.id) await countAction(ctx, guild, o.modId, step.action)
    } catch (e) {
      const why = `Automatic action after ${n} warnings failed: ${(e as Error).message}`
      o.notes?.push(why); await log(ctx, guild, 'moderation', '⚠️ Automatic action', `<@${userId}>: ${why}`)
    }
  }
  return id
}

const userOpt = { name: 'user', description: 'Who?', type: O.User as const, required: true }
const reasonOpt = { name: 'reason', description: 'Reason', type: O.String as const, max_length: 400 }
const cmd = (name: string, description: string, perm: bigint, options: any[], run: Command['run']): Command => ({ data: { name, description, options, default_member_permissions: String(perm), contexts: [0] }, run })
const act = (type: CaseType) => async (i: GuildCommand, ctx: Ctx) => {
  const user = i.options.getUser('user', true), raw = i.options.getString('duration')
  const ms = raw ? parseDuration(raw) : null
  if (raw && !ms) throw new UserError('Please give the duration like this: 10m, 2h, 7d')
  await i.deferReply({ flags: MessageFlags.Ephemeral })
  const notes: string[] = []
  const id = await punish(ctx, i.guild, { notes, type, userId: user.id, modId: i.user.id, reason: i.options.getString('reason') ?? '', ms, deleteDays: i.options.getInteger('delete_days') ?? 0 })
  await i.editReply(card(`✅ ${LABEL[type]}: **${user.username}** (Case #${id})${notes.map(n => `\n⚠️ ${n}`).join('')}`, notes.length ? 'warn' : 'good'))
}

export const moderation: Module = {
  commands: [
    cmd('ban', 'Ban a person', P.BanMembers, [userOpt, reasonOpt, { name: 'duration', description: 'e.g. 7d, empty = permanent', type: O.String }, { name: 'delete_days', description: 'Delete messages from the last X days', type: O.Integer, min_value: 0, max_value: 7 }], act('ban')),
    cmd('unban', 'Lift a ban', P.BanMembers, [userOpt, reasonOpt], act('unban')),
    cmd('kick', 'Kick a person', P.KickMembers, [userOpt, reasonOpt], act('kick')),
    cmd('timeout', 'Time out a person', P.ModerateMembers, [userOpt, { name: 'duration', description: 'e.g. 10m, 2h, 7d', type: O.String, required: true }, reasonOpt], act('timeout')),
    cmd('untimeout', 'Remove a timeout', P.ModerateMembers, [userOpt, reasonOpt], act('untimeout')),
    cmd('warn', 'Warn a person', P.ModerateMembers, [userOpt, reasonOpt], act('warn')),
    cmd('cases', 'Show the cases of a person', P.ModerateMembers, [userOpt], async (i, ctx) => {
      const u = i.options.getUser('user', true)
      const rows = ctx.db.all<CaseRow>('SELECT * FROM cases WHERE guild=? AND user=? ORDER BY id DESC LIMIT 15', i.guildId, u.id)
      const e = new EmbedBuilder().setTitle(`Cases of ${u.username}`).setColor(0xe8a13a).setDescription(rows.map(r => `**#${r.id}** ${LABEL[r.type]} <t:${Math.floor(r.created / 1000)}:d> · ${r.reason}${r.active ? '' : ' *(lifted)*'}`).join('\n').slice(0, 4000) || 'No entries.')
      await i.reply({ embeds: [e], flags: MessageFlags.Ephemeral })
    }),
    cmd('purge', 'Delete messages', P.ManageMessages, [{ name: 'amount', description: '1 to 100', type: O.Integer, required: true, min_value: 1, max_value: 100 }, { ...userOpt, description: 'Only from this person', required: false }], async (i, _ctx) => {
      const ch = i.channel
      if (!ch || !('bulkDelete' in ch)) throw new UserError('This does not work here.')
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const n = i.options.getInteger('amount', true), u = i.options.getUser('user')
      const ms = [...(await ch.messages.fetch({ limit: u ? 100 : n })).values()].filter(m => !u || m.author.id === u.id).slice(0, n)
      const done = ms.length ? await ch.bulkDelete(ms, true) : { size: 0 }
      await i.editReply(card(`🧹 ${done.size} messages deleted.${done.size < ms.length ? ' Discord does not allow deleting messages older than 14 days.' : ''}`, done.size < ms.length ? 'warn' : 'good'))
    }),
    cmd('slowmode', 'Set slowmode', P.ManageChannels, [{ name: 'seconds', description: '0 = off', type: O.Integer, required: true, min_value: 0, max_value: 21600 }], async i => {
      if (!i.channel || !('setRateLimitPerUser' in i.channel)) throw new UserError('This does not work here.')
      const s = i.options.getInteger('seconds', true)
      await i.channel.setRateLimitPerUser(s)
      await i.reply({ ...card(s ? `🐢 Slowmode: ${s} s` : 'Slowmode is off.', 'good'), flags: MessageFlags.Ephemeral })
    }),
  ],
  init(ctx) {
    // Lifted by hand in Discord: the old expiry must not touch a later ban.
    on(ctx, 'guildBanRemove', b => { ctx.db.run("UPDATE cases SET active=0 WHERE guild=? AND user=? AND type='ban'", b.guild.id, b.user.id) })
    every(30_000, async () => {
      for (const c of ctx.db.all<CaseRow>("SELECT * FROM cases WHERE type='ban' AND active=1 AND expires IS NOT NULL AND expires<?", Date.now())) {
        const g = ctx.client.guilds.cache.get(c.guild)
        if (!g) continue
        // Only 10026 (unknown ban) means there is nothing left to lift; anything else is retried.
        const ok = await g.members.unban(c.user, 'Ban expired').then(() => true, e => e.code === 10026)
        if (!ok) continue
        ctx.db.run('UPDATE cases SET active=0 WHERE id=?', c.id)
        await log(ctx, g, 'moderation', 'Ban expired', `<@${c.user}> · Case #${c.id}`, [], { type: 'mod_unban', user: c.user })
      }
    })
  },
}
