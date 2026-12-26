// A real discord.js client that never logs in, filled with a made-up server. REST calls are recorded instead of sent.
import { EventEmitter } from 'node:events'
import { Client, ClientUser, Collection, GatewayIntentBits, Partials } from 'discord.js'
import type { Ctx } from '../src/ctx.ts'
import { Db } from '../src/db.ts'
import { SettingsStore } from '../src/settings.ts'

export const G = '100000000000000000', BOT = '100000000000000001', OWNER = '100000000000000002', ANNA = '100000000000000003', BEN = '100000000000000004'
export const R = { bot: '200000000000000001', admin: '200000000000000002', member: '200000000000000003', game: '200000000000000004' }
export const C = { cat: '300000000000000001', general: '300000000000000002', voice: '300000000000000003', source: '300000000000000004', voiceCat: '300000000000000005', rules: '300000000000000006' }
const user = (id: string, username: string, bot = false) => ({ id, username, global_name: username, discriminator: '0', avatar: null, bot })
const role = (id: string, name: string, position: number, color = 0, permissions = '0', managed = false) => ({ id, name, position, color, colors: { primary_color: color, secondary_color: null, tertiary_color: null }, permissions, managed, hoist: false, mentionable: false, flags: 0, icon: null, unicode_emoji: null })
const channel = (id: string, name: string, type: number, position: number, parent_id: string | null, x = {}) => ({ id, name, type, position, parent_id, guild_id: G, permission_overwrites: [], nsfw: false, topic: null, rate_limit_per_user: 0, ...(type === 2 && { bitrate: 64000, user_limit: 0 }), ...x })
const member = (u: object, roles: string[]) => ({ user: u, roles, nick: null, avatar: null, joined_at: '2025-03-01T10:00:00Z', premium_since: null, deaf: false, mute: false, flags: 0, pending: false, communication_disabled_until: null })
const voice = (user_id: string, channel_id: string, x = {}) => ({ user_id, channel_id, guild_id: G, session_id: `s${user_id}`, deaf: false, mute: false, self_deaf: false, self_mute: false, self_stream: false, self_video: false, suppress: false, ...x })

export type Call = { method: string; path: string; body: any }
export function fake(dbPath = ':memory:') {
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildPresences], partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User] }) as any
  const calls: Call[] = [], replies: { match: RegExp; body: unknown }[] = [
    { match: /^POST .channels.\d+.webhooks/, body: { id: '500000000000000001', token: 'tok', type: 1, channel_id: C.general, guild_id: G, name: 'gnome', application_id: BOT } },
    { match: /^POST .webhooks/, body: { id: '400000000000000002', channel_id: C.general } },
  ]
  client.rest.setToken('fake')
  client.rest.request = async (o: any) => { const path = o.fullRoute; calls.push({ method: o.method, path, body: o.body }); const hit = replies.find(r => r.match.test(`${o.method} ${path}`)); return structuredClone(hit ? hit.body : /^(GET .*webhooks|PUT .*commands)$/.test(`${o.method} ${path}`) ? [] : {}) }
  client.user = new (ClientUser as any)(client, user(BOT, 'gnome', true))
  client.users.cache.set(BOT, client.user)
  client.application = { id: BOT, commands: { cache: new Collection(), set: async () => new Collection() } }
  client.guilds._add({
    id: G, name: 'Testserver', icon: null, owner_id: OWNER, member_count: 4, premium_tier: 0, premium_subscription_count: 2, verification_level: 1, default_message_notifications: 1, explicit_content_filter: 2, features: [], afk_channel_id: null, afk_timeout: 300, system_channel_id: C.general, system_channel_flags: 0, preferred_locale: 'de', nsfw_level: 0, emojis: [], stickers: [], threads: [], stage_instances: [], guild_scheduled_events: [],
    roles: [role(G, '@everyone', 0, 0, '3214336'), role(R.game, 'Gamer', 1, 0x7aa7f0), role(R.member, 'Mitglied', 2, 0x58c08a), role(R.bot, 'Gnome', 3, 0xe7b45b, '8', true), role(R.admin, 'Admin', 4, 0xee7a6d, '8')],
    channels: [channel(C.rules, 'regeln', 0, 0, null), channel(C.cat, 'Textkanäle', 4, 0, null), channel(C.general, 'allgemein', 0, 1, C.cat, { topic: 'Alles Mögliche', permission_overwrites: [{ id: G, type: 0, allow: '1024', deny: '2048' }] }), channel(C.voiceCat, 'Sprachkanäle', 4, 1, null), channel(C.voice, 'Lounge', 2, 0, C.voiceCat, { user_limit: 5 }), channel(C.source, '➕ Raum erstellen', 2, 1, C.voiceCat)],
    members: [member(user(BOT, 'gnome', true), [R.bot]), member(user(OWNER, 'lena'), [R.admin]), member(user(ANNA, 'anna'), [R.member, R.game]), member(user(BEN, 'ben'), [])],
    presences: [{ user: { id: ANNA }, status: 'online', activities: [], client_status: {} }],
    voice_states: [voice(ANNA, C.voice, { self_stream: true }), voice(BEN, C.voice, { self_mute: true, mute: true })],
  })
  const db = new Db(dbPath)
  const ctx = { client, db, settings: new SettingsStore(db), bus: new EventEmitter() } as unknown as Ctx
  return { ctx, calls, replies, guild: client.guilds.cache.get(G)! }
}
