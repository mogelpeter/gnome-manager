import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuditLogEvent } from 'discord.js'
import { loggedIn } from './login.ts'
import { Db } from '../src/db.ts'
import { adopt } from '../src/lib/account.ts'
import { celebrate, daysUntil } from '../src/modules/birthdays.ts'
import { create, edit, EMPTY, endNow, get, type Giveaway, giveaways, pause, pick, refusal, remove, reroll, tick, weight } from '../src/modules/giveaways.ts'
import { usedInvite } from '../src/modules/invites.ts'
import { changes, ignoredChannel, log, logs, prune } from '../src/modules/logs.ts'
import { reminders, remind } from '../src/modules/reminders.ts'
import { mayShow, sameEmoji, starboard } from '../src/modules/starboard.ts'
import { decide, suggestions } from '../src/modules/suggestions.ts'
import { ANNA, BEN, BOT, C, fake, G, OWNER, R } from './fake.ts'

let f: ReturnType<typeof fake>
const g = () => f.guild as any, ch = (id: string) => g().channels.cache.get(id), H = 36e5
let sent: any[], edits: any[], dms: any[]
beforeEach(() => {
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as never)
  f = fake(); sent = []; edits = []; dms = []; let n = 0
  for (const id of [C.general, C.rules]) {
    vi.spyOn(ch(id), 'send').mockImplementation(async (b: any) => { sent.push({ ...b, channel: id }); return { id: String(600000000000000000n + BigInt(++n)), url: 'u' } })
    vi.spyOn(ch(id).messages, 'edit').mockImplementation(async (...a: any[]) => { edits.push(a); return {} }); vi.spyOn(ch(id).messages, 'delete').mockResolvedValue(undefined)
  }
  vi.spyOn(f.ctx.client.users, 'send').mockImplementation((async (u: string, b: any) => { dms.push([u, b]) }) as never)
})
afterEach(() => vi.restoreAllMocks())
/** What an answer of the bot says. */
const said = (b: any): string => b.embeds[0].description
const input = (x = {}) => ({ ...EMPTY, channel: C.general, prize: 'Nitro', start: Date.now() - 1, end: Date.now() + H, ...x })
const press = async (id: string, who: string, action = 'enter') => { let text = ''; await giveaways.components!.gw!({ user: { id: who }, member: g().members.cache.get(who), guild: g(), guildId: G, deferReply: async () => {}, editReply: async (b: any) => { text = said(b) } } as any, [action, id], f.ctx); return text }
const doc = (id: string) => f.ctx.db.doc<Giveaway>('giveaway', id)!

