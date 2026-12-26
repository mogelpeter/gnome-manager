import type { Ctx } from '../ctx.ts'
import { final, type Step } from './placed.ts'
import { pokeSticky, type Sticky } from '../modules/embeds.ts'
import { type Panel, publish } from '../modules/buttonroles.ts'
import { refreshGiveaways } from '../modules/giveaways.ts'
import { refreshSuggestions } from '../modules/suggestions.ts'
import { publishTickets, renewTickets } from '../modules/tickets.ts'
import { publishVerify } from '../modules/verify.ts'

/**
 * Messages of another bot account cannot be edited, and their buttons go to that account. So after a change of the
 * token every message with buttons is sent again by this bot, and the old one is deleted. Returns whether it is done. Until then it is called again, except for what Discord refuses for good.
 */
export async function adopt(ctx: Ctx): Promise<boolean> {
  const me = ctx.client.user.id
  if (ctx.db.doc<{ id: string }>('account', 'bot')?.id === me) return true
  let failed = 0
  const step: Step = async (name, job) => { try { await job() } catch (e) { if (!final(e)) failed++; console.error('[account]', name, (e as Error).message) } }
  for (const g of ctx.client.guilds.cache.values()) {
    if (!g.available) { failed++; continue }
    if (ctx.db.doc('placed', `${g.id}:tickets`)) await step('tickets', () => publishTickets(ctx, g, null))
    if (ctx.db.doc('placed', `${g.id}:verify`)) await step('verify', () => publishVerify(ctx, g, null))
    for (const p of ctx.db.list<Panel>('panel', g.id)) if (p.message) await step(`panel ${p.name}`, () => publish(ctx, g, p.id))
    await renewTickets(ctx, g, step); await refreshGiveaways(ctx, g, step); await refreshSuggestions(ctx, g, step)
    for (const s of ctx.db.list<Sticky>('sticky', g.id)) if (s.enabled && s.message) pokeSticky(ctx, g, s.id, true)
  }
  if (!failed) for (const g of ctx.client.guilds.cache.values()) lost(ctx, g.id)
  if (!failed) ctx.db.put('account', 'bot', '', { id: me })
  return !failed
}
/** Messages from the editor belong to the old account's webhook and only their buttons are known here. So the log says which ones to send again. */
function lost(ctx: Ctx, guild: string) {
  const sticky = new Set(ctx.db.list<Sticky>('sticky', guild).map(s => s.message)), l = ctx.db.list<{ channel?: string; until?: number }>('actions', guild).filter(x => !x.until && !sticky.has(x.id))
  if (!l.length || !ctx.db.doc('account', 'bot')) return
  ctx.db.event(guild, 'server', `The bot has a new account. The buttons and menus of ${l.length === 1 ? 'one message' : `${l.length} messages`} from the editor no longer work, please send them again.`, { data: { fields: l.slice(0, 20).map((x, n) => [`Message ${n + 1}`, x.channel ? `<#${x.channel}> · [Open](https://discord.com/channels/${guild}/${x.channel}/${x.id})` : x.id]), files: [] } })
}
