import type { Guild, GuildMember } from 'discord.js'
import { type Ctx, every, on } from '../ctx.ts'

const DAY = 864e5
/** A dead connection is noticed only after a while. Joins from that time must still count as missed. */
const DOUBT = 12e4
const seenAt = (ctx: Ctx, g: Guild) => ctx.db.doc<{ at: number }>('seen', g.id)?.at ?? 0
export const markSeen = (ctx: Ctx, g: Guild, at = Date.now() - DOUBT) => { if (at > seenAt(ctx, g)) ctx.db.put('seen', g.id, g.id, { at }) }

/** Keeps track of who has been checked and greeted, so that nobody who joins during an outage is left out or handled twice. */
export class Arrivals {
  /** Servers whose missed joins are done. Only for these the bot may claim to have seen everything. */
  #synced = new Set<string>()
  #loaded = new Set<string>()
  #busy = new Set<string>()
  #handled = new Map<string, number>()
  #before: Set<string> | null = null
  constructor(private ctx: Ctx) {}
  async load(g: Guild) { if (!g.available) return; try { await g.members.fetch(); this.#loaded.add(g.id) } catch (e) { console.error('[members]', g.name, (e as Error).message) } }
  /** Oldest first. They still need their checks, roles and greeting. */
  missed(g: Guild, now = Date.now()): GuildMember[] {
    const seen = seenAt(this.ctx, g)
    if (!seen) return [] // the very first start greets nobody
    const from = Math.max(seen, now - DAY)
    return [...g.members.cache.values()].filter(m => (m.joinedTimestamp ?? 0) > from && m.id !== this.ctx.client.user.id && this.#handled.get(`${g.id}:${m.id}`) !== m.joinedTimestamp).sort((a, b) => a.joinedTimestamp! - b.joinedTimestamp!)
  }
  async sync(g: Guild) {
    if (!g.available || this.#synced.has(g.id) || this.#before || this.#busy.has(g.id)) return
    this.#busy.add(g.id)
    try {
      if (!this.#loaded.has(g.id)) await this.load(g)
      if (!this.#loaded.has(g.id) || this.#before) return
      for (const m of this.missed(g)) this.ctx.client.emit('guildMemberAdd', m)
      this.#synced.add(g.id); markSeen(this.ctx, g)
    } finally { this.#busy.delete(g.id) }
  }
  offline() { this.#before ??= new Set(this.#synced); this.#synced.clear(); this.#loaded.clear() }
  /** Discord delivers everything that happened in between. */
  resumed() { if (this.#before) { this.#synced = this.#before; this.#before = null } }
  async fresh() { this.#before = null; await this.tick() }
  async tick() { for (const g of this.ctx.client.guilds.cache.values()) if (this.#synced.has(g.id) && g.available) markSeen(this.ctx, g); else await this.sync(g) }
  note(m: GuildMember) {
    if (this.#handled.size > 5000) this.#handled.clear()
    this.#handled.set(`${m.guild.id}:${m.id}`, m.joinedTimestamp ?? 0)
    if (this.#synced.has(m.guild.id)) markSeen(this.ctx, m.guild, m.joinedTimestamp ?? Date.now())
  }
  watch() {
    const { ctx } = this
    on(ctx, 'guildMemberAdd', m => this.note(m))
    on(ctx, 'shardReconnecting', () => this.offline()); on(ctx, 'shardResume', () => this.resumed()); on(ctx, 'shardReady', () => this.fresh())
    on(ctx, 'guildUnavailable', g => { this.#synced.delete(g.id); this.#loaded.delete(g.id) }); on(ctx, 'guildAvailable', g => this.sync(g))
    every(60_000, () => this.tick())
  }
}
