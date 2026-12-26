import { randomInt } from 'node:crypto'
import { ActionRowBuilder, ApplicationCommandOptionType as O, ButtonBuilder, ButtonStyle, type Guild, type GuildMember, MessageFlags, PermissionFlagsBits as P } from 'discord.js'
import { type Ctx, every, type GuildCommand, type Module, on, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { assertRole, parseEmoji, quarantined } from '../lib/guild.ts'
import { final, foreign, gone, type Step } from '../lib/placed.ts'
import { clip, parseDuration } from '../lib/text.ts'
import { levelOf } from './levels.ts'
import { log } from './logs.ts'
import { card } from '../lib/reply.ts'

export interface Winner { user: string; claimed: boolean; until: number | null }
export interface GiveawayInput {
  channel: string; prize: string; text: string; image: string; color: number; emoji: string; winners: number; start: number; end: number; host: string | null; pingRole: string | null; winnerRole: string | null
  /** The first people to press win at once. */
  drop: boolean
  roles: string[]; rolesMode: 'any' | 'all'; blockedRoles: string[]; level: number; messages: number; accountDays: number; memberDays: number
  bonus: { role: string; entries: number }[]
  /** Hours a winner has to press the button before someone else is drawn. 0 = no need to claim. */
  claimHours: number
  /** Starts again this many days after the last start. 0 = once. */
  repeatDays: number
}
export interface Giveaway extends GiveawayInput { status: 'scheduled' | 'running' | 'paused' | 'ended'; message: string | null; left: number | null; won: Winner[]; /** Everyone who was ever drawn, so that a new draw takes someone else. */ past: string[]; announced: boolean; /** Drawn later, but not told yet. */ news?: { users: string[]; text: string } | null; /** Planned time from start to end. Ending early must not shorten the next one. */ length?: number; entries: number; error: string | null; created: number }
type Full = Giveaway & { id: string }
const KIND = 'giveaway'
export const EMPTY: Omit<GiveawayInput, 'channel' | 'prize' | 'start' | 'end'> = { text: '', image: '', color: 0x58c08a, emoji: '🎉', winners: 1, host: null, pingRole: null, winnerRole: null, drop: false, roles: [], rolesMode: 'any', blockedRoles: [], level: 0, messages: 0, accountDays: 0, memberDays: 0, bonus: [], claimHours: 0, repeatDays: 0 }

export const get = (ctx: Ctx, g: Guild, id: string): Full => { const d = ctx.db.list<Giveaway>(KIND, g.id).find(x => x.id === id); if (!d) throw new UserError('This giveaway no longer exists.'); return d }
const live = (ctx: Ctx, g: Guild) => ctx.bus.emit('live', { type: 'giveaways', guild: g.id })
const patch = (ctx: Ctx, g: Guild, id: string, p: Partial<Giveaway>) => { ctx.db.patch(KIND, id, p); live(ctx, g) }
const count = (ctx: Ctx, id: string) => ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM entries WHERE giveaway=?', id)!.n
export const entrants = (ctx: Ctx, id: string) => ctx.db.all<{ user: string; at: number }>('SELECT user,at FROM entries WHERE giveaway=? ORDER BY at', id)
const s10 = (t: number, f = 'R') => `<t:${Math.floor(t / 1000)}:${f}>`

/** One thing at a time per giveaway: the timer, a command and the panel may all want to end it at once. */
const queue = new Map<string, Promise<unknown>>()
function inTurn<T>(id: string, job: () => Promise<T>): Promise<T> {
  const p = (queue.get(id) ?? Promise.resolve()).then(job, job), tail = p.then(() => {}, () => {})
  queue.set(id, tail); void tail.then(() => { if (queue.get(id) === tail) queue.delete(id) })
  return p
}

// ---------- who may take part ----------
/** Why this person may not take part, or null. */
export function refusal(ctx: Ctx, d: Giveaway, m: GuildMember, now = Date.now()): string | null {
  const s = ctx.settings.get(m.guild.id, 'giveaways'), has = (r: string) => m.roles.cache.has(r)
  if (m.user.bot) return 'Bots cannot take part.'
  if (quarantined(ctx, m.guild.id, m.id)) return 'You are in quarantine.'
  if ([...s.blockedRoles, ...d.blockedRoles].some(has)) return 'One of your roles is excluded from this giveaway.'
  if (s.bypassRoles.some(has)) return null
  if (d.roles.length && !(d.rolesMode === 'all' ? d.roles.every(has) : d.roles.some(has))) return `You need ${d.rolesMode === 'all' ? 'all of these roles' : 'one of these roles'}: ${d.roles.map(r => `<@&${r}>`).join(' ')}`
  const l = d.level || d.messages ? ctx.db.get<{ xp: number; messages: number }>('SELECT xp,messages FROM levels WHERE guild=? AND user=?', m.guild.id, m.id) : null
  if (d.level && levelOf(l?.xp ?? 0).level < d.level) return `You need level ${d.level}. You are at level ${levelOf(l?.xp ?? 0).level}.`
  if (d.messages && (l?.messages ?? 0) < d.messages) return `You need ${d.messages} counted messages. You have ${l?.messages ?? 0}.`
  if (d.accountDays && now - m.user.createdTimestamp < d.accountDays * 864e5) return `Your Discord account must be at least ${d.accountDays} days old.`
  if (d.memberDays && now - (m.joinedTimestamp ?? now) < d.memberDays * 864e5) return `You must have been on this server for at least ${d.memberDays} days.`
  return null
}
export const weight = (d: Pick<Giveaway, 'bonus'>, roles: { has(r: string): boolean }) => 1 + d.bonus.filter(b => roles.has(b.role)).reduce((n, b) => n + b.entries, 0)
/** Takes one entry out of the list. Everyone's chance is their share of all entries. */
export function pick<T extends { weight: number }>(pool: T[], random: (max: number) => number = max => randomInt(max)): T | undefined {
  const total = pool.reduce((n, x) => n + x.weight, 0)
  if (!total) return
  let at = random(total)
  const n = pool.findIndex(x => (at -= x.weight) < 0)
  return pool.splice(n, 1)[0]
}
/** Draws people who are still here and still meet the rules. */
async function draw(ctx: Ctx, g: Guild, d: Full, n: number, not: Set<string>): Promise<string[]> {
  const pool = entrants(ctx, d.id).filter(e => !not.has(e.user)).map(e => ({ user: e.user, weight: weight(d, g.members.cache.get(e.user)?.roles.cache ?? new Map()) })), out: string[] = []
  while (out.length < n && pool.length) {
    const p = pick(pool)!, m = await g.members.fetch(p.user).catch(e => { if ([10007, 10013].includes(e.code)) return null; throw e })
    if (m && !refusal(ctx, d, m)) out.push(p.user)
  }
  return out
}

// ---------- the message ----------
function rules(d: Giveaway): string[] {
  return [
    ...(d.roles.length ? [`${d.rolesMode === 'all' ? 'All of' : d.roles.length > 1 ? 'One of' : 'Role'} ${d.roles.map(r => `<@&${r}>`).join(' ')}`] : []),
    ...(d.level ? [`Level ${d.level} or higher`] : []), ...(d.messages ? [`${d.messages} messages written`] : []), ...(d.accountDays ? [`Discord account older than ${d.accountDays} days`] : []), ...(d.memberDays ? [`Member for ${d.memberDays} days`] : []),
    ...(d.blockedRoles.length ? [`Not for ${d.blockedRoles.map(r => `<@&${r}>`).join(' ')}`] : []),
  ]
}
export function render(d: Full, entries: number) {
  const over = d.status === 'ended', people = `${d.winners} ${d.winners === 1 ? 'winner' : 'winners'}`
  const lines = [
    d.text, d.text ? '' : null,
    over ? `Ended ${s10(d.end)}` : d.status === 'paused' ? '**Paused.** The time left is kept.' : d.drop ? `**The first ${d.winners === 1 ? 'person' : `${d.winners} people`} to press the button win.** Ends ${s10(d.end)}` : `Ends ${s10(d.end)} (${s10(d.end, 'f')})`,
    d.host ? `Hosted by <@${d.host}>` : null,
    over ? `Winners: ${d.won.map(w => `<@${w.user}>`).join(' ') || 'nobody'}` : people,
  ].filter(x => x !== null)
  const r = rules(d)
  const fields = over ? [] : [...(r.length ? [{ name: 'Who can take part', value: clip(r.map(x => `• ${x}`).join('\n'), 1024) }] : []), ...(d.bonus.length ? [{ name: 'Extra entries', value: clip(d.bonus.map(b => `• <@&${b.role}> +${b.entries}`).join('\n'), 1024) }] : [])]
  const enter = new ButtonBuilder().setCustomId(`gw:enter:${d.id}`).setLabel(d.drop ? 'Grab it' : entries ? `Take part (${entries})` : 'Take part').setStyle(ButtonStyle.Success).setDisabled(d.status !== 'running')
  if (d.emoji) enter.setEmoji(parseEmoji(d.emoji))
  const claim = over && d.won.some(w => !w.claimed)
  return {
    content: '', allowedMentions: { parse: [] as [] },
    embeds: [{ title: clip(d.prize, 256), description: clip(lines.join('\n'), 4000), color: over ? 0x5c5f66 : d.color, fields, ...(d.image && { image: { url: d.image } }), footer: { text: over ? `${entries} took part` : 'Good luck!' } }],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(...(over ? (claim ? [new ButtonBuilder().setCustomId(`gw:claim:${d.id}`).setLabel('Claim the prize').setEmoji('🎁').setStyle(ButtonStyle.Success)] : []) : [enter]), new ButtonBuilder().setCustomId(`gw:who:${d.id}`).setLabel('Participants').setStyle(ButtonStyle.Secondary)).toJSON()],
  }
}
const dirty = new Set<string>()
/** Brings the message up to date. After a change of the bot account it is sent again. */
async function refresh(ctx: Ctx, g: Guild, id: string) {
  const d = ctx.db.doc<Giveaway>(KIND, id)
  if (!d?.message) return
  const ch = g.channels.cache.get(d.channel), body = render({ ...d, id }, count(ctx, id))
  if (!ch?.isTextBased()) return
  try { await ch.messages.edit(d.message, body) } catch (e) {
    if (!foreign(e)) { if (!gone(e)) throw e; return }
    // The new address is stored before the old message goes, or its deletion would cancel the giveaway.
    ctx.db.patch(KIND, id, { message: (await ch.send(body)).id })
    await ch.messages.delete(d.message).catch(err => console.error('[giveaway]', err.message))
  }
}
/** Every open giveaway message, for the first start with another bot account. */
export async function refreshGiveaways(ctx: Ctx, g: Guild, step: Step) { for (const d of ctx.db.list<Giveaway>(KIND, g.id)) if (d.message && (d.status !== 'ended' || d.won.some(w => !w.claimed))) await step(`giveaway ${d.id}`, () => inTurn(d.id, () => refresh(ctx, g, d.id))) }

