import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loggedIn } from './login.ts'
import { drain, tracked, work } from '../src/ctx.ts'
import { placedAt } from '../src/lib/placed.ts'
import { Arrivals } from '../src/lib/resume.ts'
import { buttonroles } from '../src/modules/buttonroles.ts'
import { raidUntil, security, setRaid } from '../src/modules/security.ts'
import { tickets } from '../src/modules/tickets.ts'
import { verify } from '../src/modules/verify.ts'
import { SettingsStore } from '../src/settings.ts'
import { ANNA, BEN, C, fake, G, R } from './fake.ts'

let f: ReturnType<typeof fake>, app: Awaited<ReturnType<typeof loggedIn>>
const gone = () => Object.assign(new Error('gone'), { code: 10008 })
const req = async (method: 'GET' | 'POST' | 'DELETE' | 'PUT', path: string, body?: object) => { const r = await app.inject({ method, url: `/p/g/${G}${path}`, headers: { host: 'localhost' }, ...(body && { payload: body }) }); return { code: r.statusCode, r, body: r.headers['content-type']?.includes('json') ? r.json() : null } }
const msgs = (id: string) => (f.guild.channels.cache.get(id) as any)
beforeEach(async () => { vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as never); f = fake(); app = await loggedIn(f.ctx, { allow: '127.0.0.0/8', names: ['localhost'], web: 'none' }) })
afterEach(() => { vi.restoreAllMocks(); work.stopping = false; work.running = 0 })

