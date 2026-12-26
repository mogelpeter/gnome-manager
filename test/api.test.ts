import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loggedIn } from './login.ts'
import { baseVars, forgetParked } from '../src/lib/guild.ts'
import { ANNA, BEN, C, type Call, fake, G, R } from './fake.ts'

let f: ReturnType<typeof fake>, app: Awaited<ReturnType<typeof loggedIn>>
beforeEach(async () => { f = fake(); app = await loggedIn(f.ctx, { allow: '192.168.1.0/24', names: ['panel.local'], web: 'none' }) })
const req = async (method: string, url: string, body?: unknown, o: { ip?: string; headers?: object } = {}) => { const r = await app.inject({ method: method as 'GET', url, payload: body as object, remoteAddress: o.ip ?? '192.168.1.20', headers: { host: '192.168.1.52:8080', ...o.headers } }); return { code: r.statusCode, body: r.body && r.headers['content-type']?.toString().includes('json') ? r.json() : r.body } }
const g = (m: string, u: string, b?: unknown) => req(m, `/p/g/${G}${u}`, b)
const sent = (m: string, p: RegExp) => f.calls.filter((c: Call) => c.method === m && p.test(c.path))

describe('access', () => {
  it('serves the home network only', async () => { expect((await req('GET', '/p/guilds')).code).toBe(200); expect((await req('GET', '/p/guilds', undefined, { ip: '10.0.5.10' })).code).toBe(403); expect((await req('GET', '/p/guilds', undefined, { ip: '8.8.8.8' })).code).toBe(403) })
  it('does not trust a forwarded address', async () => { expect((await req('GET', '/p/guilds', undefined, { ip: '8.8.8.8', headers: { 'x-forwarded-for': '192.168.1.20' } })).code).toBe(403) })
  it('refuses other websites and DNS rebinding', async () => {
    expect((await req('GET', '/p/guilds', undefined, { headers: { host: 'evil.example' } })).code).toBe(403)
    expect((await req('POST', `/p/g/${G}/security/lockdown`, { on: true }, { headers: { origin: 'https://evil.example' } })).code).toBe(403)
    expect((await req('POST', `/p/g/${G}/security/lockdown`, { on: true }, { headers: { 'sec-fetch-site': 'cross-site' } })).code).toBe(403)
    expect(f.calls).toHaveLength(0)
  })
})

describe('reading', () => {
  it.each(['overview', 'events?kind=', 'server', 'channels', 'voice', 'roles', 'members', `members/${ANNA}`, 'cases', 'autoroom', 'panels', 'commands', 'tickets', 'security', 'levels', 'emojis', 'messages', 'messages/vars', 'schedules', 'stickies', ...['welcome', 'logs', 'moderation', 'automod', 'levels', 'tickets', 'security', 'verify'].map(m => `settings/${m}`)])('%s answers', async u => expect((await g('GET', `/${u}`)).code).toBe(200))
  it('shows who is in which voice channel', async () => { const v = (await g('GET', '/voice')).body; expect(v).toHaveLength(1); expect(v[0].channel).toBe(C.voice); expect(v[0].members.map((m: any) => [m.name, m.streaming, m.mute])).toEqual([['anna', true, false], ['ben', false, true]]) })
  it('names an unknown server, channel and member', async () => { expect((await req('GET', '/p/g/1/overview')).body.error).toBe('Server not found.'); expect((await g('PATCH', '/channels/999999999999999999', { name: 'x' })).body.error).toBe('Channel not found.') })
})

