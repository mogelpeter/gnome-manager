import { ApplicationCommandOptionType as O, type Guild, type GuildMember, MessageFlags, type PartialGuildMember } from 'discord.js'
import { type Ctx, type Module, on } from '../ctx.ts'
import { card } from '../lib/reply.ts'

export interface Invited { user: string; name: string; inviter: string | null; code: string; at: number; left: number | null }
type Uses = Record<string, { uses: number; inviter: string | null; max: number }>
/** Which invite was used. Null when it cannot be said for sure. `gone` are invites that disappeared just now, which is what a used up one does. */
export function usedInvite(before: Uses, now: Uses, gone: Set<string>): string | null {
  const up = Object.keys(now).filter(c => now[c]!.uses > (before[c]?.uses ?? 0))
  const spent = Object.keys(before).filter(c => !now[c] && before[c]!.max > 0 && before[c]!.uses === before[c]!.max - 1 && gone.has(c))
  return up.length + spent.length === 1 ? (up[0] ?? spent[0]!) : null
}
const queue = new Map<string, { n: number; p: Promise<unknown> }>(), gone = new Map<string, Set<string>>(), answers = new WeakMap<GuildMember, Promise<Invited | null>>()
const read = async (g: Guild): Promise<Uses> => {
  const all: Uses = Object.fromEntries((await g.invites.fetch({ cache: false })).map(i => [i.code, { uses: i.uses ?? 0, inviter: i.inviterId, max: i.maxUses ?? 0 }]))
  if (g.features.includes('VANITY_URL')) { const v = await g.fetchVanityData().catch(() => null); if (v?.code) all[v.code] = { uses: v.uses, inviter: null, max: 0 } }
  return all
}
const known = (ctx: Ctx, g: Guild) => ctx.db.doc<{ uses: Uses }>('invite_uses', g.id)?.uses
const keep = (ctx: Ctx, g: Guild, uses: Uses) => ctx.db.put('invite_uses', g.id, g.id, { uses })
async function find(ctx: Ctx, m: GuildMember): Promise<Invited | null> {
  const g = m.guild, before = known(ctx, g), now = await read(g)
  const code = before ? usedInvite(before, now, gone.get(g.id) ?? new Set()) : null
  if (!code || !before) { keep(ctx, g, now); return null }
  const inviter = (now[code] ?? before[code])!.inviter
  // One use only: when several people came at once, the next one still finds the rest of the difference.
  keep(ctx, g, now[code] ? { ...now, [code]: { ...now[code]!, uses: (before[code]?.uses ?? 0) + 1 } } : now)
  gone.get(g.id)?.delete(code)
  const d: Invited = { user: m.id, name: m.user.username, inviter, code, at: Date.now(), left: null }
  ctx.db.put('invited', `${g.id}:${m.id}`, g.id, d)
  return d
}
/** Who invited this person. Asked by several modules, answered once. One join after the other, or two at the same time could not be told apart. */
export function invitedBy(ctx: Ctx, m: GuildMember): Promise<Invited | null> {
  const old = answers.get(m)
  if (old) return old
  const g = m.guild, q = queue.get(g.id) ?? { n: 0, p: Promise.resolve() }
  // During a raid the answer is not worth one request per person.
  if (m.user.bot || q.n >= 10) return Promise.resolve(null)
  q.n++
  const p = q.p.then(() => find(ctx, m)).catch(e => { if (e.code !== 50013) console.error('[invites]', e.message); return null }).finally(() => { q.n-- })
  q.p = p; queue.set(g.id, q); answers.set(m, p)
  return p
}
export function inviters(ctx: Ctx, g: Guild) {
  const by = new Map<string, { joined: number; left: number }>()
  for (const x of ctx.db.list<Invited>('invited', g.id)) if (x.inviter && x.inviter !== x.user) { const r = by.get(x.inviter) ?? { joined: 0, left: 0 }; r.joined++; if (x.left) r.left++; by.set(x.inviter, r) }
  return [...by].map(([user, r]) => ({ user, ...r, stayed: r.joined - r.left })).sort((a, b) => b.stayed - a.stayed || b.joined - a.joined)
}

export const invites: Module = {
  commands: [{ data: { name: 'invites', description: 'Show who invited the most people', contexts: [0], options: [{ name: 'user', description: 'Only this person', type: O.User }] }, async run(i, ctx) {
    const all = inviters(ctx, i.guild), u = i.options.getUser('user')
    const line = (r: { stayed: number; left: number }) => `**${r.stayed}** invited${r.left ? `, ${r.left} more left again` : ''}`
    if (u) { const r = all.find(x => x.user === u.id), me = ctx.db.doc<Invited>('invited', `${i.guildId}:${u.id}`); return i.reply({ ...card(`<@${u.id}>: ${r ? line(r) : 'nobody invited yet'}.${me?.inviter ? ` Came through <@${me.inviter}>.` : ''}`), flags: MessageFlags.Ephemeral }) }
    await i.reply({ embeds: [{ color: 0x3fb68b, title: 'Invites', description: all.slice(0, 10).map((r, n) => `**${n + 1}.** <@${r.user}> · ${line(r)}`).join('\n') || 'Nobody has been invited since the bot started counting.' }], flags: all.length ? undefined : MessageFlags.Ephemeral })
  } }],
  init(ctx) {
    on(ctx, 'guildMemberAdd', m => invitedBy(ctx, m))
    on(ctx, 'guildMemberRemove', (m: GuildMember | PartialGuildMember) => { ctx.db.patch('invited', `${m.guild.id}:${m.id}`, { left: Date.now() }) })
    on(ctx, 'inviteCreate', i => { const g = ctx.client.guilds.cache.get(i.guild?.id ?? ''), u = g && known(ctx, g); if (u) keep(ctx, g, { ...u, [i.code]: { uses: i.uses ?? 0, inviter: i.inviterId, max: i.maxUses ?? 0 } }) })
    on(ctx, 'inviteDelete', i => { const id = i.guild?.id ?? '', s = gone.get(id) ?? new Set(); gone.set(id, s.add(i.code)); setTimeout(() => s.delete(i.code), 15_000).unref?.() })
    // The first look. Later starts keep the old numbers, so that joins from the time without the bot can still be explained.
    void (async () => { for (const g of ctx.client.guilds.cache.values()) if (!known(ctx, g)) await read(g).then(u => keep(ctx, g, u), e => console.error('[invites]', g.name, e.message)) })()
  },
}
