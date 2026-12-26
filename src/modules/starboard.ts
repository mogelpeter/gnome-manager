import { type Guild, type GuildTextBasedChannel, type Message, type MessageReaction, type PartialMessageReaction, PermissionFlagsBits as P } from 'discord.js'
import { type Ctx, type Module, on } from '../ctx.ts'
import { parseEmoji } from '../lib/guild.ts'
import { gone, foreign } from '../lib/placed.ts'
import { clip } from '../lib/text.ts'
import { ignoredChannel } from './logs.ts'

interface Star { channel: string; board: string; post: string; count: number }
const base = (c: GuildTextBasedChannel) => (c.isThread() ? c.parent : c)
/** People with permissions of their own, let in to the board or kept out of the source. */
const personal = (g: Guild, from: GuildTextBasedChannel, board: GuildTextBasedChannel) => [base(from), base(board)].flatMap(c => [...(c?.permissionOverwrites.cache.values() ?? [])]).every(o => { const m = o.type === 1 ? g.members.cache.get(o.id) : null; return !m || m.user.bot || !board.permissionsFor(m).has(P.ViewChannel) || !!from.permissionsFor(m)?.has(P.ViewChannel) })
/** Messages from a private channel must not become readable for others. Whoever sees the board has to see the source as well. */
export const mayShow = (g: Guild, from: GuildTextBasedChannel, board: GuildTextBasedChannel) => personal(g, from, board) && (!('nsfw' in from) || !from.nsfw || ('nsfw' in board && board.nsfw)) && !(from.isThread() && from.type === 12) && g.roles.cache.every(r => !board.permissionsFor(r).has(P.ViewChannel) || !!from.permissionsFor(r)?.has(P.ViewChannel))
export const sameEmoji = (want: string, e: { id: string | null; name: string | null }) => { const w = parseEmoji(want) as { id?: string; name: string }; return w.id ? w.id === e.id : !e.id && e.name?.replace(/\ufe0f/g, '') === w.name.replace(/\ufe0f/g, '') }

function body(m: Message<true>, n: number, emoji: string) {
  const image = m.attachments.find(a => a.contentType?.startsWith('image/'))?.url ?? m.embeds.find(e => e.image ?? e.thumbnail)?.image?.url ?? m.embeds.find(e => e.thumbnail)?.thumbnail?.url
  const other = m.attachments.filter(a => !a.contentType?.startsWith('image/')).map(a => `📎 ${a.name}`).join('\n')
  return { content: `${emoji} **${n}** · <#${m.channelId}>`, allowedMentions: { parse: [] as [] }, embeds: [{ author: { name: clip(m.member?.displayName ?? m.author.displayName, 200), icon_url: m.author.displayAvatarURL({ size: 64 }) }, description: `${clip(m.content || m.embeds[0]?.description || '', 3500)}${other ? `\n${other}` : ''}\n\n[Go to the message](${m.url})`, color: 0xf5c542, timestamp: m.createdAt.toISOString(), ...(image && { image: { url: image } }) }] }
}
const queue = new Map<string, Promise<unknown>>()
/** Several people react at once, but a message may only be posted once. */
function inTurn(id: string, job: () => Promise<unknown>) { const p = (queue.get(id) ?? Promise.resolve()).then(job, job), tail = p.then(() => {}, () => {}); queue.set(id, tail); void tail.then(() => { if (queue.get(id) === tail) queue.delete(id) }); return p }

async function update(ctx: Ctx, r: MessageReaction | PartialMessageReaction) {
  const g = r.message.guild
  if (!g) return
  const s = ctx.settings.get(g.id, 'starboard'), board = s.channel ? g.channels.cache.get(s.channel) : null, from = r.message.channel as GuildTextBasedChannel
  if (!s.enabled || !board?.isTextBased() || from.id === board.id || !sameEmoji(s.emoji, r.emoji) || ignoredChannel(s.ignoreChannels, from) || ctx.db.doc('ticket', from.id) || !mayShow(g, from, board)) return
  await inTurn(r.message.id, async () => {
    const m = await (r.message.partial ? r.message.fetch() : Promise.resolve(r.message)).catch(e => { if (gone(e)) return null; throw e }) as Message<true> | null
    if (!m || m.system) return
    // Counted fresh, because reactions from before the start are unknown.
    const now = await from.messages.fetch({ message: m.id, force: true, cache: true }), hit = now.reactions.cache.find(x => sameEmoji(s.emoji, x.emoji))
    let n = hit?.count ?? 0
    if (n && !s.selfStar && (await hit!.users.fetch({ limit: 1, after: String(BigInt(m.author.id) - 1n) })).has(m.author.id)) n--
    const old = ctx.db.doc<Star>('star', m.id)
    if (n < s.threshold && !old) return
    const target = old ? g.channels.cache.get(old.board) : board
    if (old && n === 0) { ctx.db.del('star', m.id); if (target?.isTextBased()) await target.messages.delete(old.post).catch(e => { if (!gone(e)) throw e }); return }
    if (old && target?.isTextBased()) {
      if (old.count === n) return
      try { await target.messages.edit(old.post, body(now as Message<true>, n, s.emoji)); ctx.db.patch('star', m.id, { count: n }); return } catch (e) { if (foreign(e)) return; if (!gone(e)) throw e; return /* removed by the team, so it stays away */ }
    }
    const post = await board.send(body(now as Message<true>, n, s.emoji))
    ctx.db.put('star', m.id, g.id, { channel: from.id, board: board.id, post: post.id, count: n } satisfies Star)
  })
}
export const starboard: Module = {
  init(ctx) {
    on(ctx, 'messageReactionAdd', r => update(ctx, r)); on(ctx, 'messageReactionRemove', r => update(ctx, r)); on(ctx, 'messageReactionRemoveEmoji', r => update(ctx, r))
    // What someone deletes should not live on somewhere else.
    const drop = async (g: Guild | null, id: string) => { const s = ctx.db.doc<Star>('star', id), ch = s && g?.channels.cache.get(s.board); if (!s) return; ctx.db.del('star', id); if (ch?.isTextBased()) await ch.messages.delete(s.post).catch(e => { if (!gone(e)) throw e }) }
    on(ctx, 'messageReactionRemoveAll', m => drop(m.guild, m.id)); on(ctx, 'messageDelete', m => drop(m.guild, m.id)); on(ctx, 'messageDeleteBulk', async (ms, ch) => { for (const id of ms.keys()) await drop(ch.guild, id) })
  },
}
