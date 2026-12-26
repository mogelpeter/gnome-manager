import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoroom, controls, type Room } from '../src/modules/autoroom.ts'
import { buttonroles, render } from '../src/modules/buttonroles.ts'
import { embeds, forMember, runActions, sendEditor } from '../src/modules/embeds.ts'
import { fun } from '../src/modules/fun.ts'
import { punish } from '../src/modules/moderation.ts'
import { capture, countAction, lockdown, quarantine, release, security, verdicts } from '../src/modules/security.ts'
import { closeTicket, packFields, tickets } from '../src/modules/tickets.ts'
import { ANNA, BEN, BOT, C, fake, G, OWNER, R } from './fake.ts'

let f: ReturnType<typeof fake>
const g = () => f.guild as any, member = (id: string) => g().members.cache.get(id), channel = (id: string) => g().channels.cache.get(id)
const paths = (m: string) => f.calls.filter(c => c.method === m).map(c => c.path)
beforeEach(() => {
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as never)
  f = fake()
  f.replies.push({ match: /^POST .guilds.\d+.roles/, body: { id: '200000000000000009', name: 'Quarantine', position: 1, color: 0, colors: { primary_color: 0 }, permissions: '0' } }, { match: /^GET .users/, body: { id: BEN, username: 'ben', discriminator: '0', avatar: null } })
})
afterEach(() => vi.restoreAllMocks())
const enable = (x = {}) => f.ctx.settings.set(G, 'security', { ...f.ctx.settings.get(G, 'security'), enabled: true, ...x })

