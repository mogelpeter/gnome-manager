import { describe, expect, it } from 'vitest'
import { trouble } from '../src/lib/trouble.ts'
import { nextRuns, toBody } from '../src/modules/embeds.ts'
import { BLOCKS, blank, born, copyOf, cronOf, embedded, emojiOf, emojiText, finish, fromAnsi, isBlocks, onlyEmojis, readMessages, restyle, toAnsi, messageLink, normal, planOf, problems, setsIn, shown, T, toBlocks, toClassic, unfinished, webhookLink } from '../web/src/editor/model.ts'
import { tidy } from '../web/src/tidy.ts'

const full = () => normal({ content: 'Hi', embeds: [{ title: 'T', url: 'https://x.y', description: 'D', color: 5, author: { name: '' }, footer: { text: 'F' }, image: { url: 'https://x/i.png' }, thumbnail: { url: '' }, fields: [{ name: 'a', value: 'b', inline: true }] }], components: [{ type: 1, components: [{ type: 2, style: 1, label: 'B', action_set_id: 's1' }] }, { type: 1, components: [{ type: 3, options: [{ label: 'o', action_set_id: 's2' }] }] }], actions: { s1: { actions: [{ type: 1, text: 'x' }] }, s2: { actions: [{ type: 1, text: 'y' }] }, gone: { actions: [] } } })
describe('the message editor', () => {
  it('reads what an earlier version stored', () => { expect(normal({ content: null, embeds: null, components: undefined, flags: null, tts: false })).toMatchObject({ content: '', embeds: [], components: [], actions: {}, flags: 0, tts: false }) })
  it('leaves out empty parts and unused actions, and changes nothing else', () => {
    const d = finish(full()), e = d.embeds[0]; expect(e.author).toBeUndefined(); expect(e.thumbnail).toBeUndefined(); expect(e).toMatchObject({ title: 'T', footer: { text: 'F' }, image: { url: 'https://x/i.png' } }); expect(Object.keys(d.actions)).toEqual(['s1', 's2']); expect(finish({ ...full(), other: 1 }).other).toBe(1)
  })
  it('copies buttons with actions of their own', () => { const d = full(), r = copyOf(d.components[0], d.actions), id = r.part.components[0].action_set_id; expect(id).not.toBe('s1'); expect(r.actions[id]).toEqual(d.actions.s1); expect(r.actions[id]).not.toBe(d.actions.s1); expect(id).toMatch(/^\w+$/) })
  it('turns into blocks and back without losing texts or buttons', () => {
    const b = toBlocks(full()); expect(isBlocks(b)).toBe(true); expect(b.content).toBe(''); expect(b.embeds).toEqual([]); expect(b.components.map((c: any) => c.type)).toEqual([T.text, T.container, T.row, T.row]); expect(problems(b, [])).toEqual([])
    const back = toClassic(b); expect(isBlocks(back)).toBe(false); expect(back.content).toBe('Hi'); expect(back.embeds[0]).toMatchObject({ color: 5, image: { url: 'https://x/i.png' } }); expect(back.embeds[0].description).toContain('D'); expect([...setsIn(back.components)]).toEqual(['s1', 's2'])
    const body = toBody(finish(b), true, {}); expect(body.flags & BLOCKS).toBeTruthy(); expect(body.content).toBeUndefined(); expect(body.components[1]).toMatchObject({ type: 17, accent_color: 5 })
  })
  it('says what Discord would refuse', () => {
    expect(problems(full(), [])).toEqual([]); expect(problems(blank(), [])).toEqual(['The message is still empty.']); expect(problems(blank(), ['a.png'])).toEqual([]); expect(problems({ ...blank(), content: 'x'.repeat(2001) }, [])).toEqual(['Text: 2001 of at most 2000 characters'])
    const d = full(); d.actions.s1.actions = []; d.embeds[0].fields.push({ name: '', value: '' }); d.components.push({ type: 1, components: [] }, { type: 1, components: [{ type: 2, style: 5, label: 'L', url: 'javascript:alert(1)' }] }); const p = problems(d, []).join('\n'); for (const x of ['“B” does nothing', 'Field 2', 'no buttons', '“L” needs an address']) expect(p).toContain(x)
  })
  it('handles menus with three dots and sections that fold out', () => {
    const d = normal({ flags: BLOCKS, components: [{ type: T.folds, items: [{ label: 'A', description: '', components: [{ type: T.text, content: 'x' }, { type: T.row, components: [{ type: T.more, groups: [{ label: '', components: [{ type: T.entry, label: 'Go', style: 1 }, { type: T.entry, label: 'Web', style: 3, url: 'https://x.y' }] }] }] }] }] }] })
    const [id] = [...setsIn(d.components)]; expect(id).toBeTruthy(); expect(problems(d, [])).toEqual(['The button “Go” does nothing yet.']); d.actions[id!] = { actions: [{ type: 1, text: 'hi' }] }; expect(problems(d, [])).toEqual([])
    const [c] = toBody(finish(d), true, {}).components; expect(c.items[0].description).toBeUndefined(); const g = c.items[0].components[1].components[0].groups[0]; expect(g.label).toBeUndefined(); expect(g.components).toEqual([{ type: 26, style: 1, label: 'Go', custom_id: `action:${id}` }, { type: 26, style: 3, label: 'Web', url: 'https://x.y' }])
    d.components[0].items[0].label = ' '; expect(problems(d, []).join()).toContain('fold-out section'); const r = copyOf(d.components[0], d.actions); expect([...setsIn([r.part])][0]).not.toBe(id)
  })
  it('wants questions to come first', () => { const d = full(), q = { type: 20, title: 'T', questions: [{ label: 'q' }], channel_id: '1' }; d.actions.s1.actions = [{ type: 10, permissions: '8' }, q, { type: 1, text: 'x' }]; expect(problems(d, [])).toEqual([]); d.actions.s1.actions = [{ type: 1, text: 'x' }, q]; expect(problems(d, []).join()).toContain('have to come first') })
  it('says when answers would be lost', () => { const d = full(), q = { type: 20, title: 'T', questions: [{ label: 'q' }] }; d.actions.s1.actions = [q]; expect(problems(d, []).join()).toContain('Nobody gets to see'); d.actions.s1.actions = [q, { type: 11, channel_id: '1', text: '{answer.a}' }]; expect(problems(d, [])).toEqual([]) })
  it('checks the numbers of a menu', () => {
    const menu = (x: object, actions: any[] = [{ type: 1, text: 'x' }]) => problems(normal({ content: 'x', components: [{ type: T.row, components: [{ type: T.select, options: [{ label: 'a', action_set_id: 'a' }, { label: 'b', action_set_id: 'a' }], ...x }] }], actions: { a: { actions } } }), []).join()
    expect(menu({})).toBe(''); expect(menu({ max_values: 2 })).toBe(''); for (const x of [{ min_values: 2 }, { max_values: 3 }, { options: [{ label: 'a', action_set_id: 'a', default: true }, { label: 'b', action_set_id: 'a', default: true }] }]) expect(menu(x)).toContain('do not fit together')
    const q = [{ type: 20, title: 'T', questions: [{ label: 'q' }], channel_id: '1' }]; expect(menu({}, q)).toBe(''); expect(menu({ max_values: 2 }, q)).toContain('Questions in a window')
  })
  it('keeps names and menu entries when blocks become a normal message', () => {
    const d = toClassic(normal({ flags: BLOCKS, components: [{ type: T.container, components: [{ type: T.folds, items: [{ label: 'Why?', components: [{ type: T.text, content: 'Because' }] }] }] }, { type: T.row, components: [{ type: T.more, groups: [{ components: [{ type: T.entry, label: 'Go', style: 1, action_set_id: 'a' }, { type: T.entry, label: 'Web', style: 3, url: 'https://x.y' }] }] }] }], actions: { a: { actions: [{ type: 1, text: 'x' }] } } }))
    expect(d.embeds[0].description).toBe('**Why?**\nBecause'); expect(d.components[0].components).toMatchObject([{ type: 2, style: 2, label: 'Go', action_set_id: 'a' }, { type: 2, style: 5, url: 'https://x.y' }]); expect(problems(d, [])).toEqual([])
  })
  it('cleans messages inside of actions too', () => { const d = full(); d.actions.s1.actions = [{ type: 5, message: { content: 'x', embeds: [{ title: 'a', author: { name: '' } }], components: [], actions: { gone: { actions: [] } } } }]; const m = finish(d).actions.s1.actions[0].message; expect(m.embeds[0].author).toBeUndefined(); expect(m.actions).toEqual({}) })
  it('keeps colors at their letters', () => {
    const ink = [{ f: 31 }, { f: 31 }, {}, { b: 41, bold: true }], s = toAnsi('ab c', ink); expect(s).toBe('\u001b[31mab\u001b[0m \u001b[1;41mc\u001b[0m'); expect(fromAnsi(s)).toEqual({ text: 'ab c', ink })
    expect(restyle('ab c', 'aXb c', ink)).toEqual([{ f: 31 }, { f: 31 }, { f: 31 }, {}, { b: 41, bold: true }]); expect(restyle('ab c', 'c', ink)).toEqual([{ b: 41, bold: true }]); expect(restyle('aa', 'aaa', [{ f: 31 }, {}])).toHaveLength(3)
  })
  it('reads files, IDs and emojis', () => {
    expect(readMessages({ messages: [{ name: 'A', data: { content: 'x' } }] })).toMatchObject([{ name: 'A', data: { content: 'x' } }]); expect(readMessages([{ embeds: [{ title: 't' }] }])).toHaveLength(1); expect(readMessages({ backups: [{ name: 'B', messages: [{ data: { content: 'y' } }] }] })).toMatchObject([{ name: 'B' }]); expect(readMessages({ data: { embeds: ['x'] } })).toEqual([]); expect(readMessages(null)).toEqual([])
    expect(born('<@175928847299117063>')?.toISOString()).toBe('2016-04-30T11:18:25.796Z'); expect(born('12')).toBeNull(); for (const [s, y] of [['🎉', true], ['👍🏽 👨‍👩‍👧 🇩🇪', true], ['<:a:1>', true], ['12', false], ['🎉!', false], ['', false]] as const) expect(onlyEmojis(s), s).toBe(y)
  })
  it('knows files that are missing, not shown, or hidden in an embed', () => {
    const d = { ...blank(), embeds: [{ title: 'x', image: { url: 'attachment://a.png' } }] }; expect(problems(d, [])[0]).toContain('a.png'); expect(problems(d, ['a.png'])).toEqual([]); expect([...shown(d)]).toEqual(['a.png'])
    const b = toBlocks({ ...blank(), content: 'Hi' }); expect(problems(b, ['r.pdf'])[0]).toContain('not shown anywhere'); expect(problems({ ...b, components: [...b.components, { type: T.file, file: { url: 'attachment://r.pdf' } }] }, ['r.pdf'])).toEqual([])
    expect(embedded({ embeds: [{ image: { url: 'https://cdn.discordapp.com/attachments/5/77/a.png?ex=1' }, thumbnail: { url: 'https://cdn.discordapp.com/attachments/6/88/b.png' } }] }, '5')).toEqual(['77'])
  })
  it('notices menus without actions and actions that are not finished', () => {
    const d = full(); d.components[1].components[0].options[0].action_set_id = 'empty'; expect(problems(d, [])[0]).toContain('“o” does nothing'); d.actions.empty = { actions: [{ type: 3 }] }; expect(problems(d, [])[0]).toContain('not finished'); d.actions.empty.actions[0].target_id = '1'; expect(problems(d, [])).toEqual([])
    for (const [a, no] of [[{ type: 1, text: ' ' }, true], [{ type: 5, message: {} }, true], [{ type: 5, message: { content: 'x' } }, false], [{ type: 20, title: 'T', questions: [{ label: '' }] }, true], [{ type: 20, title: 'T', questions: [{ label: 'q' }] }, false], [{ type: 11, text: 'x' }, true], [{ type: 10, permissions: '0' }, true], [{ type: 10, permissions: '8' }, false], [{ type: 15, conditions: [{ type: 'has_roles', role_ids: [] }] }, true], [{ type: 15, conditions: [{ type: 'not_self' }] }, false]] as const) expect(unfinished(a), JSON.stringify(a)).toBe(no)
  })
  it('gives buttons from other tools a place for their actions', () => { const n = normal({ components: [{ type: 1, components: [{ type: 2, style: 1, label: 'a', custom_id: 'x' }, { type: 2, style: 1, label: 'b', custom_id: 'y' }, { type: 2, style: 5, url: 'https://x.y' }] }] }); const [a, b, l] = n.components[0].components; expect(a.action_set_id).toBeTruthy(); expect(a.action_set_id).not.toBe(b.action_set_id); expect(l.action_set_id).toBeUndefined() })
  it('reads emojis and links', () => {
    for (const e of ['<a:party:123>', '<:x:5>', '🎉', '']) expect(emojiText(emojiOf(e))).toBe(e)
    expect(messageLink('https://discord.com/channels/1/2/3')).toEqual({ guild: '1', channel: '2', message: '3' }); expect(messageLink('x')).toBeNull(); expect(webhookLink('https://discord.com/api/webhooks/12/ab_c-d?thread_id=9')).toEqual({ id: '12', token: 'ab_c-d', thread: '9' }); expect(webhookLink('https://evil.example/api/webhooks/12/abc')).toBeNull()
  })
  it('understands plans and writes them the same way', () => {
    for (const c of ['5 * * * *', '30 9 * * *', '0 18 * * 1,5', '0 0 15 * *']) { const p = planOf(c); expect(p.kind).not.toBe('cron'); expect(cronOf(p)).toBe(c); expect(nextRuns({ cron_expression: cronOf(p), cron_timezone: 'UTC', cron_interval: 1, start_at: new Date().toISOString(), end_at: null, run_times: null }, new Date(), 2)).toHaveLength(2) }
    expect(planOf('30 9 ? * *').kind).toBe('day'); expect(planOf(null).kind).toBe('once'); expect(cronOf(planOf(null))).toBeNull(); for (const c of ['*/5 * * * *', '0 9 1 * 1', '0 9 * 2 *', '0 99 * * *', '0 9 * * MON']) { expect(planOf(c).kind, c).toBe('cron'); expect(cronOf(planOf(c))).toBe(c) }
  })
})
it('errors in the log do not show the key of a webhook', () => { const e = Object.assign(new Error('Service Unavailable', { cause: new Error('dns') }), { status: 503, url: 'https://discord.com/api/webhooks/1/geheim', requestBody: { json: { content: 'privat' } } }), t = trouble(e); expect(t).toContain('Service Unavailable'); expect(t).toContain('status 503'); expect(t).toContain('dns'); expect(t).not.toMatch(/geheim|privat/) })
it('menus have no lines at the ends or twice', () => { const a = { label: 'a' }, b = { label: 'b' }; expect(tidy(['-', a, false, '-', '-', null, b, '-'])).toEqual([a, '-', b]); expect(tidy(['-', '-'])).toEqual([]) })
