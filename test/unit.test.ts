import { OverwriteType, PermissionFlagsBits as P } from 'discord.js'
import { describe, expect, it } from 'vitest'
import { allowedIp, sameSite } from '../src/api/guard.ts'
import { Db } from '../src/db.ts'
import { parseEmoji } from '../src/lib/guild.ts'
import { HeatMap, RateWindow } from '../src/lib/heat.ts'
import { fill, parseDuration, renderTemplate } from '../src/lib/text.ts'
import { checkContent, messageHeat } from '../src/modules/automod.ts'
import { NAME_GAME, NAME_USER, roomName, roomOverwrites } from '../src/modules/autoroom.ts'
import { decide } from '../src/modules/buttonroles.ts'
import { nextRuns, toBody, toDiscord } from '../src/modules/embeds.ts'
import { levelOf, xpFor } from '../src/modules/levels.ts'
import { unlockBits } from '../src/modules/security.ts'
import { isOpen } from '../src/modules/tickets.ts'
import { schemas, SettingsStore } from '../src/settings.ts'

describe('review findings', () => {
  const s = { ...schemas.automod.parse({}), links: true, invites: false, allowedDomains: ['youtube.com'] }
  it('judges links by the host a browser opens', () => {
    for (const ok of ['https://youtube.com/x', '[a](https://www.youtube.com)', 'https://YouTube.com:443/?a=b', '<https://youtube.com>', '**https://youtube.com**, ok', '||https://youtube.com||', '[https://youtube.com](https://youtube.com)', '[a](https://youtube.com)[b](https://youtube.com)', 'Siehe https://youtube.com.']) expect(checkContent(ok, 0, s)).toBeNull()
    for (const bad of ['https://youtube.com@evil.com/x', 'https://youtube.com:x@evil.com', 'https://evil.com\\@youtube.com', 'https://evil.com/youtube.com', 'https://notyoutube.com', '[a](https://youtube.com\\@evil.com)', '[a](https\\://evil.com)', 'https://youtube.com(@evil.com', 'https:///youtube.com@evil.com', 'https:\\\\youtube.com@evil.com', 'https://youtube.com>@evil.com', 'https://youtube.com)evil.com', 'https://youtube.com[x](@evil.com', 'https://youtube.com%2eevil.com', 'https://youtube.com|@evil.com', 'https://youtube.com[@evil.com/x', '[a](https://youtube.com)[b](https://evil.com)', 'https://youtube.com/,https://evil.com', 'https://youtube.com/?u=https://evil.com', '||https://youtube.com||https://evil.com']) expect(checkContent(bad, 0, s)).not.toBeNull()
  })
  it('finds invites however the address is written', () => {
    const i = { ...s, links: false, invites: true }
    for (const bad of ['discord.gg/abc', 'https://discord.gg\\abc', 'https://discord.gg//abc', 'https://discord.com/%69nvite/abc', 'https://discord.com//invite/./abc', 'https://discord.gg:443/abc', 'https://discord.com/x/../invite/abc', 'https://discord.gg./abc', 'https://discord.gg:/abc', 'https://discord.com/%69nvite/abc?%ff', 'https://discord.com/%69nvite/abc%ff', 'https://discord.com/(x)/../invite/abc', 'https://discord.com/[x]/../invite/abc', 'https://discord.com/|/../invite/abc', '[a](https://discord.com/(x)/../invite/abc)/../../y', `https://discord.com/${'('.repeat(60)}/../invite/abc)/../../y`, `https://ptb.discord.com/${'('.repeat(60)}/../invite/abc)/../../y`, ...['**', '__', '~~', '||', '`'].map(w => `${w}https://discord.com/x/../invite/abc${w}/../../y`), 'https://ｄiscord.gg/abc', 'https://discord。gg/abc', '[a](https://discord.com/%2e/invite/abc)']) expect(checkContent(bad, 0, i)).toBe('Invite link')
    for (const ok of ['https://discord.com/channels/1/2', '**https://ptb.discord.com/channels/1/2**', '100% sicher', 'z.B. so/so', 'https://example.com/discord', 'C:\\Users\\x']) expect(checkContent(ok, 0, i)).toBeNull()
  })
  it('never lets a room owner open a gated room to everyone or to outsiders', () => {
    const o = roomOverwrites({ everyone: 'g', bot: 'b', staff: [], quarantine: 'q', eligible: id => id === 'friend', roleIds: new Set(['g', 'q']), source: [{ id: 'g', type: OverwriteType.Role, allow: 0n, deny: P.Connect }], room: { owner: 'o', type: 'public', allowed: ['g', 'friend', 'outsider'], denied: [] } }), of = (id: string) => o.find(x => x.id === id)
    expect(of('g')!.allow).toBe(0n); expect(of('friend')!.allow & P.Connect).toBe(P.Connect); expect(of('outsider')).toBeUndefined(); expect(of('q')!.deny & P.Connect).toBe(P.Connect)
  })
})
describe('text', () => {
  it('fills placeholders and leaves unknown ones', () => expect(fill('{user.name} {nope} {constructor}', { 'user.name': 'A' })).toBe('A {nope} {constructor}'))
  it('parses durations', () => { expect(parseDuration('1h 30m')).toBe(5_400_000); expect(parseDuration('7d')).toBe(604_800_000); for (const x of ['', '5', 'abc', '0m', '9999w']) expect(parseDuration(x)).toBeNull() })
  it('names rooms by person or game, with a number when the name is taken', () => {
    expect(roomName(NAME_USER, { username: 'Mo', game: '' }, new Set())).toBe("Mo's place")
    expect(roomName(NAME_USER, { username: 'Mo', game: '' }, new Set(["Mo's place", "Mo's place 2"]))).toBe("Mo's place 3")
    expect(roomName(NAME_GAME, { username: 'Mo', game: 'Chess' }, new Set())).toBe('Chess')
    expect(roomName(NAME_GAME, { username: 'Mo', game: '' }, new Set())).toBe("Mo's place")
    expect(roomName('{{username}}{% if dupenum > 1 %} #{{dupenum}}{% endif %}', { username: 'Mo', game: '' }, new Set(['Mo'])), 'templates saved with the older names').toBe('Mo #2')
    expect(roomName('fix', { username: 'Mo', game: '' }, new Set(['fix']))).toBe('fix')
  })
  it('supports filters, elif and reports mistakes', () => {
    expect(renderTemplate('{{ a | upper }}{% if n > 3 %}x{% elif n == 2 %}y{% else %}z{% endif %}', { a: 'q', n: 2 })).toBe('Qy')
    expect(renderTemplate('{% if a %}{% if b %}1{% else %}2{% endif %}{% endif %}3', { a: '', b: '' })).toBe('3')
    for (const bad of ['{{x}}', '{% if a %}', '{% endif %}', '{{a|foo}}']) expect(() => renderTemplate(bad, { a: 1 })).toThrow()
  })
})
describe('autoroom permissions', () => {
  const base = { everyone: 'E', bot: 'B', staff: ['S'], roleIds: new Set(['E', 'M', 'S', 'X']) }
  const room = { owner: 'O', type: 'public' as const, allowed: [], denied: ['D'] }
  const get = (l: ReturnType<typeof roomOverwrites>, id: string) => l.find(x => x.id === id)!
  it('private hides the room, owner and staff keep access', () => {
    const o = roomOverwrites({ ...base, source: [], room: { ...room, type: 'private' } })
    expect(get(o, 'E').deny).toBe(P.ViewChannel | P.Connect); expect(get(o, 'S').allow & P.Connect).toBeTruthy(); expect(get(o, 'O').allow & P.Connect).toBeTruthy(); expect(get(o, 'D')).toMatchObject({ type: OverwriteType.Member, allow: 0n })
  })
  it('a public room never opens up to people outside the member role', () => {
    const o = roomOverwrites({ ...base, source: [{ id: 'E', type: 0, allow: 0n, deny: P.Connect | P.ViewChannel }, { id: 'M', type: 0, allow: P.Connect, deny: 0n }], room })
    expect(get(o, 'E')).toMatchObject({ allow: 0n, deny: P.Connect | P.ViewChannel }); expect(get(o, 'M').allow).toBe(P.ViewChannel | P.Connect)
  })
  it('a hidden source still makes visible rooms', () => expect(get(roomOverwrites({ ...base, source: [{ id: 'E', type: 0, allow: 0n, deny: P.ViewChannel }], room }), 'E').allow).toBe(P.ViewChannel | P.Connect))
  it('denied roles are role overwrites', () => expect(get(roomOverwrites({ ...base, source: [], room: { ...room, denied: ['X'] } }), 'X').type).toBe(OverwriteType.Role))
})
describe('button roles', () => {
  it('toggles', () => { expect(decide('toggle', 'a', new Set(), ['a', 'b'])).toEqual({ add: ['a'], remove: [] }); expect(decide('toggle', 'a', new Set(['a']), ['a', 'b'])).toEqual({ add: [], remove: ['a'] }) })
  it('single swaps only roles of the panel', () => expect(decide('single', 'a', new Set(['b', 'z']), ['a', 'b'])).toEqual({ add: ['a'], remove: ['b'] }))
  it('one way modes', () => { expect(decide('add', 'a', new Set(['a']), ['a'])).toEqual({ add: [], remove: [] }); expect(decide('remove', 'a', new Set(), ['a'])).toEqual({ add: [], remove: [] }) })
  it('reads emojis', () => { expect(parseEmoji('<a:hi:123456789012345678>')).toEqual({ id: '123456789012345678', name: 'hi', animated: true }); expect(parseEmoji('🎮')).toEqual({ name: '🎮' }) })
})
describe('automod', () => {
  const s = schemas.automod.parse({ links: true, allowedDomains: ['youtube.com'], words: ['idiot*', 'c++'], capsPercent: 70 })
  it('finds what it should', () => {
    expect(checkContent('komm discord.gg/abc', 0, s)).toBe('Invite link'); expect(checkContent('https://evil.com/youtube.com', 0, s)).toMatch('evil.com'); expect(checkContent('https://user@evil.com', 0, s)).not.toBeNull()
    expect(checkContent('Du IDIOTEN', 0, s)).toBe('Forbidden word'); expect(checkContent('ich mag c++ sehr', 0, s)).toBe('Forbidden word'); expect(checkContent('HALLO IHR DA DRAUSSEN', 0, s)).toBe('Too many capitals'); expect(checkContent('x', 9, s)).toMatch('9')
  })
  it('leaves normal messages alone', () => { for (const t of ['https://www.youtube.com/watch?v=1', 'OK LOL', 'hallo zusammen', '']) expect(checkContent(t, 1, s)).toBeNull() })
  it('heat trips on a burst, not on normal chat', () => {
    const run = (gap: number) => { const h = new HeatMap(); let max = 0; for (let n = 0; n < 12; n++) max = Math.max(max, h.add('u', messageHeat({ content: 'hi', mentions: 0, attachments: 0, duplicate: n > 0 }, s.heat), s.heat.decay, n * gap)); return max }
    expect(run(300)).toBeGreaterThan(100); expect(run(8000)).toBeLessThan(100)
  })
})
describe('security', () => {
  it('counts inside the window only', () => { const w = new RateWindow(); expect([0, 1000, 2000].map(t => w.hit('a', 3, 10, t))).toEqual([false, false, true]); const v = new RateWindow(); expect([0, 6000, 12000].map(t => v.hit('a', 3, 10, t))).toEqual([false, false, false]); expect(v.hit('a', 0, 10)).toBe(false) })
  it('unlock gives back exactly the old lock bits and keeps other edits', () => {
    const before = { allow: P.SendMessages, deny: P.Connect }, now = { allow: P.EmbedLinks, deny: P.SendMessages | P.Connect | P.AddReactions }
    expect(unlockBits(now, before)).toEqual({ allow: P.EmbedLinks | P.SendMessages, deny: P.Connect })
  })
})
describe('panel access', () => {
  it('only lets the home network in', () => { const c = '192.168.1.0/24,10.0.5.1/32'; expect(allowedIp('192.168.1.20', c)).toBe(true); expect(allowedIp('::ffff:10.0.5.1', c)).toBe(true); for (const x of ['192.168.179.1', '10.0.5.100', '8.8.8.8', 'fe80::1', '']) expect(allowedIp(x, c)).toBe(false) })
  it('blocks other websites', () => {
    const host = '192.168.1.52:8080'
    expect(sameSite({ host }, 'GET', [])).toBe(true); expect(sameSite({ host, origin: `http://${host}` }, 'POST', [])).toBe(true)
    expect(sameSite({ host, origin: 'https://evil.com' }, 'POST', [])).toBe(false); expect(sameSite({ host, origin: 'null' }, 'POST', [])).toBe(false); expect(sameSite({ host: 'evil.com' }, 'GET', [])).toBe(false); expect(sameSite({ host, 'sec-fetch-site': 'cross-site' }, 'DELETE', [])).toBe(false)
  })
})
describe('embeds', () => {
  it('routes actions and refuses them on foreign webhooks', () => { const b = { type: 1, components: [{ type: 2, style: 1, label: 'x', action_set_id: 'abc' }] }; expect(toDiscord(b, true)).toEqual({ type: 1, components: [{ type: 2, style: 1, label: 'x', custom_id: 'action:abc' }] }); expect(() => toDiscord(b, false)).toThrow() })
  it('leaves content out of Components V2 messages', () => { const b = toBody({ flags: 32768, content: 'x', components: [{ type: 10, content: 'Hi {server.name}' }] }, true, { 'server.name': 'S' }); expect(b).not.toHaveProperty('content'); expect(b.components[0].content).toBe('Hi S') })
  const plan = { cron_expression: '0 12 * * *', cron_timezone: 'Europe/Berlin', cron_interval: 2, start_at: '2027-03-26T00:00:00Z', end_at: null, run_times: null }
  it('keeps every other day at noon local time across the clock change', () => expect(nextRuns(plan, new Date('2027-03-26T00:00:00Z'), 3).map(d => d.toISOString())).toEqual(['2027-03-26T11:00:00.000Z', '2027-03-28T10:00:00.000Z', '2027-03-30T10:00:00.000Z']))
  it('weekly intervals keep all days of a week', () => expect(nextRuns({ ...plan, cron_expression: '0 12 ? * 1,4', start_at: '2027-01-04T00:00:00Z' }, new Date('2027-01-04T00:00:00Z'), 3).map(d => d.toISOString().slice(0, 10))).toEqual(['2027-01-04', '2027-01-07', '2027-01-18']))
  it('stops at the end and with single dates', () => { expect(nextRuns({ ...plan, end_at: '2027-03-27T00:00:00Z' }, new Date('2027-03-26T00:00:00Z'), 5)).toHaveLength(1); expect(nextRuns({ ...plan, cron_expression: null, run_times: ['2027-01-02T00:00:00Z', '2026-01-01T00:00:00Z'] }, new Date('2026-12-24T00:00:00Z'), 5)).toHaveLength(1) })
})
describe('tickets', () => {
  const h = (from: string, to: string, open = true) => ({ enabled: true, text: '', days: Array.from({ length: 7 }, () => ({ open, from, to })) })
  it('knows opening hours, also past midnight', () => {
    expect(isOpen(h('09:00', '17:00'), new Date('2026-12-24T11:00:00Z'))).toBe(true); expect(isOpen(h('09:00', '17:00'), new Date('2026-12-24T17:00:00Z'))).toBe(false)
    expect(isOpen(h('20:00', '02:00'), new Date('2026-12-24T00:30:00Z'))).toBe(true); expect(isOpen(h('20:00', '02:00'), new Date('2026-12-24T12:00:00Z'))).toBe(false); expect(isOpen(h('00:00', '23:59', false))).toBe(false)
  })
})
describe('levels', () => it('inverts the curve', () => { expect(levelOf(0).level).toBe(0); expect(levelOf(xpFor(0)).level).toBe(1); expect(levelOf(xpFor(0) + xpFor(1) - 1).level).toBe(1) }))
describe('storage', () => {
  it('stores documents and settings', () => {
    const db = new Db(':memory:'); db.put('a', '1', 'g', { x: 1 }); db.put('a', '1', 'g', { x: 2 }); expect(db.list('a', 'g')).toEqual([{ id: '1', x: 2 }]); expect(db.list('a', 'other')).toEqual([])
    const s = new SettingsStore(db); expect(s.get('g', 'security').enabled).toBe(false); expect(() => s.set('g', 'levels', { xpMin: -1 })).toThrow(); s.set('g', 'levels', { enabled: true }); expect(new SettingsStore(db).get('g', 'levels')).toMatchObject({ enabled: true, xpMin: 15 })
  })
  it('every module that can act is off by default', () => { for (const [k, s] of Object.entries(schemas)) if (k !== 'moderation' && k !== 'giveaways') expect((s.parse({}) as { enabled: boolean }).enabled, k).toBe(false) })
})