describe('lockdown', () => {
  const W = 2048n // SendMessages
  it('also silences roles that were allowed to write, but not staff, and gives everything back', async () => {
    const po = channel(C.general).permissionOverwrites
    po._add({ id: R.member, type: 0, allow: String(W), deny: '0' }); po._add({ id: R.admin, type: 0, allow: String(W), deny: '0' })
    await lockdown(f.ctx, g(), true, 'x')
    const sent = f.calls.find(c => c.path === `/channels/${C.general}`)!.body.permission_overwrites, of = (id: string) => sent.find((o: any) => o.id === id)
    expect(BigInt(of(R.member).allow) & W).toBe(0n); expect(BigInt(of(R.admin).allow) & W).toBe(W); expect(BigInt(of(G).deny) & W).toBe(W)
    for (const o of sent) po._add(o)
    f.calls.length = 0; await lockdown(f.ctx, g(), false, 'x')
    const back = f.calls.find(c => c.path === `/channels/${C.general}`)!.body.permission_overwrites
    expect(back.find((o: any) => o.id === R.member).allow).toBe(String(W)); expect(back.find((o: any) => o.id === G)).toMatchObject({ allow: '1024', deny: '2048' })
  })
  it('can end although one channel is out of reach', async () => {
    const real = f.ctx.client.rest.patch.bind(f.ctx.client.rest)
    vi.spyOn(f.ctx.client.rest, 'patch').mockImplementation(((p: string, o: any) => (p.endsWith(C.rules) ? Promise.reject(Object.assign(new Error('no'), { code: 50001 })) : real(p as `/${string}`, o))) as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await lockdown(f.ctx, g(), true, 'x'); await lockdown(f.ctx, g(), false, 'x')
    expect(f.ctx.db.doc('lockdown', G)).toBeUndefined()
  })
})
describe('security', () => {
  it('takes the roles away before it prepares the quarantine role', async () => {
    await quarantine(f.ctx, member(ANNA), 'x')
    const all = f.calls.map(c => `${c.method} ${c.path}`), strip = all.findIndex(x => x === `PATCH /guilds/${G}/members/${ANNA}`), make = all.findIndex(x => x === `POST /guilds/${G}/roles`)
    expect(strip).toBeGreaterThanOrEqual(0); expect(strip).toBeLessThan(make); expect(f.calls[strip]!.body.roles).toEqual([])
  })
  it('makes one role when many people are quarantined at once', async () => { await Promise.all([ANNA, BEN].map(x => quarantine(f.ctx, member(x), 'x'))); expect(paths('POST').filter(p => p.endsWith('/roles'))).toHaveLength(1) })
  it('counts bans made through the bot against the person behind them', async () => {
    enable({ response: 'alert', limits: { ...f.ctx.settings.get(G, 'security').limits, ban: { count: 2, seconds: 60 } } })
    expect(await countAction(f.ctx, g(), ANNA, 'ban')).toBe(false); expect(await countAction(f.ctx, g(), ANNA, 'ban')).toBe(true); expect(await countAction(f.ctx, g(), OWNER, 'ban')).toBe(false)
  })
  it('releases nobody during a lockdown', async () => { f.ctx.db.put('quarantine', `${G}:${BEN}`, G, { user: BEN, roles: [] }); f.ctx.db.put('lockdown', G, G, {}); await expect(release(f.ctx, g(), BEN)).rejects.toThrow('lockdown'); expect(f.calls).toHaveLength(0) })
  it('finishes a release before a lockdown starts', async () => { f.ctx.db.put('quarantine', `${G}:${BEN}`, G, { user: BEN, roles: [], parked: { [C.rules]: { allow: '3072', deny: '0' } } }); await Promise.all([release(f.ctx, g(), BEN), lockdown(f.ctx, g(), true, 'x')]); const l = f.calls.map(c => `${c.method} ${c.path}`), given = l.indexOf(`PUT /channels/${C.rules}/permissions/${BEN}`); expect(given).toBeGreaterThanOrEqual(0); expect(given).toBeLessThan(l.findIndex(x => x.startsWith('PATCH /channels/'))) })
  it('lockdown does not write a parked permission back', async () => { channel(C.rules).permissionOverwrites._add({ id: BEN, type: 1, allow: '3072', deny: '0' }); await Promise.all([quarantine(f.ctx, member(BEN), 'x'), lockdown(f.ctx, g(), true, 'x')]); await lockdown(f.ctx, g(), false, 'x'); const last = f.calls.filter(c => c.method === 'PATCH' && c.path === `/channels/${C.rules}`).at(-1)!; expect(last.body.permission_overwrites.map((o: any) => o.id)).not.toContain(BEN) })
  it('lockdown does not reopen an AutoRoom for someone in quarantine', async () => { f.ctx.db.put('autoroom', C.voice, G, { source: C.source, owner: BEN, type: 'private', allowed: [], denied: [] }); channel(C.voice).permissionOverwrites._add({ id: BEN, type: 1, allow: '3072', deny: '0' }); await quarantine(f.ctx, member(BEN), 'x'); await lockdown(f.ctx, g(), true, 'x'); await lockdown(f.ctx, g(), false, 'x'); const w = f.calls.filter(c => c.method === 'PATCH' && c.path === `/channels/${C.voice}`); expect(w).toHaveLength(2); for (const c of w) expect(c.body.permission_overwrites.map((o: any) => o.id)).not.toContain(BEN) })
  it('leaves tickets and AutoRooms out of snapshots', () => { f.ctx.db.put('ticket', C.rules, G, {}); f.ctx.db.put('autoroom', C.voice, G, {}); const ids = capture(f.ctx, g(), 'x').channels.map(c => c.id); expect(ids).not.toContain(C.rules); expect(ids).not.toContain(C.voice); expect(ids).toContain(C.general) })
  it('still runs the join check when raid mode only reports', async () => {
    const s = f.ctx.settings.get(G, 'security'); enable({ raid: { ...s.raid, enabled: true, action: 'alert', joins: 2 }, gate: { ...s.gate, enabled: true, requireAvatar: true, action: 'kick' } })
    await security.init!(f.ctx)
    for (const x of [ANNA, BEN]) f.ctx.client.emit('guildMemberAdd', member(x))
    expect(await verdicts.get(member(ANNA))).toBe(true); expect(await verdicts.get(member(BEN))).toBe(true)
    expect(paths('DELETE').filter(p => p.includes('/members/'))).toHaveLength(2)
  })
})
describe('roles, rooms, tickets', () => {
  const panel = { name: '', channel: C.rules, message: null, title: 'x', text: '', color: 0, image: '', mode: 'single' as const, layout: 'buttons' as const, requiredRole: null, items: [{ role: R.game, label: '', emoji: '', style: 1 as const, description: '' }, { role: R.member, label: '', emoji: '', style: 1 as const, description: '' }] }
  it('names buttons after their role', () => expect(JSON.stringify(render('p', panel, g()).components)).toContain('"label":"Gamer"'))
  it('swaps roles with one request each', async () => {
    f.ctx.db.put('panel', 'p', G, panel); member(ANNA)._roles = [R.member]
    await buttonroles.components!.rp!({ deferReply: async () => {}, editReply: async () => {}, isStringSelectMenu: () => false, guild: g(), guildId: G, member: member(ANNA), user: { id: ANNA }, message: {} } as any, ['p', R.game], f.ctx)
    expect(paths('PUT')).toEqual([`/guilds/${G}/members/${ANNA}/roles/${R.game}`]); expect(paths('DELETE')).toEqual([`/guilds/${G}/members/${ANNA}/roles/${R.member}`])
  })
  it('throws a person out who was allowed before', async () => {
    f.ctx.db.put('autoroom_source', C.source, G, { category: C.voiceCat, type: 'private', name: 'x', limit: 0, bitrate: 0, adminAccess: false, modRoles: [], controls: false }); f.ctx.db.put('autoroom', C.voice, G, { source: C.source, owner: ANNA, type: 'private', allowed: [BEN], denied: [] })
    await autoroom.components!.ar!({ deferReply: async () => {}, editReply: async () => {}, isMessageComponent: () => true, isModalSubmit: () => false, isUserSelectMenu: () => true, values: [BEN], member: member(ANNA) } as any, ['deny'], f.ctx)
    expect(f.calls.find(c => c.path.endsWith(`/members/${BEN}`))?.body).toEqual({ channel_id: null })
  })
  it('does not let a room owner reopen a room during a lockdown', async () => {
    f.ctx.db.put('autoroom_source', C.source, G, { category: C.voiceCat, type: 'private', name: 'x', limit: 0, bitrate: 0, adminAccess: false, modRoles: [], controls: false }); f.ctx.db.put('autoroom', C.voice, G, { source: C.source, owner: ANNA, type: 'private', allowed: [], denied: [] }); f.ctx.db.put('lockdown', G, G, {})
    await expect(autoroom.components!.ar!({ deferReply: async () => {}, isMessageComponent: () => true, isModalSubmit: () => false, member: member(ANNA) } as any, ['type', 'public'], f.ctx)).rejects.toThrow('lockdown'); expect(f.calls).toHaveLength(0)
  })
  describe('room panel', () => {
    const room = (x: Partial<Room> = {}): Room => ({ source: C.source, owner: ANNA, type: 'public', allowed: [], denied: [], ...x })
    const ids = (r: Room) => controls(channel(C.voice), r).components.flatMap(x => x.components.map(c => (c.toJSON() as any).custom_id))
    const here = (...who: string[]) => vi.spyOn(channel(C.voice), 'members', 'get').mockReturnValue(new Map(who.map(x => [x, member(x)])) as any)
    it('offers only what would change something', () => {
      here(ANNA)
      expect(ids(room())).toEqual(['ar:type:locked', 'ar:type:private', 'ar:edit', 'ar:deny'])
      expect(ids(room({ type: 'locked' }))).toEqual(['ar:type:public', 'ar:type:private', 'ar:edit', 'ar:allow', 'ar:deny'])
      expect(ids(room({ type: 'private', denied: [BEN] }))).toEqual(['ar:type:public', 'ar:type:locked', 'ar:edit', 'ar:allow', 'ar:deny', 'ar:unblock'])
    })
    it('offers to claim the room only while the owner is away', () => { here(BEN); expect(ids(room())).toContain('ar:claim') })
    it('updates the panel after a change, and only then', async () => {
      here(ANNA)
      f.ctx.db.put('autoroom_source', C.source, G, { category: C.voiceCat, type: 'public', name: 'x', limit: 0, bitrate: 0, adminAccess: false, modRoles: [], controls: true }); f.ctx.db.put('autoroom', C.voice, G, room({ panel: '700000000000000001' }))
      const ed = vi.spyOn(channel(C.voice).messages, 'edit').mockResolvedValue({} as any); vi.spyOn(member(ANNA).voice, 'channel', 'get').mockReturnValue(channel(C.voice))
      const press = (...args: string[]) => autoroom.components!.ar!({ deferReply: async () => {}, editReply: async () => {}, isMessageComponent: () => true, isModalSubmit: () => false, isUserSelectMenu: () => false, isStringSelectMenu: () => args[0] === 'unblock', values: [BEN], member: member(ANNA) } as any, args, f.ctx)
      await press('type', 'private'); expect(ed).toHaveBeenCalledTimes(1); expect(f.ctx.db.doc<Room>('autoroom', C.voice)).toMatchObject({ type: 'private', panel: '700000000000000001' })
      await expect(press('type', 'private')).rejects.toThrow('already'); expect(ed).toHaveBeenCalledTimes(1)
      f.ctx.db.patch('autoroom', C.voice, { denied: [BEN] }); await press('unblock'); expect(f.ctx.db.doc<Room>('autoroom', C.voice)!.denied).toEqual([])
    })
  })
  it('splits long answers', () => { const l = packFields(Array.from({ length: 5 }, () => ({ name: 'q', value: 'x'.repeat(1000) }))); expect(l.map(x => x.length)).toEqual([2, 2, 1]); expect(packFields([])).toEqual([[]]) })
  it('keeps the files of a closed ticket, and leaves nothing behind when closing fails', async () => {
    const msg = { id: '600000000000000001', channel_id: C.rules, author: { id: ANNA, username: 'anna', discriminator: '0' }, content: 'Beweis', timestamp: new Date().toISOString(), embeds: [], mentions: [], mention_roles: [], type: 0, attachments: [{ id: '1', filename: 'a.png', size: 3, url: 'https://cdn.discordapp.com/a.png', proxy_url: 'x', content_type: 'image/png' }] }
    f.replies.push({ match: /^GET .channels.\d+.messages/, body: [msg] }); vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('abc'))
    f.ctx.db.put('ticket', C.rules, G, { number: 1, user: ANNA, category: 'x', topic: 't', created: 1, claimed: null, lastAt: 1, warned: null, priority: null, firstReply: null, answers: [], base: 'x' })
    const del = vi.spyOn(channel(C.rules), 'delete').mockRejectedValueOnce(Object.assign(new Error('no'), { code: 50013 }))
    await expect(closeTicket(f.ctx, g(), C.rules, BOT)).rejects.toThrow(); expect(f.ctx.db.list('ticket_closed', G)).toHaveLength(0); expect(f.ctx.db.all('SELECT id FROM files')).toHaveLength(0)
    del.mockRestore(); await closeTicket(f.ctx, g(), C.rules, BOT)
    const [t] = f.ctx.db.list<any>('ticket_closed', G); expect(t.messages[0].files[0]).toMatchObject({ name: 'a.png' }); expect(f.ctx.db.all<any>('SELECT id FROM files').map(x => x.id)).toEqual([t.messages[0].files[0].id])
  })
  const open = { number: 1, user: ANNA, category: 'x', topic: 't', created: 1, claimed: null, lastAt: 1, warned: null, priority: null, firstReply: null, answers: [{ q: 'q', a: 'secret' }], base: 'x' }
  it('stores and sends nothing that was written when transcripts are off', async () => {
    f.ctx.db.put('ticket', C.rules, G, open); f.ctx.settings.set(G, 'tickets', { ...f.ctx.settings.get(G, 'tickets'), transcripts: false, transcriptChannel: C.general })
    const dm = vi.fn(async (_: any) => {}), sent = vi.spyOn(channel(C.general), 'send').mockResolvedValue({}); vi.spyOn(f.ctx.client.users, 'fetch').mockResolvedValue({ username: 'anna', send: dm } as any)
    await closeTicket(f.ctx, g(), C.rules, BOT)
    const [t] = f.ctx.db.list<any>('ticket_closed', G); expect(t).toMatchObject({ noTranscript: true, messages: [], answers: [] }); expect(JSON.stringify(t)).not.toContain('secret')
    expect(paths('GET').filter(p => p.includes('/messages'))).toEqual([]); expect(sent).not.toHaveBeenCalled()
    expect(dm.mock.calls[0]![0].files).toEqual([]); expect(dm.mock.calls[0]![0].components[0].components).toHaveLength(5)
  })
  it('saves a rating on the first press, removes the buttons, and adds the comment later', async () => {
    const { warned: _w, base: _b, ...rest } = open; f.ctx.db.put('ticket_closed', 't', G, { ...rest, rating: null, comment: '', reason: '', messages: [] })
    const doc = () => f.ctx.db.doc<any>('ticket_closed', 't'), edit = vi.fn(async (_: any) => {}), update = vi.fn(async (_: any) => {}), showModal = vi.fn(async (_: any) => {})
    const press = (n: string, user = ANNA) => tickets.dm!.tkr!({ user: { id: user }, isButton: () => true, showModal, update, message: { edit } } as any, ['t', n], f.ctx)
    await expect(press('1', BEN)).rejects.toThrow('no longer exists'); expect(doc().rating).toBeNull()
    await press('4'); expect(doc().rating).toBe(4); expect(showModal).toHaveBeenCalledTimes(1); expect(edit.mock.calls[0]![0]).toMatchObject({ content: '', embeds: [{ description: expect.stringContaining('⭐⭐⭐⭐') }], components: [] })
    await press('1'); expect(doc().rating).toBe(4); expect(showModal).toHaveBeenCalledTimes(1); expect(update.mock.calls[0]![0].components).toEqual([])
    await tickets.dm!.tkr!({ user: { id: ANNA }, isButton: () => false, isFromMessage: () => true, update, fields: { getTextInputValue: () => 'nice' } } as any, ['t', '4'], f.ctx)
    expect(doc()).toMatchObject({ rating: 4, comment: 'nice' }); expect(update).toHaveBeenCalledTimes(2)
  })
})
describe('actions and moderation', () => {
  it('pings only people unless the message says otherwise', () => { const b = forMember({ content: `<@&${R.admin}> @everyone` }, {}); expect(b.allowedMentions).toEqual({ parse: ['users'] }); expect(b.allowed_mentions).toBeUndefined() })
  const pressed = (x: object) => { const i: any = { deferred: false, replied: false, guild: g(), guildId: G, member: member(BEN), user: { id: BEN }, channel: null, channelId: C.rules, message: { id: 'm1', components: [], edit: vi.fn(async () => {}) }, isModalSubmit: () => false, isStringSelectMenu: () => false, deferReply: vi.fn(async () => { i.deferred = true }), editReply: vi.fn(async (_: any) => ({ id: 'r1' })), followUp: vi.fn(async (_: any) => ({ id: 'r2' })), deleteReply: vi.fn(async () => {}), showModal: vi.fn(async (_: any) => {}), ...x }; return i }
  it('asks in a window first and goes on with the answers', async () => {
    const actions = [{ type: 15, conditions: [{ type: 'has_roles', role_ids: [R.member] }], text: 'no' }, { type: 20, title: 'Apply', questions: [{ label: 'Age?', needed: true }, { label: 'Why?', long: true }], channel_id: C.general, text: 'thanks' }, { type: 1, text: 'You said {answer.a}' }]
    f.ctx.db.put('actions', 'm1', G, { sets: { s1: { actions } } }); const sent = vi.spyOn(channel(C.general), 'send').mockResolvedValue({})
    const own = member(BEN)._roles, a = pressed({}); member(BEN)._roles = []
    await embeds.components!.action!(a, ['s1'], f.ctx); expect(a.showModal).not.toHaveBeenCalled(); expect(a.editReply.mock.calls[0]![0].embeds[0].description).toBe('no'); member(BEN)._roles = [...own, R.member]
    const b = pressed({}); await embeds.components!.action!(b, ['s1'], f.ctx); expect(b.deferReply).not.toHaveBeenCalled(); const w = b.showModal.mock.calls[0]![0]; expect(w).toMatchObject({ custom_id: 'actform:s1:1:', title: 'Apply' }); expect(w.components.map((c: any) => [c.label, c.component.style, c.component.required])).toEqual([['Age?', 1, true], ['Why?', 2, false]])
    const c = pressed({ isModalSubmit: () => true, fields: { getTextInputValue: (k: string) => k === 'q0' ? '20 @everyone' : '' } }); await embeds.components!.actform!(c, ['s1', '1', ''], f.ctx)
    expect((sent.mock.calls[0]![0] as any)).toMatchObject({ allowedMentions: { parse: [] }, embeds: [{ fields: [{ name: 'Age?', value: '20 @everyone' }, { name: 'Why?', value: '–' }] }] })
    expect(c.editReply.mock.calls[0]![0].embeds[0].description).toBe('thanks'); expect(c.followUp.mock.calls[0]![0].embeds[0].description).toBe('You said 20 @\u200beveryone')
    f.ctx.db.put('actions', 'm1', G, { sets: { s1: { actions: [{ type: 1, text: 'x' }] } } }); await expect(embeds.components!.actform!(c, ['s1', '1', ''], f.ctx)).rejects.toThrow('changed in the meantime')
  })
  it('checks the conditions again and hands the answers on to a channel', async () => {
    const actions = [{ type: 10, role_ids: [R.member] }, { type: 20, title: 'T', questions: [{ label: 'q' }], channel_id: null }, { type: 12, channel_id: C.general, message: { content: 'Age: {answer.a}' } }]
    f.ctx.db.put('actions', 'm1', G, { sets: { s1: { actions }, s2: { actions: [{ type: 1, text: 'x' }] } } }); const x = { isModalSubmit: () => true, fields: { getTextInputValue: () => '20' } }, posts = () => f.calls.filter(c => c.method === 'POST' && /^.webhooks/.test(c.path)), own = member(BEN)._roles
    member(BEN)._roles = []; const a = pressed(x); await embeds.components!.actform!(a, ['s1', '1', ''], f.ctx); expect(a.editReply.mock.calls[0]![0].embeds[0].description).toContain('missing'); expect(a.followUp).not.toHaveBeenCalled(); expect(posts()).toHaveLength(0)
    member(BEN)._roles = [...own, R.member]; await embeds.components!.actform!(pressed(x), ['s1', '1', ''], f.ctx); expect(JSON.stringify(posts()[0]!.body)).toContain('Age: 20')
    const two = pressed({ isStringSelectMenu: () => true, values: ['s2', 's1'] }); await expect(embeds.components!.actsel!(two, ['k'], f.ctx)).rejects.toThrow('only one entry'); expect(two.editReply).not.toHaveBeenCalled()
  })
  it('clears a menu through the press, because the message belongs to a webhook', async () => {
    f.ctx.db.put('actions', 'm1', G, { sets: { s1: { actions: [{ type: 1, text: 'x' }] } } }); const editMessage = vi.fn(async () => {}), i = pressed({ values: [BEN], webhook: { editMessage } })
    await embeds.components!.actent!(i, ['r', 's1'], f.ctx); expect(editMessage).toHaveBeenCalledWith('m1', { components: [] }); expect(i.message.edit).not.toHaveBeenCalled()
  })
  it('remembers who was chosen while a window is open', async () => {
    f.ctx.db.put('actions', 'm1', G, { sets: { s1: { actions: [{ type: 20, title: 'T', questions: [{ label: 'q' }] }, { type: 15, conditions: [{ type: 'not_self', user: { source: 'selected' } }], text: 'self' }] } } })
    const a = pressed({ values: [BEN], webhook: { editMessage: async () => {} } }); await embeds.components!.actent!(a, ['r', 's1'], f.ctx); const [, id, n, wait] = a.showModal.mock.calls[0]![0].custom_id.split(':'); expect(wait).toBeTruthy()
    const b = pressed({ isModalSubmit: () => true, fields: { getTextInputValue: () => 'x' } }); await embeds.components!.actform!(b, [id, n, wait], f.ctx); expect(b.followUp.mock.calls[0]![0].embeds[0].description).toBe('self'); expect(f.ctx.db.doc('formwait', wait)).toBeUndefined()
  })
  it('keeps the buttons of a reply working', async () => {
    const message = { content: 'more', components: [{ type: 1, components: [{ type: 2, style: 1, label: 'x', action_set_id: 'n1' }] }], actions: { n1: { actions: [{ type: 1, text: 'deep' }] } } }
    const i = pressed({}); await runActions(f.ctx, i, { actions: [{ type: 5, message }] }); expect(i.editReply.mock.calls[0]![0].components[0].components[0].custom_id).toBe('action:n1'); expect(f.ctx.db.doc<any>('actions', 'r1')).toMatchObject({ sets: message.actions, until: expect.any(Number) })
    await runActions(f.ctx, pressed({}), { actions: [{ type: 5, message, public: true }] }); expect(f.ctx.db.doc<any>('actions', 'r1').until).toBeUndefined()
    await expect(runActions(f.ctx, pressed({ user: { id: BEN, send: vi.fn() } }), { actions: [{ type: 7, message }] })).rejects.toThrow('only work when the bot')
  })
  it('fails a condition nobody could be checked against', async () => {
    const said: any[] = []
    await runActions(f.ctx, { deferred: true, guild: g(), member: member(BEN), user: { id: BEN }, channel: null, channelId: C.rules, editReply: async (x: any) => said.push(x), deleteReply: async () => {} } as any, { actions: [{ type: 15, conditions: [{ type: 'has_roles', role_ids: [R.member], user: { source: 'selected' } }] }, { type: 3, target_id: R.game }] }, [])
    expect(paths('PUT')).toHaveLength(0); expect(said[0].embeds[0].description).toContain('requirements')
  })
  it('keeps the warning when the automatic step fails', async () => {
    f.ctx.settings.set(G, 'moderation', { ...f.ctx.settings.get(G, 'moderation'), dmOnPunish: false, escalation: [{ warns: 1, action: 'kick', minutes: 1 }] })
    vi.spyOn(member(BEN), 'kick').mockRejectedValue(new Error('nein')); const notes: string[] = []
    expect(await punish(f.ctx, g(), { type: 'warn', userId: BEN, modId: OWNER, notes })).toBeGreaterThan(0); expect(notes).toHaveLength(1)
  })
  it('does not bring a deleted document back', () => { f.ctx.db.put('schedule', 's', G, { a: 1 }); f.ctx.db.del('schedule', 's'); expect(f.ctx.db.patch('schedule', 's', { b: 1 })).toBe(false); expect(f.ctx.db.list('schedule', G)).toHaveLength(0) })
})