describe('changing', () => {
  it('defuses pings hidden in member names', () => { const m = f.guild.members.cache.get(BEN)!; m.nickname = `@everyone <@&${R.admin}>`; const n = String(baseVars(f.guild, m)['user.name']); expect(n).not.toContain('@everyone'); expect(n).not.toContain('<@') })
  it('sends only the edited channel fields', async () => { expect((await g('PATCH', `/channels/${C.general}`, { name: 'neu' })).code).toBe(200); const b = sent('PATCH', /channels\/3/)[0]!.body; expect(b.name).toBe('neu'); expect(b.topic).toBeUndefined(); expect(b.parent_id).toBeUndefined() })
  it('keeps channel permissions when moving to another category', async () => { await g('PUT', '/channels/order', [{ id: C.rules, parent: C.cat, position: 0 }]); expect(sent('PATCH', /guilds\/\d+\/channels/)[0]!.body).toEqual([{ id: C.rules, position: 0, parent_id: C.cat, lock_permissions: false }]) })
  it('rejects contradicting permissions', async () => expect((await g('PUT', `/channels/${C.general}/overwrites`, [{ id: G, type: 0, allow: '1024', deny: '1024' }])).code).toBe(400))
  it('moves and disconnects people', async () => { await g('PATCH', `/voice/${ANNA}`, { channel: C.source }); await g('PATCH', `/voice/${ANNA}`, { channel: null }); expect(sent('PATCH', /members/).map(c => c.body.channel_id)).toEqual([C.source, null]) })
  it('gives and takes one role at a time', async () => {
    expect((await g('PUT', `/members/${BEN}/roles/${R.game}`)).code).toBe(200); expect((await g('DELETE', `/members/${BEN}/roles/${R.game}`)).code).toBe(200); expect(f.calls.map(c => `${c.method} ${c.path}`)).toEqual(['PUT', 'DELETE'].map(m => `${m} /guilds/${G}/members/${BEN}/roles/${R.game}`))
    f.calls.length = 0; for (const r of [R.admin, G, '1']) for (const m of ['PUT', 'DELETE']) expect((await g(m, `/members/${BEN}/roles/${r}`)).code, r).toBe(400); expect(f.calls).toHaveLength(0)
  })
  it('cannot hand out a role above its own', async () => { const r = await g('PATCH', `/members/${BEN}`, { roles: [R.admin] }); expect(r.code).toBe(400); expect(f.calls).toHaveLength(0) })
  it('a new ban replaces the expiry of an older one', async () => {
    f.replies.push({ match: /^GET .users/, body: { id: BEN, username: 'ben', discriminator: '0', avatar: null } })
    for (const minutes of [10, null]) expect((await g('POST', '/punish', { user: BEN, type: 'ban', minutes })).code).toBe(200)
    expect(f.ctx.db.all("SELECT expires FROM cases WHERE type='ban' AND active=1")).toEqual([{ expires: null }])
  })
  it('parks personal channel permissions during quarantine and returns them', async () => {
    const c = f.guild.channels.cache.get(C.rules) as any; c.permissionOverwrites._add({ id: BEN, type: 1, allow: '3072', deny: '0' })
    f.replies.push({ match: /^POST .guilds.\d+.roles/, body: { id: '200000000000000009', name: 'Quarantine', position: 1, color: 0, colors: { primary_color: 0 }, permissions: '0' } })
    expect((await g('POST', `/security/quarantine/${BEN}`, {})).code).toBe(200); expect(sent('DELETE', new RegExp(`${C.rules}/permissions/${BEN}`))).toHaveLength(1); c.permissionOverwrites.cache.delete(BEN)
    expect((await g('DELETE', `/security/quarantine/${BEN}`)).code).toBe(200); expect(sent('PUT', new RegExp(`${C.rules}/permissions/${BEN}`))[0]!.body).toEqual({ type: 1, allow: '3072', deny: '0' })
  })
  it('does not return access that was taken away or changed during quarantine', async () => {
    const c = f.guild.channels.cache.get(C.rules) as any; f.replies.push({ match: /^POST .guilds.\d+.roles/, body: { id: '200000000000000009', name: 'Quarantine', position: 1, color: 0, colors: { primary_color: 0 }, permissions: '0' } })
    const add = () => c.permissionOverwrites._add({ id: BEN, type: 1, allow: '3072', deny: '0' }), puts = () => sent('PUT', new RegExp(`permissions/${BEN}`))
    add(); await g('POST', `/security/quarantine/${BEN}`, {}); c.permissionOverwrites.cache.delete(BEN); forgetParked(f.ctx, G, BEN, C.rules); await g('DELETE', `/security/quarantine/${BEN}`); expect(puts()).toHaveLength(0)
    add(); await g('POST', `/security/quarantine/${BEN}`, {}); add(); await g('DELETE', `/security/quarantine/${BEN}`); expect(puts()).toHaveLength(0)
  })
  it('checks settings before storing them', async () => { expect((await g('PUT', '/settings/automod', { maxMentions: 'viele' })).code).toBe(400); const v = (await g('GET', '/settings/automod')).body; expect((await g('PUT', '/settings/automod', { ...v, invites: true })).body.invites).toBe(true) })
  it('checks autoroom sources and templates', async () => {
    const b = { channel: C.source, category: C.voiceCat, type: 'public', name: '{{username}}', limit: 0, bitrate: 0, adminAccess: true, modRoles: [], controls: true }
    expect((await g('PUT', '/autoroom', { ...b, channel: C.general })).code).toBe(400)
    expect((await g('PUT', '/autoroom', { ...b, name: '{% if x' })).code).toBe(400)
    expect((await g('PUT', '/autoroom', b)).code).toBe(200)
    expect((await g('GET', '/autoroom')).body.sources).toHaveLength(1)
  })
  it('publishes a button role panel', async () => {
    f.replies.push({ match: /^POST .*messages/, body: { id: '400000000000000001', channel_id: C.rules, author: { id: '1', username: 'x', discriminator: '0' }, content: '', timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [], type: 0 } })
    const b = { name: 'P', channel: C.rules, title: 'T', text: 'x', color: 1, image: '', mode: 'toggle', layout: 'buttons', requiredRole: null, items: [{ role: R.game, label: '', emoji: '🎮', style: 1, description: '' }] }
    const { id } = (await g('POST', '/panels', b)).body; const r = await g('POST', `/panels/${id}/publish`, {})
    expect(r).toMatchObject({ code: 200 }); expect(sent('POST', /messages/)).toHaveLength(1); expect((await g('GET', '/panels')).body[0].message).toBe('400000000000000001')
  })
  it('stores custom commands once per name', async () => { const b = { name: 'regeln', description: '', text: 'x', saved: null, ephemeral: false, role: null, toggleRole: null, enabled: true }; expect((await g('POST', '/commands', b)).code).toBe(200); expect((await g('POST', '/commands', b)).code).toBe(400); expect((await g('POST', '/commands', { ...b, name: 'Groß Falsch' })).code).toBe(400) })
  it('saves messages with their earlier versions', async () => {
    const m = (await g('POST', '/messages', { name: 'A', data: { content: '1' } })).body.id; expect((await g('PUT', `/messages/${m}`, { name: 'A', data: { content: '1' } })).code).toBe(200); expect((await g('GET', `/messages/${m}`)).body.versions).toEqual([])
    await g('PUT', `/messages/${m}`, { name: 'B', data: { content: '2' } }); const d = (await g('GET', `/messages/${m}`)).body; expect(d).toMatchObject({ name: 'B', data: { content: '2' } }); expect(d.versions.map((v: any) => [v.name, v.data.content])).toEqual([['A', '1']])
    await g('PUT', `/messages/${m}`, { name: 'C' }); expect((await g('GET', `/messages/${m}`)).body).toMatchObject({ name: 'C', data: { content: '2' }, versions: [{}] })
    expect((await g('POST', '/messages', { name: ' ', data: {} })).body.error).toContain('Please enter a name.'); expect((await g('POST', '/messages', { name: 'x', data: { embeds: 'no' } })).code).toBe(400)
    await g('DELETE', `/messages/${m}`); expect((await g('GET', '/messages')).body).toEqual([]); expect((await g('GET', `/messages/${m}`)).code).toBe(400)
  })
  it('passes messages on by link and by file', async () => {
    const { id } = (await g('POST', '/messages/share', { data: { content: 'Hi' } })).body; expect((await g('GET', `/messages/share/${id}`)).body).toEqual({ data: { content: 'Hi' } }); f.ctx.db.patch('shared', id, { until: 1 }); expect((await g('GET', `/messages/share/${id}`)).body.error).toContain('expired')
    f.ctx.db.put('shared', 'other', '999', { data: {}, until: Date.now() + 1e6 }); expect((await g('GET', '/messages/share/other')).code).toBe(400)
    expect((await g('POST', '/messages/import', { messages: [{ name: '', data: { content: 'a' } }, { name: 'B', data: { content: 'b' } }] })).body).toEqual({ count: 2 }); expect((await g('GET', '/messages/export')).body.messages.map((m: any) => m.name).sort()).toEqual(['B', 'Imported']); expect((await g('POST', '/messages/import', { messages: [] })).code).toBe(400)
  })
  it('says what will be sent in a month', async () => {
    const m = (await g('POST', '/messages', { name: 'A', data: { content: '1' } })).body.id, from = new Date(Date.now() + 864e5), to = new Date(+from + 7 * 864e5), q = (a: Date, b: Date) => `/schedules/runs?from=${a.toISOString()}&to=${b.toISOString()}`
    await g('POST', '/schedules', { name: 'Daily', saved: m, channel: C.general, cron: '0 9 * * *' }); await g('POST', '/schedules', { name: 'Off', saved: m, channel: C.general, cron: '0 9 * * *', enabled: false })
    const r = (await g('GET', q(from, to))).body; expect(r).toHaveLength(7); expect(r[0].name).toBe('Daily'); expect((await g('GET', q(from, new Date(+from + 90 * 864e5)))).code).toBe(400); expect((await g('GET', '/schedules/runs')).code).toBe(400)
  })
  it('shows where a webhook belongs without giving its key away', async () => {
    f.replies.unshift({ match: /^GET .webhooks.55555555555555555.abcdefghijk/, body: { id: '55555555555555555', name: 'News', guild_id: G, channel_id: C.general, token: 'abcdefghijk', application_id: null } })
    const r = await g('POST', '/messages/webhook', { webhook: { id: '55555555555555555', token: 'abcdefghijk' } }); expect(r.body).toMatchObject({ name: 'News', guildName: 'Testserver', mine: false }); expect(JSON.stringify(r.body)).not.toContain('abcdefghijk'); expect((await g('POST', '/messages/webhook', { webhook: null })).code).toBe(400)
  })
  it('reads messages the earlier editor stored', async () => {
    f.ctx.db.put('saved', 'old', G, { name: 'Old', description: null, updated_at: '2026-01-01T00:00:00.000Z', versions: [], data: { content: null, embeds: [{ id: 5, title: 'Hello', fields: [] }], components: [{ id: 1, type: 1, components: [{ id: 2, type: 2, style: 1, label: 'x', action_set_id: 'a1' }] }], actions: { a1: { actions: [{ type: 1, id: 3, text: 'hi' }] } }, flags: null } })
    expect((await g('GET', '/messages')).body[0]).toMatchObject({ id: 'old', text: 'Hello', used: 0, blocks: false }); const { data } = (await g('GET', '/messages/old')).body; expect((await g('PUT', '/messages/old', { name: 'Old', data })).code).toBe(200)
    expect((await g('POST', '/messages/send', { channel: C.general, data })).body).toEqual({ channel: C.general, message: '400000000000000002', files: [], published: true }); expect(sent('POST', /^.webhooks/)[0]!.body.components[0].components[0].custom_id).toBe('action:a1'); expect(f.ctx.db.doc('actions', '400000000000000002')).toBeTruthy()
  })
  it('keeps the description of a message, and says nothing about files that did not change', async () => {
    f.ctx.db.put('saved', 'd', G, { name: 'Old', description: 'Rules', updated_at: '2026-01-01T00:00:00.000Z', versions: [], data: { content: 'a' } }); await g('PUT', '/messages/d', { name: 'New' }); expect(f.ctx.db.doc('saved', 'd')).toMatchObject({ name: 'New', description: 'Rules' })
    const b = { channel: C.general, message: '400000000000000002', data: { content: 'x' } }; await g('POST', '/messages/send', b); await g('POST', '/messages/send', { ...b, keep: ['400000000000000009'] }); await g('POST', '/messages/send', { ...b, keep: [] })
    expect(sent('PATCH', /^.webhooks/).map(c => c.body.attachments)).toEqual([undefined, [{ id: '400000000000000009' }], []])
  })
  it('sends through a webhook without storing its address, and refuses what it cannot do', async () => {
    const webhook = { id: '700000000000000001', token: 'abcdefghijkl' }, data = { content: 'Hi {server.name}', username: 'Me' }
    expect((await g('POST', '/messages/send', { webhook, data })).code).toBe(200); const c = sent('POST', /webhooks.700/)[0]!; expect(c.body).toMatchObject({ content: 'Hi Testserver', username: 'Me' }); expect(JSON.stringify(f.ctx.db.all('SELECT json FROM docs'))).not.toContain(webhook.token)
    expect((await g('POST', '/messages/send', { webhook: { id: '700000000000000001', token: 'a/../../users/@me' }, data })).code).toBe(400)
    expect((await g('POST', '/messages/send', { webhook, data: { components: [{ type: 1, components: [{ type: 2, label: 'x', action_set_id: 'a' }] }] } })).body.error).toContain('only work when the bot sends'); expect((await g('POST', '/messages/send', { data })).body.error).toBe('Choose a channel.')
  })
  it('loads a message from Discord with what its buttons do', async () => {
    const m = '400000000000000077'; f.replies.push({ match: new RegExp(`^GET .*messages.${m}`), body: { id: m, channel_id: C.general, webhook_id: '1', author: { username: 'Gnome' }, content: 'x', flags: 64, embeds: [{ type: 'rich', title: 'T' }, { type: 'link' }], attachments: [{ id: '9', filename: 'a.png', size: 3, url: 'https://cdn/x' }], components: [{ type: 1, components: [{ type: 2, style: 1, label: 'b', custom_id: 'action:s1' }] }, { type: 1, components: [{ type: 3, custom_id: 'actsel:r:zz', options: [{ label: 'o', value: 's2' }] }] }] } })
    f.ctx.db.put('actions', m, G, { sets: { s1: { actions: [{ type: 1, text: 'hi' }] } } })
    const r = (await g('POST', '/messages/load', { channel: C.general, message: m })).body; expect(r.own).toBe(false); expect(r.data.embeds).toEqual([{ title: 'T' }]); expect(r.data.components[0].components[0].action_set_id).toBe('s1'); expect(r.data.components[1].components[0]).toMatchObject({ reset_selection: true, options: [{ action_set_id: 's2' }] }); expect(r.data.actions.s1.actions).toHaveLength(1); expect(r.files).toEqual([{ id: '9', name: 'a.png', size: 3, url: 'https://cdn/x' }]); expect(r.data.flags).toBe(0)
    vi.spyOn(f.ctx.client.guilds.cache.get(G)!.channels, 'fetch').mockResolvedValue({ id: C.general, isThread: () => true, parentId: C.rules } as never); f.replies.push({ match: new RegExp(`^GET .channels.${C.rules}.webhooks`), body: [{ id: '1', application_id: f.ctx.client.application.id }] }); expect((await g('POST', '/messages/load', { channel: C.general, message: m })).body.own).toBe(true); vi.restoreAllMocks()
  })
  it('plans messages and keeps some at the end of a channel', async () => {
    const saved = (await g('POST', '/messages', { name: 'A', data: { content: '1' } })).body.id, b = { name: 'Daily', saved, channel: C.general, cron: '0 9 * * *', every: 2, zone: 'Europe/Berlin' }
    const x = (await g('POST', '/schedules', b)).body.id, l = (await g('GET', '/schedules')).body; expect(l[0]).toMatchObject({ id: x, cron: '0 9 * * *', every: 2, enabled: true }); expect(l[0].next).toHaveLength(4); expect(Date.parse(l[0].next[1]) - Date.parse(l[0].next[0])).toBeGreaterThan(46 * 36e5)
    expect((await g('POST', '/schedules', { ...b, cron: null, times: ['2020-01-01T00:00:00.000Z'] })).body.error).toBe('There is no date left in the future.'); expect((await g('POST', '/schedules/preview', { cron: 'nonsense' })).code).toBe(400); expect((await g('POST', '/schedules/preview', { times: [new Date(Date.now() + 6e4).toISOString()] })).body).toHaveLength(1); expect((await g('POST', '/schedules', { ...b, saved: 'nope' })).code).toBe(400)
    expect((await g('PUT', `/schedules/${x}`, { ...b, enabled: false })).code).toBe(200); expect((await g('GET', '/schedules')).body[0].next).toEqual([]); expect((await g('POST', `/schedules/${x}/run`)).code).toBe(200); expect(sent('POST', /^.webhooks/)).toHaveLength(1)
    const s = (await g('POST', '/stickies', { name: 'S', saved, channel: C.general, cooldown: 15, enabled: false })).body.id; expect((await g('GET', '/stickies')).body[0]).toMatchObject({ id: s, cooldown: 15 }); expect((await g('POST', '/stickies', { name: 'S', saved, channel: C.cat, cooldown: 15, enabled: false })).code).toBe(400); expect((await g('GET', '/messages')).body[0].used).toBe(2)
    for (const p of [`/schedules/${x}`, `/stickies/${s}`]) expect((await g('DELETE', p)).code).toBe(200); expect((await g('GET', '/schedules')).body).toEqual([])
  })
})
