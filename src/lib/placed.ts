import type { Guild, MessageCreateOptions, MessageEditOptions } from 'discord.js'
import { type Ctx, UserError } from '../ctx.ts'

/** Where a message that the bot keeps up to date lives. There is one per kind and server. */
export interface Placed { channel: string; message: string }
export type Body = MessageCreateOptions & MessageEditOptions
export const gone = (e: unknown) => [10003, 10008].includes((e as { code: number }).code)
/** Written by another bot, which is what happens after a change of the token. It cannot be edited, only replaced. */
export const foreign = (e: unknown) => (e as { code: number }).code === 50005
/** Discord or the bot itself said no. Trying again would not help, unlike after a lost connection. */
export const final = (e: unknown) => e instanceof UserError || (typeof (e as { code?: unknown }).code === 'number' && (e as Error).name !== 'AbortError') // a timeout has a number as well

/** Does one of many things. An error is noted, and the others still get their turn. */
export type Step = (name: string, job: () => Promise<unknown>) => Promise<void>
/** Edits the message where it is. Sends a new one only when there is none, it was deleted, or it moves. */
export async function place(g: Guild, old: Placed | null | undefined, channelId: string, body: Body): Promise<Placed> {
  const ch = g.channels.cache.get(channelId)
  if (!ch?.isTextBased()) throw new UserError('Channel not found.')
  let replace = false
  if (old?.channel === channelId) try { await ch.messages.edit(old.message, body); return old } catch (e) { if (foreign(e)) replace = true; else if (!gone(e)) throw e }
  const message = (await ch.send(body)).id
  if (old && (replace || old.channel !== channelId)) await unplace(g, old).catch(e => console.error('[panel]', e.message))
  return { channel: channelId, message }
}
export async function unplace(g: Guild, at: Placed) {
  const ch = g.channels.cache.get(at.channel)
  if (ch?.isTextBased()) await ch.messages.delete(at.message).catch(e => { if (!gone(e)) throw e })
}
export type Kind = 'tickets' | 'verify'
export const placedAt = (ctx: Ctx, g: Guild, kind: Kind) => { const p = ctx.db.doc<Placed>('placed', `${g.id}:${kind}`); return p && g.channels.cache.has(p.channel) ? p : null }
export async function publishAt(ctx: Ctx, g: Guild, kind: Kind, channelId: string | null, body: Body) {
  const old = placedAt(ctx, g, kind)
  // Without a channel only an existing message is brought up to date. Nothing is sent or switched on.
  if (!channelId) {
    const ch = old && g.channels.cache.get(old.channel)
    if (!ch?.isTextBased()) return false
    try { await ch.messages.edit(old!.message, body); return true } catch (e) { if (foreign(e)) { ctx.db.put('placed', `${g.id}:${kind}`, g.id, await place(g, old, old!.channel, body)); return true } if (!gone(e)) throw e; ctx.db.del('placed', `${g.id}:${kind}`); return false }
  }
  ctx.db.put('placed', `${g.id}:${kind}`, g.id, await place(g, old, channelId, body))
  // Whoever puts the button in a channel wants it to work.
  const s = ctx.settings.get(g.id, kind)
  if (!old && !s.enabled) ctx.settings.set(g.id, kind, { ...s, enabled: true })
  return true
}
export async function removeAt(ctx: Ctx, g: Guild, kind: Kind) { const p = placedAt(ctx, g, kind); if (p) await unplace(g, p); ctx.db.del('placed', `${g.id}:${kind}`) }