// ---------- life of a giveaway ----------
export function check(g: Guild, b: GiveawayInput) {
  const ch = g.channels.cache.get(b.channel)
  if (!ch?.isTextBased()) throw new UserError('Choose a text channel.')
  if (b.end <= b.start) throw new UserError('The end must be after the start.')
  if (b.winnerRole) assertRole(g, b.winnerRole)
  if (b.repeatDays && b.repeatDays * 864e5 < b.end - b.start) throw new UserError('A repeated giveaway must be over before the next one starts. Choose more days or a shorter time.')
}
export async function create(ctx: Ctx, g: Guild, b: GiveawayInput): Promise<string> {
  check(g, b)
  if (b.end <= Date.now()) throw new UserError('The end must be in the future.')
  const id = newId()
  ctx.db.put(KIND, id, g.id, { ...b, length: b.end - b.start, status: 'scheduled', message: null, left: null, won: [], past: [], announced: false, entries: 0, error: null, created: Date.now() } satisfies Giveaway)
  if (b.start <= Date.now()) try { await inTurn(id, () => open(ctx, g, id)) } catch (e) { ctx.db.del(KIND, id); throw e }
  live(ctx, g)
  return id
}
async function open(ctx: Ctx, g: Guild, id: string) {
  const d = ctx.db.doc<Giveaway>(KIND, id), now = Date.now()
  if (d?.status !== 'scheduled') return
  // Started late because the bot was off: people still get the whole time.
  const next: Full = { ...d, id, status: 'running', start: now, end: now - d.start > 6e4 ? now + (d.end - d.start) : d.end }
  const ch = g.channels.cache.get(d.channel)
  if (!ch?.isTextBased()) throw new UserError('The channel of this giveaway no longer exists.')
  const body = render(next, 0), ping = d.pingRole ? (d.pingRole === g.id ? '@everyone' : `<@&${d.pingRole}>`) : ''
  const m = await ch.send({ ...body, content: ping, allowedMentions: ping === '@everyone' ? { parse: ['everyone'] } : { roles: d.pingRole ? [d.pingRole] : [] } })
  patch(ctx, g, id, { status: 'running', start: next.start, end: next.end, message: m.id, error: null })
  await log(ctx, g, 'server', 'Giveaway started', `**${clip(d.prize, 200)}** in <#${d.channel}>`, [], { type: 'giveaway', channel: d.channel, user: d.host })
}
/** The time to claim starts once the person has been told. */
const winner = (d: Giveaway, user: string): Winner => ({ user, claimed: !d.claimHours, until: null })
async function finish(ctx: Ctx, g: Guild, id: string, early = false) {
  let d = ctx.db.doc<Giveaway>(KIND, id)
  if (!d || (d.status !== 'running' && !(early && d.status === 'paused'))) return
  if (!early && d.end > Date.now()) return
  const planned = d.length ?? d.end - d.start
  // From here on nobody can enter, and a draw that fails half way is repeated by the timer.
  if (d.end > Date.now() || d.status === 'paused') { d = { ...d, status: 'running', end: Date.now() - 1, left: null }; patch(ctx, g, id, { status: 'running', end: d.end, left: null }) }
  const full = { ...d, id }, first = d.won.map(w => w.user), rest = d.drop ? first : await draw(ctx, g, full, d.winners, new Set())
  // Stored before anyone is told: after a crash the same people win.
  patch(ctx, g, id, { status: 'ended', won: rest.map(u => winner(full, u)), past: rest, entries: count(ctx, id) })
  if (d.repeatDays) {
    const step = d.repeatDays * 864e5, length = planned
    let start = d.start + step; if (start < Date.now()) start = Date.now()
    const { status: _s, message: _m, left: _l, won: _w, past: _p, announced: _a, entries: _e, error: _r, created: _c, news: _n, length: _x, ...input } = d
    ctx.db.put(KIND, newId(), g.id, { ...input, start, end: start + Math.max(length, 6e4), length, status: 'scheduled', message: null, left: null, won: [], past: [], announced: false, entries: 0, error: null, created: Date.now() } satisfies Giveaway)
    ctx.db.patch(KIND, id, { repeatDays: 0 })
  }
  await announce(ctx, g, id)
}
/** Tells everyone. Repeated by the timer until it worked, unless the channel is gone for good. */
async function announce(ctx: Ctx, g: Guild, id: string) {
  const d = ctx.db.doc<Giveaway>(KIND, id)
  if (!d || d.status !== 'ended' || d.announced) return
  await refresh(ctx, g, id).catch(e => console.error('[giveaway]', e.message))
  await tell(ctx, g, { ...d, id }, d.won.map(w => w.user), d.won.length ? '' : `Nobody won **${clip(d.prize, 200)}**, because nobody took part or met the requirements.`)
  patch(ctx, g, id, { announced: true })
  await log(ctx, g, 'server', 'Giveaway ended', `**${clip(d.prize, 200)}** in <#${d.channel}>`, [['Winners', d.won.map(w => `<@${w.user}>`).join(' ') || 'nobody'], ['Took part', String(d.entries)]], { type: 'giveaway', channel: d.channel, user: d.host })
}
async function tell(ctx: Ctx, g: Guild, d: Full, users: string[], text = '') {
  const ch = g.channels.cache.get(d.channel), link = `https://discord.com/channels/${g.id}/${d.channel}/${d.message}`
  if (!ch?.isTextBased()) return
  const until = d.claimHours ? ` Press **Claim the prize** ${s10(Date.now() + d.claimHours * 36e5)} at the latest, or someone else is drawn.` : ''
  try {
    await ch.send({ ...card(text || `🎉 Congratulations ${users.map(u => `<@${u}>`).join(' ')}! You won **${clip(d.prize, 200)}**.${until}`, users.length ? 'good' : 'info', { users }), ...(d.message && { reply: { messageReference: d.message, failIfNotExists: false } }), ...(users.length && d.claimHours && { components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`gw:claim:${d.id}`).setLabel('Claim the prize').setEmoji('🎁').setStyle(ButtonStyle.Success)).toJSON()] }) })
  } catch (e) { if (!final(e)) throw e; ctx.db.patch(KIND, d.id, { error: `The winners could not be announced: ${(e as Error).message}` }) }
  const cur = ctx.db.doc<Giveaway>(KIND, d.id)
  if (d.claimHours && cur) ctx.db.patch(KIND, d.id, { won: cur.won.map(w => users.includes(w.user) && !w.claimed ? { ...w, until: Date.now() + d.claimHours * 36e5 } : w) })
  for (const u of users) {
    if (ctx.settings.get(g.id, 'giveaways').dmWinners) await ctx.client.users.send(u, card(`🎉 You won **${clip(d.prize, 200)}** on **${g.name}**!${until}\n[Open the giveaway](${link})`, 'good')).catch(() => {})
    if (!d.claimHours) await reward(ctx, g, d, u)
  }
}
async function reward(ctx: Ctx, g: Guild, d: Giveaway, user: string) {
  if (!d.winnerRole || !g.roles.cache.get(d.winnerRole)?.editable || quarantined(ctx, g.id, user)) return
  await g.members.fetch(user).then(m => m.roles.add(d.winnerRole!, `Won: ${clip(d.prize, 200)}`)).catch(e => console.error('[giveaway role]', e.message))
}
/** Kept until it was sent, or a new winner would lose the prize without knowing about it. */
async function deliver(ctx: Ctx, g: Guild, id: string) {
  const d = ctx.db.doc<Giveaway>(KIND, id)
  if (!d?.news) return
  await tell(ctx, g, { ...d, id }, d.news.users, `${d.news.text}${d.news.users.length && d.claimHours ? ` Press **Claim the prize** ${s10(Date.now() + d.claimHours * 36e5)} at the latest.` : ''}`)
  patch(ctx, g, id, { news: null })
}
/** Draws again: for the people given, or for all winners. */
async function again(ctx: Ctx, g: Guild, id: string, out: string[] | null, why = '') {
  await deliver(ctx, g, id)
  const d = get(ctx, g, id)
  if (d.status !== 'ended') throw new UserError('This giveaway is still running.')
  const lose = d.won.filter(w => !out || out.includes(w.user)), n = out ? lose.length : d.winners
  if (!n) throw new UserError('This person is not a winner.')
  const fresh = await draw(ctx, g, d, n, new Set([...d.past, ...d.won.map(w => w.user)]))
  if (!fresh.length && !why) throw new UserError('Nobody else who took part can win.')
  patch(ctx, g, id, { won: [...d.won.filter(w => !lose.includes(w)), ...fresh.map(u => winner(d, u))], past: [...d.past, ...fresh], news: { users: fresh, text: `${why}${fresh.length ? `🎉 New ${fresh.length === 1 ? 'winner' : 'winners'} of **${clip(d.prize, 200)}**: ${fresh.map(u => `<@${u}>`).join(' ')}!` : `Nobody else can win **${clip(d.prize, 200)}**.`}` } })
  for (const w of lose) if (d.winnerRole && w.claimed) await g.members.fetch(w.user).then(m => m.roles.remove(d.winnerRole!, 'Drawn again')).catch(() => {})
  await refresh(ctx, g, id).catch(e => console.error('[giveaway]', e.message))
  await deliver(ctx, g, id)
  return fresh
}
export const endNow = (ctx: Ctx, g: Guild, id: string) => inTurn(id, async () => { const d = get(ctx, g, id); if (d.status === 'scheduled') throw new UserError('This giveaway has not started yet.'); if (d.status === 'ended') throw new UserError('This giveaway is already over.'); await finish(ctx, g, id, true) })
export const startNow = (ctx: Ctx, g: Guild, id: string) => inTurn(id, async () => { const d = get(ctx, g, id), now = Date.now(); if (d.status !== 'scheduled') throw new UserError('This giveaway has already started.'); ctx.db.patch(KIND, id, { start: now, end: now + (d.end - d.start) }); await open(ctx, g, id) })
export const reroll = (ctx: Ctx, g: Guild, id: string, user: string | null = null) => inTurn(id, () => again(ctx, g, id, user ? [user] : null))
export const pause = (ctx: Ctx, g: Guild, id: string, on: boolean) => inTurn(id, async () => {
  const d = get(ctx, g, id)
  if (d.status !== (on ? 'running' : 'paused')) throw new UserError(on ? 'Only a running giveaway can be paused.' : 'This giveaway is not paused.')
  patch(ctx, g, id, on ? { status: 'paused', left: Math.max(1000, d.end - Date.now()) } : { status: 'running', end: Date.now() + d.left!, left: null })
  await refresh(ctx, g, id)
})
export const edit = (ctx: Ctx, g: Guild, id: string, b: GiveawayInput) => inTurn(id, async () => {
  const d = get(ctx, g, id)
  if (d.status === 'ended') throw new UserError('This giveaway is over and can no longer be changed.')
  if (d.status !== 'scheduled') b = { ...b, channel: d.channel, start: d.start, drop: d.drop }
  if (d.status === 'paused') b.end = d.end
  check(g, b)
  if (d.status !== 'paused' && b.end <= Date.now()) throw new UserError('The end must be in the future. To stop it now, use “End now”.')
  patch(ctx, g, id, { ...b, length: b.end - b.start, error: null }); await refresh(ctx, g, id)
})
export const remove = (ctx: Ctx, g: Guild, id: string) => inTurn(id, async () => {
  const d = get(ctx, g, id)
  // The document goes first, so that the deleted message is not taken for a decision made in Discord.
  ctx.db.del(KIND, id); ctx.db.run('DELETE FROM entries WHERE giveaway=?', id); live(ctx, g)
  const ch = g.channels.cache.get(d.channel)
  if (d.message && ch?.isTextBased()) await ch.messages.delete(d.message).catch(e => { if (!gone(e)) throw e })
})
/** The timer behind everything: starts, ends, late announcements and prizes nobody claimed. */
export async function tick(ctx: Ctx, now = Date.now()) {
  for (const g of ctx.client.guilds.cache.values()) {
    if (!g.available) continue
    for (const d of ctx.db.list<Giveaway>(KIND, g.id)) {
      const late = d.won.filter(w => !w.claimed && w.until && w.until < now).map(w => w.user)
      const job = d.status === 'scheduled' && d.start <= now && !d.error ? () => open(ctx, g, d.id) : d.status === 'running' && (d.end <= now || (d.drop && d.won.length >= d.winners)) ? () => finish(ctx, g, d.id, d.drop) : d.status === 'ended' && !d.announced ? () => announce(ctx, g, d.id) : d.news ? () => deliver(ctx, g, d.id)
        : d.status === 'ended' && late.length ? async () => { const cur = get(ctx, g, d.id), l = cur.won.filter(w => !w.claimed && late.includes(w.user)).map(w => w.user); if (l.length) await again(ctx, g, d.id, l, `${l.map(u => `<@${u}>`).join(' ')} did not claim the prize in time. `) } : null
      if (job) await inTurn(d.id, job).catch(e => { console.error('[giveaway]', d.id, e.message); if (d.status === 'scheduled' && final(e)) patch(ctx, g, d.id, { error: `Could not be started: ${e.message}` }) })
      else if (dirty.delete(d.id) && d.status === 'running') await inTurn(d.id, () => refresh(ctx, g, d.id)).catch(e => console.error('[giveaway]', e.message))
    }
  }
}

