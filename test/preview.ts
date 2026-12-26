// `npm run preview` serves the built panel on http://127.0.0.1:8099 with the made-up server from fake.ts.
import { createServer, request } from 'node:http'
import { Auth } from '../src/api/auth.ts'
import { buildApi } from '../src/api/server.ts'
import { ConfigStore } from '../src/config.ts'
import { loggedIn, PUBLIC, READY, readyAuth } from './login.ts'
import { EMPTY } from '../src/modules/giveaways.ts'
import { saveSnapshot } from '../src/modules/security.ts'
import { ANNA, BEN, C, fake, G, R } from './fake.ts'
const { ctx, guild, calls, replies } = fake(), { db } = ctx, H = 36e5
guild.name = 'Gnome Garden'; for (const [k, name] of [[C.rules, 'rules'], [C.cat, 'Text channels'], [C.general, 'general'], [C.voiceCat, 'Voice channels'], [C.source, '➕ Create a room']] as const) guild.channels.cache.get(k)!.name = name
guild.roles.cache.get(R.member)!.name = 'Member'
for (let n = 0; n < 30; n++) { const day = new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); for (const [k, v] of [['messages', 40 + ((n * 37) % 90)], ['voice', (n * 53) % 400], ['joins', n % 4]] as const) db.run('INSERT INTO stats VALUES(?,?,?,?)', G, day, k, v) }
db.event(G, 'members', `Joined: <@${BEN}> (ben)`, { type: 'member_join', user: BEN, data: { fields: [['Account created', '<t:1700000000:R>'], ['Invited by', `<@${ANNA}> (abc123)`]], files: [] } })
db.event(G, 'messages', `Message deleted: <@${ANNA}> in <#${C.general}>, deleted by <@${BEN}>`, { type: 'message_delete', user: ANNA, channel: C.general, data: { fields: [['Content', 'Hello, this message is gone.\nSecond line.'], ['Written', '<t:1766700000:R>']], files: [] } })
db.event(G, 'messages', `Message edited: <@${BEN}> in <#${C.general}> · [Open](https://discord.com/x)`, { type: 'message_edit', user: BEN, channel: C.general, data: { fields: [['Before', 'teh'], ['After', 'the']], files: [] } })
const gw = { ...EMPTY, channel: C.general, status: 'running', message: '400000000000000009', left: null, won: [], past: [], announced: false, entries: 0, error: null, created: Date.now() }
db.put('giveaway', 'g1', G, { ...gw, prize: 'Steam gift card 20 €', winners: 2, start: Date.now() - H, end: Date.now() + 30 * H, roles: [R.member], bonus: [{ role: R.game, entries: 2 }] }); db.put('giveaway', 'g2', G, { ...gw, prize: 'Nitro', status: 'ended', start: Date.now() - 50 * H, end: Date.now() - H, claimHours: 24, announced: true, won: [{ user: ANNA, claimed: false, until: Date.now() + 9 * H }] })
for (const u of [ANNA, BEN]) for (const x of ['g1', 'g2']) db.run('INSERT INTO entries VALUES(?,?,?)', x, u, Date.now() - H)
db.put('suggestion', 's1', G, { number: 1, user: ANNA, name: 'anna', anonymous: false, text: 'A channel for cooking recipes', at: Date.now() - H, channel: C.rules, message: null, status: 'open', answer: '' }); db.run("INSERT INTO votes VALUES('s1',?,1)", BEN)
db.put('birthday', `${G}:${ANNA}`, G, { user: ANNA, day: 3, month: 2, year: null }); db.put('invited', `${G}:${BEN}`, G, { user: BEN, name: 'ben', inviter: ANNA, code: 'abc123', at: 1, left: null })
db.event(G, 'members', 'anna joined'); db.event(G, 'server', `Channel <#${C.general}> was changed`); db.event(G, 'security', 'New snapshot created')
db.put('autoroom_source', C.source, G, { category: C.voiceCat, type: 'public', name: "{{name}}'s place{% if number > 1 %} {{number}}{% endif %}", limit: 0, bitrate: 0, adminAccess: true, modRoles: [], controls: true })
db.put('panel', 'p1', G, { name: 'Game roles', channel: C.rules, title: 'Choose your roles', text: 'Click a button.', color: 0x58c08a, image: '', mode: 'toggle', layout: 'buttons', requiredRole: null, items: [{ role: R.game, label: 'Gamer', emoji: '🎮', style: 1, description: '' }, { role: R.member, label: '', emoji: '🌳', style: 3, description: '' }], message: null })
db.put('ticket_closed', 't1', G, { number: 1, user: ANNA, category: 'support', topic: 'My role is missing', created: Date.now() - 5 * H, closed: Date.now() - H, closedBy: BEN, reason: 'Done', rating: 5, comment: 'Great!', firstReply: Date.now() - 4.8 * H, answers: [{ q: 'What is it about?', a: 'My role is gone' }], messages: [{ name: 'anna', at: Date.now() - 5 * H, text: 'Hello', files: [] }], truncated: false, userName: 'anna' })
db.run("INSERT INTO cases(guild,user,user_name,mod,type,reason,created) VALUES(?,?,'ben',?,'warn','Spam',?)", G, BEN, ANNA, Date.now()); db.run('INSERT INTO levels(guild,user,xp) VALUES(?,?,1234)', G, ANNA)
saveSnapshot(ctx, guild, 'Automatic')
// A second server, so that the list at the top left can be seen. PREVIEW=one leaves it out.
if (process.env.PREVIEW !== 'one') (ctx.client.guilds as unknown as { _add(x: object): void })._add({ id: '200000000000000099', name: 'Second server with a rather long name', icon: null, owner_id: ANNA, roles: [{ id: '200000000000000099', name: '@everyone', permissions: '0', position: 0, color: 0, colors: { primary_color: 0 } }], channels: [], members: [], emojis: [], stickers: [], voice_states: [], presences: [], threads: [], stage_instances: [], guild_scheduled_events: [], features: [], member_count: 3, premium_tier: 0 })
replies.push({ match: /^GET .*bans/, body: [] }); for (const [n, x] of ['wave', 'party_tree', 'gg'].entries()) guild.emojis._add({ id: `80000000000000000${n}`, name: x, animated: n === 1 } as never)
replies.push({ match: /^(POST|PATCH) .*messages/, body: { id: '400000000000000001', channel_id: C.rules, author: { id: '1', username: 'x', discriminator: '0' }, content: '', timestamp: new Date().toISOString(), attachments: [], embeds: [], mentions: [], mention_roles: [], type: 0 } })
const push = calls.push.bind(calls)
calls.push = (...c) => { for (const x of c) console.log('DISCORD', x.method, x.path, JSON.stringify(x.body)); return push(...c) }
const o = { allow: '127.0.0.0/8', names: ['localhost'], web: 'dist/web' }
/** PREVIEW=setup shows the setup of a new bot (code: see the output), PREVIEW=login the login page. Discord is made up as well. */
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
const http = (async (u: string) => (u.endsWith('/oauth2/token') ? reply({ access_token: 'a' }) : u.endsWith('/applications/@me') ? reply({ id: '100000000000000009', flags: 0x8a000 }) : u.endsWith('/guilds') ? reply([]) : reply({ id: ANNA, username: 'my-bot', global_name: 'anna', avatar: null }))) as unknown as typeof fetch
const mode = process.env.PREVIEW === 'one' ? undefined : process.env.PREVIEW, auth = mode === 'setup' ? new Auth(db, new ConfigStore(null, ''), http) : readyAuth(ctx, mode === 'login' ? PUBLIC : READY)
if (mode === 'setup') { auth.needToken = ''; auth.announce() }
const app = mode ? await buildApi(mode === 'setup' ? null : ctx, auth, o) : await loggedIn(ctx, o)
const port = Number(process.env.PORT ?? 8099)
if (mode === 'login') {
  // Only a web server with https may ask for the public panel, so play one.
  await app.listen({ port: port + 1000, host: '127.0.0.1' })
  createServer((q, r) => { q.pipe(request({ port: port + 1000, host: '127.0.0.1', path: q.url, method: q.method, headers: { ...q.headers, host: 'bot.example.com', ...(q.headers.origin && { origin: 'https://bot.example.com' }), 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' } }, x => { r.writeHead(x.statusCode!, x.headers); x.pipe(r) }).on('error', () => r.destroy())) }).listen(port, '127.0.0.1')
  console.log(`http://localhost:${port}`)
} else console.log(await app.listen({ port }))