describe('panel message', () => {
  const publish = (channel: string) => req('POST', '/tickets/publish', { channel })
  it('is sent once, switches tickets on, and is edited from then on', async () => {
    const send = vi.spyOn(msgs(C.rules), 'send').mockResolvedValue({ id: '9' }), edit = vi.spyOn(msgs(C.rules).messages, 'edit').mockResolvedValue({})
    expect((await publish(C.rules)).code).toBe(200); expect(f.ctx.settings.get(G, 'tickets').enabled).toBe(true)
    f.ctx.settings.set(G, 'tickets', { ...f.ctx.settings.get(G, 'tickets'), enabled: false, panelTitle: 'New' })
    await publish(C.rules); expect(send).toHaveBeenCalledTimes(1); expect(edit.mock.calls[0]![0]).toBe('9'); expect(JSON.stringify(edit.mock.calls[0]![1])).toContain('New')
    // An edit must not switch on what was switched off on purpose.
    expect(f.ctx.settings.get(G, 'tickets').enabled).toBe(false); expect((await req('GET', '/tickets')).body.panel).toEqual({ channel: C.rules, message: '9' })
  })
  it('is sent again when it was deleted in Discord, but not after another error', async () => {
    f.ctx.db.put('placed', `${G}:tickets`, G, { channel: C.rules, message: '9' })
    const send = vi.spyOn(msgs(C.rules), 'send').mockResolvedValue({ id: '10' }), edit = vi.spyOn(msgs(C.rules).messages, 'edit').mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(gone())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await publish(C.rules)).code).toBe(500); expect(send).not.toHaveBeenCalled()
    await publish(C.rules); expect(edit).toHaveBeenCalledTimes(2); expect(placedAt(f.ctx, f.guild, 'tickets')!.message).toBe('10')
  })
  it('moves and can be removed', async () => {
    f.ctx.db.put('placed', `${G}:tickets`, G, { channel: C.rules, message: '9' })
    vi.spyOn(msgs(C.general), 'send').mockResolvedValue({ id: '11' }); const del = vi.spyOn(msgs(C.rules).messages, 'delete').mockResolvedValue(undefined), del2 = vi.spyOn(msgs(C.general).messages, 'delete').mockRejectedValue(gone())
    await publish(C.general); expect(del).toHaveBeenCalledWith('9'); expect(placedAt(f.ctx, f.guild, 'tickets')).toEqual({ channel: C.general, message: '11' })
    expect((await req('DELETE', '/tickets/publish')).code).toBe(200); expect(del2).toHaveBeenCalledWith('11'); expect(placedAt(f.ctx, f.guild, 'tickets')).toBeNull()
  })
  it('is only updated by a save, never sent again or switched on', async () => {
    const send = vi.spyOn(msgs(C.rules), 'send').mockResolvedValue({ id: '9' }), save = () => req('POST', '/tickets/publish', { channel: null })
    expect((await save()).body).toEqual({ updated: false }); f.ctx.db.put('placed', `${G}:tickets`, G, { channel: C.rules, message: '9' })
    vi.spyOn(msgs(C.rules).messages, 'edit').mockRejectedValue(gone()); expect((await save()).body).toEqual({ updated: false })
    expect(send).not.toHaveBeenCalled(); expect(placedAt(f.ctx, f.guild, 'tickets')).toBeNull(); expect(f.ctx.settings.get(G, 'tickets').enabled).toBe(false)
  })
  it('is forgotten when someone deletes it in Discord', async () => { f.ctx.db.put('placed', `${G}:tickets`, G, { channel: C.rules, message: '9' }); buttonroles.init!(f.ctx); f.ctx.client.emit('messageDelete', { id: '9', guildId: G } as never); await vi.waitFor(() => expect(placedAt(f.ctx, f.guild, 'tickets')).toBeNull()) })
})
describe('emoji download', () => {
  it('packs every emoji under its own name', async () => {
    for (const [id, name, animated] of [['801', 'gg', false], ['802', 'GG', false], ['803', 'dance', true]] as const) (f.guild.emojis as any)._add({ id, name, animated })
    const get = vi.spyOn(globalThis, 'fetch').mockImplementation(async u => new Response(`data ${u}`))
    const { r } = await req('GET', '/emojis.zip'), z = r.rawPayload
    expect(r.headers['content-type']).toBe('application/zip'); const names: string[] = []
    for (let at = z.readUInt32LE(z.length - 6); z.readUInt32LE(at) === 0x02014b50; at += 46 + z.readUInt16LE(at + 28)) names.push(z.toString('utf8', at + 46, at + 46 + z.readUInt16LE(at + 28)))
    expect(names).toEqual(['gg.png', 'GG_2.png', 'dance.gif']); expect(z.readUInt16LE(z.length - 12)).toBe(3)
    expect(get.mock.calls.map(c => c[0])).toContain('https://cdn.discordapp.com/emojis/803.gif')
    expect((await req('GET', '/emojis/803/file')).r.headers['content-disposition']).toContain('dance.gif'); expect((await req('GET', '/emojis/1/file')).code).toBe(400)
  })
})
describe('restart', () => {
  const file = () => join(mkdtempSync(join(tmpdir(), 'mb-')), 'bot.db')
  it('keeps raid mode, settings and verification attempts', async () => {
    const path = file(), a = fake(path); a.ctx.settings.set(G, 'verify', { enabled: true, role: R.game }); a.ctx.settings.set(G, 'security', { enabled: true }); const until = Date.now() + 6e5; setRaid(a.ctx, a.guild, until)
    const click = (x: typeof a, ...args: string[]) => { const said: any[] = []; return Promise.resolve(verify.components!.vf!({ deferReply: async () => {}, editReply: async (m: any) => said.push(m), guild: x.guild, guildId: G, user: { id: BEN }, member: x.guild.members.cache.get(BEN) } as any, args, x.ctx)).then(() => said) }
    await click(a, 'start'); for (let n = 0; n < 3; n++) await expect(click(a, 'pick', 'wrong')).rejects.toThrow('Wrong')
    setRaid(a.ctx, a.guild, null); a.ctx.db.put('raid', G, G, { until }); a.ctx.db.sql.close()
    const b = fake(path); await security.init!(b.ctx); expect(raidUntil(b.guild)).toBe(until); expect(b.ctx.settings.get(G, 'security').enabled).toBe(true)
    await expect(click(b, 'start')).rejects.toThrow('Too many'); setRaid(b.ctx, b.guild, null); b.ctx.db.sql.close()
  })
  it('finds who joined while the bot was away', () => {
    const a = new Arrivals(f.ctx); expect(a.missed(f.guild)).toEqual([]) // the very first start greets nobody
    f.ctx.db.put('seen', G, G, { at: Date.now() - 6e5 }); f.guild.members.cache.get(ANNA)!.joinedTimestamp = Date.now() - 3e5
    expect(a.missed(f.guild).map(x => x.id)).toEqual([ANNA])
  })
  it('catches up after an outage, once per person, and claims nothing while offline', async () => {
    const a = new Arrivals(f.ctx), seen = () => f.ctx.db.doc<{ at: number }>('seen', G)!.at, got: string[] = [], load = vi.spyOn(f.guild.members, 'fetch').mockResolvedValue(new Map() as never)
    a.watch(); f.ctx.client.on('guildMemberAdd', m => { got.push(m.id) }); await a.tick(); const old = Date.now() - 6e5
    f.ctx.db.put('seen', G, G, { at: old }); a.offline(); await a.tick(); expect(seen()).toBe(old)
    const [anna, ben] = [ANNA, BEN].map(x => f.guild.members.cache.get(x)!); anna!.joinedTimestamp = Date.now() - 3e5; ben!.joinedTimestamp = Date.now()
    f.ctx.client.emit('guildMemberAdd', ben!); expect(seen()).toBe(old) // ben arrives after the outage, anna is still missing
    load.mockRejectedValueOnce(new Error('timeout')); vi.spyOn(console, 'error').mockImplementation(() => {})
    await a.fresh(); expect(seen()).toBe(old); expect(got).toEqual([BEN])
    await a.tick(); expect(got).toEqual([BEN, ANNA]); expect(seen()).toBeGreaterThan(old); await a.tick(); expect(got).toHaveLength(2)
  })
  it('deals with a raid that was over before the bot came back', async () => {
    f.ctx.settings.set(G, 'security', { enabled: true, raid: { enabled: true, joins: 2, seconds: 15, action: 'kick', minutes: 10, lockdown: false } }); await security.init!(f.ctx)
    const l = [ANNA, BEN].map(x => f.guild.members.cache.get(x)!), kicks = l.map(m => vi.spyOn(m, 'kick').mockResolvedValue(m)); l.forEach((m, n) => { m.joinedTimestamp = Date.now() - 24e5 + n })
    for (const m of l) f.ctx.client.emit('guildMemberAdd', m)
    await vi.waitFor(() => { for (const k of kicks) expect(k).toHaveBeenCalledTimes(1) }); expect(raidUntil(f.guild)).toBeNull()
    f.ctx.client.emit('guildMemberAdd', l[0]!); await vi.waitFor(() => expect(kicks[0]).toHaveBeenCalledTimes(2)); expect(kicks[1]).toHaveBeenCalledTimes(1)
  })
  it('keeps tickets while Discord reports the server as unavailable', async () => { f.ctx.db.put('ticket', '999', G, { number: 1 }); f.guild.available = false; await tickets.init!(f.ctx); await new Promise(r => setTimeout(r, 20)); expect(f.ctx.db.doc('ticket', '999')).toBeTruthy() })
  it('forgets tickets whose channel is gone and counts messages it missed', async () => {
    const t = { number: 1, user: ANNA, category: 'x', topic: 't', created: 1, claimed: null, lastAt: 1, warned: 5, priority: null, firstReply: null, answers: [], base: 'x' }
    f.ctx.db.put('ticket', '999', G, t); f.ctx.db.put('ticket', C.rules, G, t); const ch = msgs(C.rules); ch.lastMessageId = '7'; vi.spyOn(ch.messages, 'fetch').mockResolvedValue({ author: { bot: false }, createdTimestamp: 50 })
    await tickets.init!(f.ctx); await vi.waitFor(() => expect(f.ctx.db.doc('ticket', C.rules)).toMatchObject({ lastAt: 50, warned: null })); expect(f.ctx.db.doc('ticket', '999')).toBeUndefined()
  })
  it('waits for running work and starts nothing new', async () => {
    let done = false; const job = tracked(async () => { await new Promise(r => setTimeout(r, 120)); done = true })
    await drain(); expect(done).toBe(true); await job; const late = vi.fn(); await tracked(late); expect(late).not.toHaveBeenCalled(); expect((await req('GET', '/tickets')).code).toBe(503)
  })
})
describe('update', () => {
  it('drops only the setting that is no longer valid and keeps the original', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const raw = { enabled: true, panelTitle: 'Mine', closeHours: 'x', categories: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', memberLimit: 'many' }] }
    f.ctx.db.run('INSERT INTO settings VALUES(?,?,?)', G, 'tickets', JSON.stringify(raw))
    const s = new SettingsStore(f.ctx.db).get(G, 'tickets')
    expect(s).toMatchObject({ enabled: true, panelTitle: 'Mine', closeHours: 24 }); expect(s.categories.map(c => c.name)).toEqual(['A', 'B']); expect(f.ctx.db.list('settings_backup', G)[0]).toMatchObject(raw)
  })
})