// ---------- commands ----------
/** The giveaway meant by a link, a message id, or simply the latest in this channel. */
function meant(ctx: Ctx, i: GuildCommand, ok: (d: Full) => boolean): Full {
  const raw = i.options.getString('message')?.trim(), id = raw && /(\d{15,22})\/?$/.exec(raw)?.[1], all = ctx.db.list<Giveaway>(KIND, i.guildId)
  const hit = raw ? all.find(d => d.message === id) : all.filter(d => d.channel === i.channelId && d.message && ok(d)).sort((a, b) => b.start - a.start)[0]
  if (!hit) throw new UserError(raw ? 'There is no giveaway with this message.' : 'There is no such giveaway in this channel. Give the link to its message.')
  return hit
}
const which = { name: 'message', description: 'Link to the giveaway message, empty = the latest in this channel', type: O.String as const }
const sub = (name: string, description: string, options: any[] = [which]) => ({ type: O.Subcommand as const, name, description, options })
export const giveaways: Module = {
  commands: [{
    data: { name: 'giveaway', description: 'Start and manage giveaways', contexts: [0], default_member_permissions: String(P.ManageGuild), options: [
      sub('start', 'Start a giveaway in this channel. The panel offers many more options', [{ name: 'duration', description: 'e.g. 30m, 12h, 7d', type: O.String, required: true }, { name: 'prize', description: 'What can be won?', type: O.String, required: true, max_length: 200 }, { name: 'winners', description: 'How many, 1 if empty', type: O.Integer, min_value: 1, max_value: 50 }, { name: 'role', description: 'Only for people with this role', type: O.Role }, { name: 'drop', description: 'The first to press the button win', type: O.Boolean }]),
      sub('end', 'End now and draw the winners'), sub('reroll', 'Draw new winners', [which, { name: 'user', description: 'Replace only this winner', type: O.User }]), sub('pause', 'Stop the clock for now'), sub('resume', 'Continue after a pause'), sub('delete', 'Delete without winners'), sub('list', 'Show all open giveaways', []),
    ] },
    async run(i, ctx) {
      const s = i.options.getSubcommand(), g = i.guild
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      if (s === 'start') {
        const ms = parseDuration(i.options.getString('duration', true)), role = i.options.getRole('role')
        if (!ms || ms < 1e4) throw new UserError('Please give the duration like this: 30m, 12h, 7d')
        const now = Date.now()
        await create(ctx, g, { ...EMPTY, channel: i.channelId, prize: i.options.getString('prize', true), winners: i.options.getInteger('winners') ?? 1, drop: i.options.getBoolean('drop') ?? false, roles: role && role.id !== g.id ? [role.id] : [], host: i.user.id, start: now, end: now + ms })
        return i.editReply(card('The giveaway is running.', 'good'))
      }
      if (s === 'list') { const l = ctx.db.list<Giveaway>(KIND, g.id).filter(d => d.status !== 'ended'); return i.editReply(card(l.map(d => `**${clip(d.prize, 80)}** in <#${d.channel}>, ${d.status === 'scheduled' ? `starts ${s10(d.start)}` : d.status === 'paused' ? 'paused' : `ends ${s10(d.end)}`}, ${count(ctx, d.id)} entries`).join('\n') || 'No open giveaways.', 'info', {}, { title: 'Open giveaways' })) }
      const d = meant(ctx, i, x => s === 'delete' || (s === 'reroll' ? x.status === 'ended' : s === 'pause' ? x.status === 'running' : s === 'resume' ? x.status === 'paused' : x.status === 'running' || x.status === 'paused'))
      if (s === 'end') await endNow(ctx, g, d.id); else if (s === 'reroll') await reroll(ctx, g, d.id, i.options.getUser('user')?.id ?? null); else if (s === 'delete') await remove(ctx, g, d.id); else await pause(ctx, g, d.id, s === 'pause')
      await i.editReply(card(`Done: **${clip(d.prize, 200)}**`, 'good'))
    },
  }],
  components: {
    async gw(i, [action, id], ctx) {
      const d = ctx.db.doc<Giveaway>(KIND, id!), key = [id!, i.user.id] as const
      if (!d) throw new UserError('This giveaway no longer exists.')
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      const say = (content: string, x = {}) => i.editReply({ ...card(content), ...x })
      const open = () => ctx.db.doc<Giveaway>(KIND, id!)?.status === 'running' && Date.now() < ctx.db.doc<Giveaway>(KIND, id!)!.end
      if (action === 'who') {
        const all = entrants(ctx, id!), mine = all.some(e => e.user === i.user.id), w = weight(d, i.member.roles.cache)
        return say(`**${all.length}** ${all.length === 1 ? 'person takes' : 'people take'} part.${mine ? ` You are one of them${w > 1 ? ` with ${w} entries` : ''}.` : ''}\n${all.slice(0, 40).map(e => `<@${e.user}>`).join(' ')}${all.length > 40 ? ' …' : ''}`)
      }
      if (action === 'claim') return inTurn(id!, async () => {
        const cur = ctx.db.doc<Giveaway>(KIND, id!), w = cur?.won.find(x => x.user === i.user.id)
        if (!cur || !w) throw new UserError('Only the winners can claim the prize.')
        if (w.claimed) return say('You have already claimed the prize.')
        patch(ctx, i.guild, id!, { won: cur.won.map(x => x === w ? { ...x, claimed: true, until: null } : x) })
        await reward(ctx, i.guild, cur, i.user.id)
        await say(`Claimed. Enjoy **${clip(cur.prize, 200)}**!${cur.host ? ` <@${cur.host}> takes care of the rest.` : ''}`)
        await refresh(ctx, i.guild, id!).catch(e => console.error('[giveaway]', e.message))
      })
      if (!open()) throw new UserError(d.status === 'paused' ? 'This giveaway is paused. Please try again later.' : 'This giveaway is over.')
      if (action === 'leave') { ctx.db.run('DELETE FROM entries WHERE giveaway=? AND user=?', ...key); dirty.add(id!); live(ctx, i.guild); return say('You no longer take part.') }
      const no = refusal(ctx, d, i.member)
      if (no) throw new UserError(no)
      const added = ctx.db.run('INSERT OR IGNORE INTO entries VALUES(?,?,?)', ...key, Date.now()).changes > 0
      live(ctx, i.guild)
      if (d.drop) {
        // Read again: between two presses there is no gap, because nothing is awaited here.
        const cur = ctx.db.doc<Giveaway>(KIND, id!)!
        if (!added) return say('You already have it.')
        if (cur.won.length >= cur.winners) throw new UserError('Too late, someone was faster.')
        const won = [...cur.won, winner(cur, i.user.id)]
        ctx.db.patch(KIND, id!, { won })
        // If this fails, the timer ends it.
        if (won.length >= cur.winners) await inTurn(id!, () => finish(ctx, i.guild, id!, true)).catch(e => console.error('[giveaway]', e.message)); else dirty.add(id!)
        return say(`You got it: **${clip(d.prize, 200)}**!`)
      }
      dirty.add(id!)
      const w = weight(d, i.member.roles.cache)
      await say(added ? `You take part${w > 1 ? ` with **${w}** entries` : ''}. Good luck!` : `You already take part${w > 1 ? ` with **${w}** entries` : ''}.`, added ? {} : { components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`gw:leave:${id}`).setLabel('Leave the giveaway').setStyle(ButtonStyle.Danger))] })
    },
  },
  init(ctx) {
    // Whoever deletes the message in Discord does not want the giveaway any more.
    const lost = (g: Guild | null, hit: (d: Giveaway) => boolean) => { if (g) for (const d of ctx.db.list<Giveaway>(KIND, g.id)) if (d.message && hit(d)) { if (d.status === 'ended') patch(ctx, g, d.id, { message: null, announced: true, won: d.won.map(w => ({ ...w, until: null })) }); else { ctx.db.del(KIND, d.id); ctx.db.run('DELETE FROM entries WHERE giveaway=?', d.id); live(ctx, g); void log(ctx, g, 'server', 'Giveaway cancelled', `**${clip(d.prize, 200)}**, because its message was deleted`, [], { type: 'giveaway', channel: d.channel }) } } }
    on(ctx, 'messageDelete', m => lost(m.guild, d => d.message === m.id))
    on(ctx, 'messageDeleteBulk', (ms, ch) => lost(ch.guild, d => ms.has(d.message!)))
    on(ctx, 'channelDelete', ch => { if ('guild' in ch) lost(ch.guild, d => d.channel === ch.id) })
    for (const g of ctx.client.guilds.cache.values()) for (const d of ctx.db.list<Giveaway>(KIND, g.id)) if (d.status === 'running') dirty.add(d.id)
    every(5000, () => tick(ctx))
  },
}