describe('roll', () => {
  const roll = async (n: number | null) => { let text = ''; await fun.commands![0]!.run({ user: { id: ANNA, toString: () => `<@${ANNA}>` }, options: { getInteger: () => n }, reply: async (o: any) => { text = o.embeds[0].description } } as any, f.ctx); return Number(/🎲 ([\d,]+) 🎲/.exec(text)![1]!.replaceAll(',', '')) }
  it('stays between 1 and the number, 100 by default', async () => {
    const two = new Set<number>(); for (let n = 0; n < 100; n++) two.add(await roll(2)); expect([...two].sort()).toEqual([1, 2])
    for (let n = 0; n < 300; n++) { const x = await roll(null); expect(x >= 1 && x <= 100).toBe(true) }
  })
})
describe('webhook avatar', () => {
  const send = () => sendEditor(f.ctx, f.guild, C.general, { content: 'x' }), edits = () => f.calls.filter(c => c.method === 'PATCH' && /^.webhooks/.test(c.path))
  beforeEach(() => { (f.ctx.client.user as any).avatar = 'abc'; f.replies.push({ match: /^PATCH .webhooks/, body: { id: '500000000000000001', token: 'tok', avatar: 'x' } }) })
  it('is uploaded as PNG, so it stays transparent, and only again when the bot has a new one', async () => {
    const get = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('png'))
    await send(); await send(); expect(edits()).toHaveLength(1); expect(edits()[0]!.body.avatar).toMatch(/^data:image\/png;base64,/); expect(String(get.mock.calls[0]![0])).toContain('.png')
    ;(f.ctx.client.user as any).avatar = 'new'; await send(); expect(edits()).toHaveLength(2)
  })
  it('does not stop a message when the picture cannot be loaded', async () => { vi.spyOn(console, 'error').mockReturnValue(); vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline')); expect((await send()).message_id).toBeTruthy() })
})
