import { randomInt } from 'node:crypto'
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Guild, MessageFlags } from 'discord.js'
import { type Ctx, every, type Module, UserError } from '../ctx.ts'
import { assertRole } from '../lib/guild.ts'
import { publishAt } from '../lib/placed.ts'
import { log } from './logs.ts'
import { card } from '../lib/reply.ts'

const EMOJIS: [string, string][] = [['🍎', 'apple'], ['🚗', 'car'], ['🐱', 'cat'], ['⚽', 'ball'], ['🌙', 'moon'], ['🔑', 'key'], ['🎸', 'guitar'], ['🌵', 'cactus'], ['🚀', 'rocket'], ['🐟', 'fish']]
interface Try { answer: string; until: number; tries: number }

export async function publishVerify(ctx: Ctx, g: Guild, channelId: string | null) {
  const s = ctx.settings.get(g.id, 'verify')
  if (!s.role) throw new UserError('Set the role for verified members first.')
  assertRole(g, s.role)
  return publishAt(ctx, g, 'verify', channelId, { embeds: [{ title: s.title, description: s.text, color: 0x3fb68b }], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('vf:start').setLabel('Verify').setEmoji('✅').setStyle(ButtonStyle.Success)).toJSON()] })
}
export const verify: Module = {
  components: {
    async vf(i, [action, arg], ctx) {
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const s = ctx.settings.get(i.guildId, 'verify'), key = `${i.guildId}:${i.user.id}`, save = (t: Try) => ctx.db.put('verify_try', key, i.guildId, t)
      if (!s.enabled || !s.role) throw new UserError('Verification is not active right now.')
      if (ctx.db.doc('quarantine', key)) throw new UserError('You are in quarantine. Please contact the team.')
      if (i.member.roles.cache.has(s.role)) return i.editReply(card('You are already verified.'))
      const pass = async () => { assertRole(i.guild, s.role!); await i.member.roles.add(s.role!, 'Verified'); ctx.db.del('verify_try', key); await i.editReply(card('✅ Verified. Have fun!', 'good')); await log(ctx, i.guild, 'members', 'Verified', `<@${i.user.id}>`) }
      if (action === 'start') {
        if (s.mode === 'button') return pass()
        const old = ctx.db.doc<Try>('verify_try', key)
        if (old && old.tries >= 3 && old.until > Date.now()) throw new UserError('Too many failed attempts. Try again in a few minutes.')
        const pool = [...EMOJIS]; for (let n = pool.length - 1; n > 0; n--) { const k = randomInt(n + 1); [pool[n], pool[k]] = [pool[k]!, pool[n]!] }
        const five = pool.slice(0, 5), right = five[randomInt(5)]!
        save({ answer: right[0], until: Date.now() + 300_000, tries: old && old.until > Date.now() ? old.tries : 0 })
        return i.editReply({ ...card(`Click on: **${right[1]}**`), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(five.map(([e]) => new ButtonBuilder().setCustomId(`vf:pick:${e}`).setEmoji(e).setStyle(ButtonStyle.Secondary)))] })
      }
      const p = ctx.db.doc<Try>('verify_try', key)
      if (!p || p.until < Date.now()) throw new UserError('Expired. Click “Verify” again.')
      if (arg === p.answer) return pass()
      save({ answer: '', until: Date.now() + 300_000, tries: p.tries + 1 })
      throw new UserError('Wrong. Click “Verify” again.')
    },
  },
  init(ctx) {
    every(60_000, async () => {
      for (const g of ctx.client.guilds.cache.values()) {
        for (const t of ctx.db.list<Try>('verify_try', g.id)) if (t.until < Date.now()) ctx.db.del('verify_try', t.id)
        const s = ctx.settings.get(g.id, 'verify')
        if (!s.enabled || !s.role || !s.kickMinutes || !g.roles.cache.has(s.role)) continue
        // Only people who joined recently: switching this on must never sweep out existing members.
        for (const m of g.members.cache.values()) {
          const age = Date.now() - (m.joinedTimestamp ?? 0)
          if (!m.user.bot && !m.roles.cache.has(s.role) && m.roles.cache.size === 1 && age > s.kickMinutes * 6e4 && age < s.kickMinutes * 6e4 + 6e5 && m.kickable) { await m.kick('Not verified'); await log(ctx, g, 'members', 'Not verified', `<@${m.id}> removed after ${s.kickMinutes} minutes`) }
        }
      }
    })
  },
}
