import { ActionRowBuilder, ApplicationCommandOptionType as O, ButtonBuilder, ButtonStyle, type Guild, MessageFlags, type ModalSubmitInteraction, PermissionFlagsBits as P } from 'discord.js'
import { type ComponentI, type Ctx, type GuildCommand, type Module, on, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { quarantined } from '../lib/guild.ts'
import { foreign, gone, type Step } from '../lib/placed.ts'
import { clip } from '../lib/text.ts'
import { card } from '../lib/reply.ts'

export type Status = 'open' | 'considering' | 'accepted' | 'done' | 'declined'
export const STATUS: Record<Status, [string, number]> = { open: ['Open', 0x5b8def], considering: ['Being considered', 0xe8a13a], accepted: ['Accepted', 0x3fb68b], done: ['Done', 0x9b7bea], declined: ['Declined', 0xe5484d] }
export interface Suggestion { number: number; user: string; name: string; anonymous: boolean; text: string; at: number; channel: string; message: string | null; status: Status; answer: string }
type Full = Suggestion & { id: string }
const votes = (ctx: Ctx, id: string) => { const n = (v: number) => ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM votes WHERE item=? AND value=?', id, v)!.n; return { up: n(1), down: n(-1) } }
export const listSuggestions = (ctx: Ctx, g: Guild) => ctx.db.list<Suggestion>('suggestion', g.id).map(s => ({ ...s, ...votes(ctx, s.id) })).sort((a, b) => b.number - a.number)
const live = (ctx: Ctx, g: Guild) => ctx.bus.emit('live', { type: 'community', guild: g.id })

export function render(ctx: Ctx, g: Guild, s: Full) {
  const v = votes(ctx, s.id), open = s.status === 'open' || s.status === 'considering', m = g.members.cache.get(s.user), b = (value: string, emoji: string, n: number, style: ButtonStyle) => new ButtonBuilder().setCustomId(`sg:${value}:${s.id}`).setEmoji(emoji).setLabel(String(n)).setStyle(style).setDisabled(!open)
  return {
    allowedMentions: { parse: [] as [] }, components: [new ActionRowBuilder<ButtonBuilder>().addComponents(b('up', '👍', v.up, ButtonStyle.Success), b('down', '👎', v.down, ButtonStyle.Danger)).toJSON()],
    embeds: [{ title: `Suggestion #${s.number}`, description: s.text, color: STATUS[s.status][1], timestamp: new Date(s.at).toISOString(), author: s.anonymous ? { name: 'Anonymous' } : { name: m?.displayName ?? s.name, icon_url: m?.displayAvatarURL({ size: 64 }) }, fields: [{ name: 'Status', value: STATUS[s.status][0] }, ...(s.answer ? [{ name: 'Answer from the team', value: clip(s.answer, 1024) }] : [])] }],
  }
}
const refreshing = new Map<string, boolean>()
/** Many votes in a short time become one edit at the end. */
export async function refresh(ctx: Ctx, g: Guild, id: string): Promise<void> {
  if (refreshing.has(id)) { refreshing.set(id, true); return }
  refreshing.set(id, false)
  try {
    const s = ctx.db.doc<Suggestion>('suggestion', id), ch = s && g.channels.cache.get(s.channel)
    if (!s?.message || !ch?.isTextBased()) return
    const body = render(ctx, g, { ...s, id })
    try { await ch.messages.edit(s.message, body) } catch (e) {
      if (foreign(e)) { ctx.db.patch('suggestion', id, { message: (await ch.send(body)).id }); await ch.messages.delete(s.message).catch(() => {}) } else if (!gone(e)) throw e
    }
  } finally { const again = refreshing.get(id); refreshing.delete(id); if (again) await refresh(ctx, g, id) }
}
export async function refreshSuggestions(ctx: Ctx, g: Guild, step: Step) { for (const s of ctx.db.list<Suggestion>('suggestion', g.id)) if (s.message && (s.status === 'open' || s.status === 'considering')) await step(`suggestion ${s.id}`, () => refresh(ctx, g, s.id)) }
export async function decide(ctx: Ctx, g: Guild, id: string, status: Status, answer: string) {
  const s = ctx.db.list<Suggestion>('suggestion', g.id).find(x => x.id === id)
  if (!s) throw new UserError('This suggestion no longer exists.')
  ctx.db.patch('suggestion', id, { status, answer }); live(ctx, g)
  await refresh(ctx, g, id)
  if (status !== s.status && status !== 'open' && ctx.settings.get(g.id, 'suggestions').dm) await ctx.client.users.send(s.user, card(`${clip(s.text, 1500)}\n\n**Status:** ${STATUS[status][0]}${answer ? `\n**Answer from the team:** ${clip(answer, 1000)}` : ''}`, 'info', {}, { color: STATUS[status][1], title: `Your suggestion #${s.number} on ${clip(g.name, 200)}` })).catch(() => {})
}
export async function removeSuggestion(ctx: Ctx, g: Guild, id: string) {
  const s = ctx.db.list<Suggestion>('suggestion', g.id).find(x => x.id === id), ch = s && g.channels.cache.get(s.channel)
  if (!s) throw new UserError('This suggestion no longer exists.')
  ctx.db.del('suggestion', id); ctx.db.run('DELETE FROM votes WHERE item=?', id); live(ctx, g)
  if (s.message && ch?.isTextBased()) await ch.messages.delete(s.message).catch(e => { if (!gone(e)) throw e })
}
/** Whether this person may make a suggestion now, and where it goes. */
function allowed(ctx: Ctx, i: GuildCommand | ComponentI) {
  const s = ctx.settings.get(i.guildId, 'suggestions'), ch = s.channel ? i.guild.channels.cache.get(s.channel) : null
  if (!s.enabled || !ch?.isTextBased()) throw new UserError('Suggestions are switched off on this server.')
  if (quarantined(ctx, i.guildId, i.user.id)) throw new UserError('You are in quarantine.')
  if (s.blockedRoles.some(r => i.member.roles.cache.has(r))) throw new UserError('You cannot make suggestions.')
  const all = ctx.db.list<Suggestion>('suggestion', i.guildId), last = Math.max(0, ...all.filter(x => x.user === i.user.id).map(x => x.at)), next = last + s.cooldownMinutes * 6e4
  if (next > Date.now()) throw new UserError(`You can make your next suggestion <t:${Math.ceil(next / 1000)}:R>.`)
  return { s, ch }
}
async function suggest(ctx: Ctx, i: ModalSubmitInteraction<'cached'>) {
  // Asked again, because the window may have been open for a long time.
  const { s, ch } = allowed(ctx, i)
  await i.deferReply({ flags: MessageFlags.Ephemeral })
  const id = newId(), number = (ctx.db.doc<{ n: number }>('suggestion_seq', i.guildId)?.n ?? 0) + 1
  const doc: Suggestion = { number, user: i.user.id, name: i.user.username, anonymous: s.anonymous, text: i.fields.getTextInputValue('text').trim(), at: Date.now(), channel: ch.id, message: null, status: 'open', answer: '' }
  ctx.db.put('suggestion_seq', i.guildId, i.guildId, { n: number }); ctx.db.put('suggestion', id, i.guildId, doc)
  const m = await ch.send(render(ctx, i.guild, { ...doc, id })).catch(e => { ctx.db.del('suggestion', id); throw e })
  ctx.db.patch('suggestion', id, { message: m.id }); live(ctx, i.guild)
  if (s.thread && !ch.isThread()) await m.startThread({ name: clip(`#${number} ${doc.text.replace(/\s+/g, ' ')}`, 90) }).catch(e => console.error('[suggestion thread]', e.message))
  await i.editReply(card(`Thank you! [Open your suggestion](${m.url})`, 'good'))
}
export const suggestions: Module = {
  commands: [
    { data: { name: 'suggest', description: 'Make a suggestion for the server', contexts: [0] }, async run(i, ctx) {
      allowed(ctx, i)
      await i.showModal({ custom_id: 'sg:new', title: 'Make a suggestion', components: [{ type: 18, label: 'What do you suggest?', component: { type: 4, custom_id: 'text', style: 2, required: true, min_length: 5, max_length: 2000 } }] } as any)
    } },
    { data: { name: 'suggestion', description: 'Answer a suggestion', contexts: [0], default_member_permissions: String(P.ManageMessages), options: [{ name: 'number', description: 'Number of the suggestion', type: O.Integer, required: true, min_value: 1 }, { name: 'status', description: 'Decision', type: O.String, required: true, choices: Object.entries(STATUS).map(([value, [name]]) => ({ name, value })) }, { name: 'answer', description: 'Shown below the suggestion', type: O.String, max_length: 1000 }] }, async run(i, ctx) {
      const n = i.options.getInteger('number', true), s = ctx.db.list<Suggestion>('suggestion', i.guildId).find(x => x.number === n)
      if (!s) throw new UserError(`There is no suggestion #${n}.`)
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      await decide(ctx, i.guild, s.id, i.options.getString('status', true) as Status, i.options.getString('answer') ?? s.answer)
      await i.editReply(card('Saved.', 'good'))
    } },
  ],
  components: {
    async sg(i, [side, id], ctx) {
      if (side === 'new') { if (i.isModalSubmit()) await suggest(ctx, i); return }
      const s = ctx.db.doc<Suggestion>('suggestion', id!), value = side === 'up' ? 1 : -1
      if (!s) throw new UserError('This suggestion no longer exists.')
      if (s.status !== 'open' && s.status !== 'considering') throw new UserError('The team has already decided.')
      if (quarantined(ctx, i.guildId, i.user.id)) throw new UserError('You are in quarantine.')
      if (!i.isMessageComponent()) return
      await i.deferUpdate()
      const old = ctx.db.get<{ value: number }>('SELECT value FROM votes WHERE item=? AND user=?', id!, i.user.id)?.value
      // The same button again takes the vote back.
      if (old === value) ctx.db.run('DELETE FROM votes WHERE item=? AND user=?', id!, i.user.id); else ctx.db.run('INSERT OR REPLACE INTO votes VALUES(?,?,?)', id!, i.user.id, value)
      live(ctx, i.guild); await refresh(ctx, i.guild, id!)
    },
  },
  init(ctx) { on(ctx, 'messageDelete', m => { if (m.guildId) for (const s of ctx.db.list<Suggestion>('suggestion', m.guildId)) if (s.message === m.id) { ctx.db.patch('suggestion', s.id, { message: null }); ctx.bus.emit('live', { type: 'community', guild: m.guildId }) } }) },
}