describe('giveaways', () => {
  it('draws by share of entries', () => {
    const pool = () => [{ u: 'a', weight: 1 }, { u: 'b', weight: 3 }]
    expect([0, 1, 2, 3].map(n => pick(pool(), () => n)!.u)).toEqual(['a', 'b', 'b', 'b']); expect(pick([])).toBeUndefined()
    expect(weight({ bonus: [{ role: 'x', entries: 2 }, { role: 'y', entries: 5 }] }, new Set(['x']))).toBe(3)
  })
  it('runs from start to winner and gives everything out once', async () => {
    const id = await create(f.ctx, g(), input()); expect(sent).toHaveLength(1)
    await press(id, ANNA); await press(id, ANNA); expect(f.ctx.db.all('SELECT * FROM entries')).toHaveLength(1)
    await Promise.all([endNow(f.ctx, g(), id), tick(f.ctx, Date.now() + 2 * H)]); await tick(f.ctx)
    expect(doc(id)).toMatchObject({ status: 'ended', announced: true, entries: 1, won: [{ user: ANNA, claimed: true }] }); expect(sent).toHaveLength(2); expect(sent[1].content).toContain(`<@${ANNA}>`); expect(sent[1].allowedMentions).toEqual({ parse: [], users: [ANNA], roles: [] }); expect(dms).toHaveLength(1)
    await expect(press(id, BEN)).rejects.toThrow('over')
  })
  it('announces later when the connection was lost, with the same winner', async () => {
    const id = await create(f.ctx, g(), input()); await press(id, ANNA); vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(ch(C.general).send).mockRejectedValueOnce(Object.assign(new Error('net'), { code: 'ECONNRESET' }))
    await expect(endNow(f.ctx, g(), id)).rejects.toThrow('net'); expect(doc(id)).toMatchObject({ status: 'ended', announced: false, won: [{ user: ANNA }] })
    await press(id, BEN, 'who'); await tick(f.ctx); expect(doc(id).announced).toBe(true); expect(sent).toHaveLength(2)
  })
  it('checks who may take part, and again at the draw', async () => {
    const m = g().members.cache.get(BEN), d = (x: object) => ({ ...input(x) } as unknown as Giveaway)
    expect(refusal(f.ctx, d({ roles: [R.member] }), m)).toContain('role'); expect(refusal(f.ctx, d({ level: 1 }), m)).toContain('level 1'); expect(refusal(f.ctx, d({ messages: 5 }), m)).toContain('5'); expect(refusal(f.ctx, d({ memberDays: 3650 }), m)).toContain('3650'); expect(refusal(f.ctx, d({}), m)).toBeNull()
    f.ctx.db.put('quarantine', `${G}:${BEN}`, G, { user: BEN }); expect(refusal(f.ctx, d({}), m)).toContain('quarantine'); f.ctx.db.del('quarantine', `${G}:${BEN}`)
    const id = await create(f.ctx, g(), input({ roles: [R.member] })); await press(id, ANNA); await expect(press(id, BEN)).rejects.toThrow('role')
    g().members.cache.get(ANNA)._roles = []; await endNow(f.ctx, g(), id); expect(doc(id).won).toEqual([]); expect(said(sent.at(-1))).toContain('Nobody won')
  })
  it('lets excluded roles never win, not even with a bypass role', () => { f.ctx.settings.set(G, 'giveaways', { blockedRoles: [R.game], bypassRoles: [R.member] }); expect(refusal(f.ctx, input({ level: 9 }) as any, g().members.cache.get(ANNA))).toContain('excluded'); f.ctx.settings.set(G, 'giveaways', { bypassRoles: [R.member] }); expect(refusal(f.ctx, input({ level: 9 }) as any, g().members.cache.get(ANNA))).toBeNull() })
  it('draws someone else when a prize is not claimed, and never the same person', async () => {
    const id = await create(f.ctx, g(), input({ claimHours: 1 })); await press(id, ANNA); await press(id, BEN); await endNow(f.ctx, g(), id)
    const first = doc(id).won[0]!.user, other = first === ANNA ? BEN : ANNA; expect(doc(id).won[0]!.claimed).toBe(false); await expect(press(id, other, 'claim')).rejects.toThrow('Only the winners')
    await tick(f.ctx, Date.now() + 2 * H); expect(doc(id).won.map(w => w.user)).toEqual([other]); expect(said(sent.at(-1))).toContain('did not claim')
    await press(id, other, 'claim'); expect(doc(id).won[0]!.claimed).toBe(true); await tick(f.ctx, Date.now() + 9 * H); expect(doc(id).won.map(w => w.user)).toEqual([other])
    await expect(reroll(f.ctx, g(), id)).rejects.toThrow('Nobody else')
  })
  it('first come, first served has exactly as many winners as prizes', async () => {
    const id = await create(f.ctx, g(), input({ drop: true })); const r = await Promise.allSettled([press(id, ANNA), press(id, BEN)])
    expect(r.map(x => x.status).sort()).toEqual(['fulfilled', 'rejected']); expect(doc(id)).toMatchObject({ status: 'ended', won: [{ user: ANNA }] }); expect(dms).toHaveLength(1)
  })
  it('keeps the time left during a pause', async () => {
    const id = await create(f.ctx, g(), input()); await pause(f.ctx, g(), id, true); expect(doc(id).left).toBeGreaterThan(H - 5000); await tick(f.ctx, Date.now() + 5 * H); expect(doc(id).status).toBe('paused')
    await expect(press(id, ANNA)).rejects.toThrow('paused'); await pause(f.ctx, g(), id, false); expect(doc(id).end - Date.now()).toBeGreaterThan(H - 5000)
  })
  it('starts planned ones, and repeats', async () => {
    const id = await create(f.ctx, g(), input({ start: Date.now() + H, end: Date.now() + 2 * H, repeatDays: 7 })); expect(sent).toHaveLength(0)
    f.ctx.db.patch('giveaway', id, { start: Date.now() - 1 }); await tick(f.ctx); expect(sent).toHaveLength(1); await endNow(f.ctx, g(), id)
    const next = f.ctx.db.list<Giveaway>('giveaway', G).filter(d => d.status === 'scheduled'); expect(next).toHaveLength(1); expect(next[0]!.start - Date.now()).toBeGreaterThan(6.9 * 864e5); expect(next[0]).toMatchObject({ prize: 'Nitro', repeatDays: 7, message: null, won: [] }); expect(doc(id).repeatDays).toBe(0)
  })
  it('keeps the planned length when one run ends early', async () => {
    const id = await create(f.ctx, g(), input({ drop: true, repeatDays: 7 })); await press(id, ANNA); const next = f.ctx.db.list<Giveaway>('giveaway', G).find(d => d.status === 'scheduled')!; expect(next.end - next.start).toBeGreaterThanOrEqual(H)
  })
  it('tells a new winner later when the connection was lost, and only then starts the time to claim', async () => {
    const id = await create(f.ctx, g(), input({ claimHours: 1 })); await press(id, ANNA); await press(id, BEN); await endNow(f.ctx, g(), id); vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(ch(C.general).send).mockRejectedValueOnce(Object.assign(new Error('slow'), { name: 'AbortError', code: 20 })); await expect(reroll(f.ctx, g(), id)).rejects.toThrow('slow'); expect(doc(id).won[0]!.until).toBeNull(); const n = sent.length
    await tick(f.ctx); expect(sent).toHaveLength(n + 1); expect(sent.at(-1).content).toContain(`<@${doc(id).won[0]!.user}>`); expect(doc(id).won[0]!.until).toBeGreaterThan(Date.now()); await tick(f.ctx); expect(sent).toHaveLength(n + 1)
  })
  it('is cancelled when its message is deleted, and can be deleted and edited', async () => {
    giveaways.init!(f.ctx); const a = await create(f.ctx, g(), input()), b = await create(f.ctx, g(), input())
    f.ctx.client.emit('messageDelete', { id: doc(a).message, guild: g() } as never); await vi.waitFor(() => expect(doc(a)).toBeUndefined())
    await edit(f.ctx, g(), b, input({ prize: 'Other', channel: C.rules, drop: true })); expect(doc(b)).toMatchObject({ prize: 'Other', channel: C.general, drop: false }); await expect(edit(f.ctx, g(), b, input({ end: 5 }))).rejects.toThrow()
    await remove(f.ctx, g(), b); expect(() => get(f.ctx, g(), b)).toThrow()
  })
})
describe('log', () => {
  const on = (x = {}) => f.ctx.settings.set(G, 'logs', { enabled: true, messages: C.rules, server: C.rules, ...x }), rows = () => f.ctx.db.all<any>('SELECT * FROM events ORDER BY id')
  const msg = (x = {}) => ({ id: '700000000000000001', guild: g(), guildId: G, channelId: C.general, channel: ch(C.general), author: { id: ANNA, bot: false, username: 'anna' }, member: g().members.cache.get(ANNA), content: 'hello', createdTimestamp: Date.now(), attachments: new (g().members.cache.constructor)(), embeds: [], mentions: { users: new (g().members.cache.constructor)(), roles: new (g().members.cache.constructor)(), everyone: false }, partial: false, system: false, inGuild: () => true, url: 'u', ...x })
  it('sends a burst in few messages without losing any', async () => { on(); await Promise.all(Array.from({ length: 25 }, (_, n) => log(f.ctx, g(), 'messages', `T${n}`))); expect(sent.flatMap(s => s.embeds)).toHaveLength(25); expect(sent.length).toBeLessThan(5); expect(rows()).toHaveLength(25) })
  it('stays below the size limit of Discord', async () => { on(); await Promise.all([1, 2, 3].map(() => log(f.ctx, g(), 'messages', 'x', '', [['Before', 'a'.repeat(4000)], ['After', 'b'.repeat(4000)]]))); for (const s of sent) expect(s.embeds.reduce((n: number, e: any) => n + e.length, 0)).toBeLessThanOrEqual(6000); expect(sent.flatMap(s => s.embeds)).toHaveLength(3) })
  it('single events can be off or go to another channel', async () => { on({ events: { invite: { off: true }, emoji: { channel: C.general } } }); await log(f.ctx, g(), 'server', 'a', '', [], { type: 'invite' }); await log(f.ctx, g(), 'server', 'b', '', [], { type: 'emoji' }); expect(rows()).toHaveLength(1); expect(sent.map(s => s.channel)).toEqual([C.general]) })
  it('shows the text of an old message from its copy, and forgets the copy', async () => {
    on({ keepDays: 3 }); logs.init!(f.ctx); f.ctx.client.emit('messageCreate', msg() as never); expect(f.ctx.db.all('SELECT * FROM messages')).toHaveLength(1)
    f.ctx.client.emit('messageDelete', msg({ partial: true, content: null, author: null, member: null, attachments: null, mentions: null, createdTimestamp: 1 }) as never)
    await vi.waitFor(() => expect(sent).toHaveLength(1), 3000); expect(JSON.stringify(sent[0].embeds)).toContain('hello'); expect(f.ctx.db.all('SELECT * FROM messages')).toHaveLength(0)
  })
  it('keeps no copies unless asked to, and never of tickets without transcripts', () => {
    logs.init!(f.ctx); f.ctx.client.emit('messageCreate', msg() as never); expect(f.ctx.db.all('SELECT * FROM messages')).toHaveLength(0)
    on({ keepDays: 3 }); f.ctx.db.put('ticket', C.general, G, {}); f.ctx.settings.set(G, 'tickets', { transcripts: false }); f.ctx.client.emit('messageCreate', msg() as never); expect(f.ctx.db.all('SELECT * FROM messages')).toHaveLength(0)
  })
  it('hides what was written in a ticket without transcripts', async () => { on(); logs.init!(f.ctx); f.ctx.db.put('ticket', C.general, G, {}); f.ctx.settings.set(G, 'tickets', { transcripts: false }); f.ctx.client.emit('messageUpdate', msg({ content: 'secret1' }) as never, msg({ content: 'secret2' }) as never); await vi.waitFor(() => expect(sent).toHaveLength(1)); expect(JSON.stringify([sent[0].embeds, rows()])).not.toContain('secret') })
  it('ignores channels with their threads, categories, roles and people', async () => {
    expect(ignoredChannel([C.cat], ch(C.general))).toBe(true); expect(ignoredChannel(['5'], { id: '1', parentId: '2', parent: { parentId: '5' } })).toBe(true); expect(ignoredChannel(['9'], ch(C.general))).toBe(false)
    logs.init!(f.ctx); for (const x of [{ ignoreRoles: [R.member] }, { ignoreUsers: [ANNA] }, { ignoreChannels: [C.cat] }]) { on(x); f.ctx.client.emit('messageUpdate', msg({ content: 'a' }) as never, msg({ content: 'b' }) as never) } await new Promise(r => setTimeout(r, 20)); expect(rows()).toHaveLength(0)
  })
  it('hides threads in such a ticket too, and leaves ignored people out of audit entries and bulk files', async () => {
    on({ keepDays: 3 }); logs.init!(f.ctx); f.ctx.db.put('ticket', C.general, G, {}); f.ctx.settings.set(G, 'tickets', { transcripts: false }); f.ctx.client.emit('messageCreate', msg({ channelId: '9', channel: { id: '9', parentId: C.general } }) as never); expect(f.ctx.db.all('SELECT * FROM messages')).toHaveLength(0)
    on({ ignoreUsers: [ANNA] }); f.ctx.client.emit('guildAuditLogEntryCreate', { action: AuditLogEvent.MemberUpdate, executorId: OWNER, targetId: ANNA, target: null, extra: null, reason: null, changes: [{ key: 'nick', old: 'a', new: 'b' }] } as never, g()); f.ctx.client.emit('guildMemberRemove', g().members.cache.get(ANNA)); f.ctx.db.del('ticket', C.general)
    f.ctx.client.emit('messageDeleteBulk', new (g().members.cache.constructor)([['1', msg({ id: '1', content: 'annatext' })], ['2', msg({ id: '2', content: 'bentext', author: { id: BEN, username: 'ben', bot: false } })]]) as never, ch(C.general))
    await vi.waitFor(() => expect(rows()).toHaveLength(1)); const t = Buffer.from(f.ctx.db.get<any>('SELECT data FROM files').data).toString(); expect(t).toContain('bentext'); expect(t).not.toContain('annatext')
  })
  it('keeps the files of messages deleted in bulk, and none when the event is off', async () => {
    const add = () => { f.ctx.db.run("INSERT INTO messages VALUES('1',?,?,?,?,'','[{\"id\":\"p\",\"name\":\"a.png\"}]')", G, C.general, ANNA, Date.now()); f.ctx.db.run("INSERT INTO files VALUES('p',?,'msg:1','a.png','image/png',x'00')", G) }, bulk = () => f.ctx.client.emit('messageDeleteBulk', new (g().members.cache.constructor)([['1', msg({ id: '1', content: '' })]]) as never, ch(C.general))
    on({ events: { message_bulk: { off: true } } }); logs.init!(f.ctx); add(); bulk(); expect(f.ctx.db.all('SELECT id FROM files')).toHaveLength(0)
    on(); add(); bulk(); await vi.waitFor(() => expect(sent).toHaveLength(1)); expect(sent[0].files.map((x: any) => x.name)).toEqual(['messages.txt', 'a.png']); expect(f.ctx.db.get<any>("SELECT owner FROM files WHERE id='p'").owner).toMatch(/^log:/)
  })
  it('names what changed and leaves out pure reordering', async () => {
    expect(changes([{ key: 'permissions', old: '1024', new: '1032' }, { key: 'name', old: 'a', new: 'b' }, { key: 'position', old: 1, new: 2 }])).toBe('Now allowed: Administrator\nName: a → b')
    logs.init!(f.ctx); const e = (x: object) => f.ctx.client.emit('guildAuditLogEntryCreate', { executorId: OWNER, targetId: R.game, target: null, extra: null, reason: null, changes: [], ...x } as never, g())
    e({ action: AuditLogEvent.RoleUpdate, changes: [{ key: 'position', old: 1, new: 2 }] }); e({ action: AuditLogEvent.MemberRoleUpdate, targetId: BEN, changes: [{ key: '$add', new: [{ id: R.game, name: 'Gamer' }] }] }); e({ action: AuditLogEvent.MemberBanAdd, targetId: BEN, executorId: BOT }); e({ action: AuditLogEvent.MemberBanAdd, targetId: BEN })
    await vi.waitFor(() => expect(rows().map(r => r.type)).toEqual(['member_roles', 'mod_ban'])); expect(rows()[0].data).toContain(R.game)
  })
  it('deletes old entries and copies', () => { f.ctx.db.event(G, 'server', 'old'); f.ctx.db.run('UPDATE events SET at=1'); f.ctx.db.event(G, 'server', 'new'); f.ctx.db.run("INSERT INTO messages VALUES('1',?,'c','u',1,'x','[]')", G); f.ctx.db.run("INSERT INTO files VALUES('f',?,'msg:1','a','',x'00')", G); prune(f.ctx); expect(rows().map(r => r.text)).toEqual(['new']); expect(f.ctx.db.all('SELECT id FROM files')).toHaveLength(0) })
  it('tells which invite was used, or nothing when in doubt', () => {
    const u = (uses: number, max = 0) => ({ uses, max, inviter: 'x' })
    expect(usedInvite({ a: u(1), b: u(1) }, { a: u(2), b: u(1) }, new Set())).toBe('a'); expect(usedInvite({ a: u(1), b: u(1) }, { a: u(2), b: u(2) }, new Set())).toBeNull()
    expect(usedInvite({ a: u(0, 1) }, {}, new Set(['a']))).toBe('a'); expect(usedInvite({ a: u(0, 1) }, {}, new Set())).toBeNull(); expect(usedInvite({}, { n: u(1) }, new Set())).toBe('n')
  })
})
describe('starboard', () => {
  it('compares emojis with and without the invisible variant sign', () => { expect(sameEmoji('⭐', { id: null, name: '⭐️' })).toBe(true); expect(sameEmoji('<:gg:800000000000000001>', { id: '800000000000000001', name: 'gg' })).toBe(true); expect(sameEmoji('⭐', { id: null, name: '🌟' })).toBe(false) })
  it('never shows a private channel to others', () => { expect(mayShow(g(), ch(C.general), ch(C.rules))).toBe(true); ch(C.general).permissionOverwrites._add({ id: BEN, type: 1, allow: '0', deny: '1024' }); expect(mayShow(g(), ch(C.general), ch(C.rules))).toBe(false); ch(C.general).permissionOverwrites.cache.delete(BEN); ch(C.general).permissionOverwrites._add({ id: G, type: 0, allow: '0', deny: '1024' }); expect(mayShow(g(), ch(C.general), ch(C.rules))).toBe(false) })
  it('posts once, updates the count and goes when the message goes', async () => {
    f.ctx.settings.set(G, 'starboard', { enabled: true, channel: C.rules, threshold: 1 }); starboard.init!(f.ctx); let n = 1
    const m: any = { id: '1', partial: false, system: false, guild: g(), channel: ch(C.general), channelId: C.general, author: { id: ANNA, displayName: 'anna', displayAvatarURL: () => 'http://x/a.png' }, member: null, content: 'nice', attachments: new (g().roles.cache.constructor)(), embeds: [], url: 'http://x', createdAt: new Date() }
    vi.spyOn(ch(C.general).messages, 'fetch').mockImplementation(async () => ({ ...m, reactions: { cache: new Map([['⭐', { emoji: { id: null, name: '⭐' }, count: n, users: { fetch: async () => new Map() } }]]) } })); const proto = Map.prototype as any; proto.find ??= function (fn: any) { for (const v of this.values()) if (fn(v)) return v }
    const add = () => f.ctx.client.emit('messageReactionAdd', { message: m, emoji: { id: null, name: '⭐' } } as never, {} as never, {} as never)
    add(); add(); await vi.waitFor(() => expect(sent).toHaveLength(1)); n = 2; add(); await vi.waitFor(() => expect(edits).toHaveLength(1)); expect(edits[0][1].content).toContain('**2**'); expect(sent).toHaveLength(1)
    f.ctx.client.emit('messageDelete', { id: '1', guild: g() } as never); await vi.waitFor(() => expect(ch(C.rules).messages.delete).toHaveBeenCalledTimes(1)); delete proto.find
  })
})
describe('suggestions, birthdays, reminders', () => {
  it('counts one vote per person and closes after the decision', async () => {
    f.ctx.db.put('suggestion', 's', G, { number: 1, user: ANNA, name: 'anna', anonymous: false, text: 'x', at: 1, channel: C.rules, message: '5', status: 'open', answer: '' })
    const vote = (side: string) => suggestions.components!.sg!({ user: { id: BEN }, guildId: G, guild: g(), isMessageComponent: () => true, deferUpdate: async () => {} } as any, [side, 's'], f.ctx), v = () => f.ctx.db.all<any>('SELECT value FROM votes').map(x => x.value)
    await vote('up'); await vote('down'); expect(v()).toEqual([-1]); await vote('down'); expect(v()).toEqual([])
    await decide(f.ctx, g(), 's', 'accepted', 'Yes'); expect(said(dms[0][1])).toContain('Accepted'); await expect(vote('up')).rejects.toThrow('decided')
  })
  it('asks for the suggestion in a window, and checks again when it is sent', async () => {
    f.ctx.settings.set(G, 'suggestions', { enabled: true, channel: C.rules, cooldownMinutes: 10 }); const answers: any[] = [], showModal = vi.fn(async (_: any) => {}), who = { guildId: G, guild: g(), user: { id: ANNA, username: 'anna' }, member: g().members.cache.get(ANNA) }
    await suggestions.commands![0]!.run({ ...who, showModal } as any, f.ctx); const m = showModal.mock.calls[0]![0]; expect(m.custom_id).toBe('sg:new'); expect(m.components[0].component).toMatchObject({ custom_id: 'text', style: 2, required: true })
    const send = () => suggestions.components!.sg!({ ...who, isModalSubmit: () => true, deferReply: async () => {}, editReply: async (b: any) => answers.push(b), fields: { getTextInputValue: () => ' More emojis ' } } as any, ['new'], f.ctx)
    await send(); expect(f.ctx.db.list<any>('suggestion', G)).toMatchObject([{ text: 'More emojis', user: ANNA }]); expect(said(answers[0])).toContain('Thank you'); await expect(send()).rejects.toThrow('next suggestion'); await expect(suggestions.commands![0]!.run({ ...who, showModal } as any, f.ctx)).rejects.toThrow('next suggestion')
  })
  it('celebrates once, also on 29 February, and takes the role back', async () => {
    expect(daysUntil({ day: 29, month: 2 }, '2027-02-28')).toBe(0); expect(daysUntil({ day: 29, month: 2 }, '2028-02-28')).toBe(1); expect(daysUntil({ day: 1, month: 1 }, '2026-12-31')).toBe(1)
    f.ctx.settings.set(G, 'birthdays', { enabled: true, channel: C.rules, role: R.game, hour: 9 }); f.ctx.db.put('birthday', `${G}:${BEN}`, G, { user: BEN, day: 5, month: 5, year: 2000 })
    await celebrate(f.ctx, g(), new Date('2026-05-05T05:00:00Z')); expect(sent).toHaveLength(0)
    for (let n = 0; n < 2; n++) await celebrate(f.ctx, g(), new Date('2026-05-05T10:00:00Z')); expect(sent).toHaveLength(1)
    g().members.cache.get(BEN)._roles = [R.game]; await celebrate(f.ctx, g(), new Date('2026-05-06T00:30:00Z')); expect(f.calls.some(c => c.method === 'DELETE' && c.path.endsWith(`/roles/${R.game}`))).toBe(true); expect(f.ctx.db.list('birthday_role', G)).toHaveLength(0)
  })
  it('reminds once, and keeps the text private when messages are closed', async () => {
    const add = (x = {}) => f.ctx.db.put('reminder', 'r', G, { user: ANNA, text: 'private', at: 5, every: null, channel: C.rules, made: 1, ...x })
    add(); await remind(f.ctx); await remind(f.ctx); expect(dms).toHaveLength(1)
    add({ every: H }); await remind(f.ctx); expect(f.ctx.db.doc<any>('reminder', 'r').at).toBeGreaterThan(Date.now())
    vi.mocked(f.ctx.client.users.send).mockRejectedValue(Object.assign(new Error('closed'), { code: 50007 })); add(); await remind(f.ctx); expect(JSON.stringify(sent[0])).not.toContain('"private'); expect(sent[0].content).toContain(ANNA)
    expect(reminders.commands).toHaveLength(1)
  })
})
/** Who wrote the first message of a channel. */
const first = (c: any, id: string) => { c.messages.fetch = vi.fn(async () => ({ first: () => ({ author: { id } }) })) }
describe('another bot account', () => {
  it('sends messages of the old account again, once, and deletes them', async () => {
    f.ctx.db.put('placed', `${G}:tickets`, G, { channel: C.rules, message: '9' }); const id = await create(f.ctx, g(), input()), old = doc(id).message; sent.length = 0; giveaways.init!(f.ctx)
    for (const c of [C.rules, C.general]) { vi.mocked(ch(c).messages.edit).mockRejectedValue(Object.assign(new Error('other author'), { code: 50005 })); vi.mocked(ch(c).messages.delete).mockImplementation(async (m: any) => { f.ctx.client.emit('messageDelete', { id: m, guild: g(), guildId: G } as never) }) }
    expect(await adopt(f.ctx)).toBe(true); expect(sent).toHaveLength(2); expect(ch(C.rules).messages.delete).toHaveBeenCalledWith('9'); expect(doc(id).message).not.toBe(old); expect(f.ctx.db.doc<any>('placed', `${G}:tickets`).message).not.toBe('9')
    expect(await adopt(f.ctx)).toBe(true); expect(sent).toHaveLength(2)
  })
  it('says which editor messages need to be sent again after a change of the account', async () => {
    f.ctx.db.put('account', 'bot', '', { id: '1' }); f.ctx.db.put('actions', '55', G, { sets: {}, channel: C.rules }); f.ctx.db.put('actions', '56', G, { sets: {}, until: 1 })
    expect(await adopt(f.ctx)).toBe(true); await adopt(f.ctx); const l = f.ctx.db.all<{ text: string; data: string }>("SELECT * FROM events WHERE text LIKE '%new account%'"); expect(l).toHaveLength(1); expect(l[0]!.text).toContain('one message'); expect(l[0]!.data).toContain(`${C.rules}/55`)
  })
  it('gives open tickets new buttons once, and tries again after a lost connection', async () => {
    first(ch(C.rules), 'old'); f.ctx.db.put('ticket', C.rules, G, { number: 1, user: ANNA }); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.mocked(ch(C.rules).send).mockRejectedValueOnce(Object.assign(new Error('slow'), { name: 'AbortError', code: 20 }))
    expect(await adopt(f.ctx)).toBe(false); expect(sent).toHaveLength(0); expect(await adopt(f.ctx)).toBe(true); expect(JSON.stringify(sent[0].components)).toContain('tk:close'); await adopt(f.ctx); expect(sent).toHaveLength(1)
  })
  it('leaves tickets alone that it made itself, and does not stop at one that fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); f.ctx.db.put('ticket', C.rules, G, { number: 1, user: ANNA }); f.ctx.db.put('ticket', C.general, G, { number: 2, user: ANNA })
    first(ch(C.rules), f.ctx.client.user.id); first(ch(C.general), f.ctx.client.user.id); expect(await adopt(f.ctx)).toBe(true); expect(sent).toHaveLength(0); expect(f.ctx.db.doc<any>('ticket', C.rules).by).toBe(f.ctx.client.user.id)
    f.ctx.db.put('account', 'bot', '', { id: 'old' }); for (const c of [C.rules, C.general]) f.ctx.db.patch('ticket', c, { by: 'old' }); vi.mocked(ch(C.rules).send).mockRejectedValueOnce(Object.assign(new Error('Missing Access'), { code: 50001 }))
    expect(await adopt(f.ctx)).toBe(true); expect(sent).toHaveLength(1); expect(f.ctx.db.doc<any>('ticket', C.general).by).toBe(f.ctx.client.user.id)
  })
  it('upgrades an old database', () => { const p = `${process.env.TEMP ?? '/tmp'}/old-${Date.now()}.db`, d = new Db(p); d.sql.exec('DROP TABLE events; CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL)'); d.run("INSERT INTO events(guild,at,kind,text) VALUES('g',1,'server','x')"); d.sql.close(); const n = new Db(p); n.event('g', 'server', 'y', { type: 'emoji' }); expect(n.all<any>('SELECT text,type FROM events ORDER BY id')).toEqual([{ text: 'x', type: null }, { text: 'y', type: 'emoji' }]); n.sql.close() })
})
describe('panel', () => {
  it('serves and checks the new pages', async () => {
    const app = await loggedIn(f.ctx, { allow: '127.0.0.0/8', names: ['localhost'], web: 'none' }), req = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/p/g/${G}${url}`, headers: { host: 'localhost' }, ...(payload && { payload }) }); return { code: r.statusCode, text: r.body } }
    f.ctx.db.event(G, 'messages', `=1+1 <@${ANNA}>`, { type: 'message_edit', user: ANNA, data: { fields: [['After', 'needle_1']], files: [] } })
    for (const u of ['giveaways', 'suggestions', 'birthdays', 'invites', 'events', 'events.csv', ...['giveaways', 'starboard', 'suggestions', 'birthdays', 'logs'].map(m => `settings/${m}`)]) expect((await req('GET', `/${u}`)).code, u).toBe(200)
    for (const [q, n] of [['needle_1', 1], ['needleX1', 0], ['anna', 1], [ANNA, 1], ['zzz', 0], ['%', 0]] as const) expect(JSON.parse((await req('GET', `/events?q=${encodeURIComponent(q)}`)).text), q).toHaveLength(n)
    expect((await req('GET', '/events.csv')).text).toContain(`"'=1+1`)
    expect((await req('POST', '/giveaways', input({ prize: '' }))).code).toBe(400); const r = await req('POST', '/giveaways', input()); expect(r.code).toBe(200); expect((await req('POST', `/giveaways/${JSON.parse(r.text).id}/end`, {})).code).toBe(200); expect((await req('POST', '/giveaways/nope/end', {})).code).toBe(400)
  })
})
