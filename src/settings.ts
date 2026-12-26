import { z } from 'zod'
import type { Db } from './db.ts'
import { EVENTS } from './lib/events.ts'

const id = z.string().regex(/^\d{15,22}$/)
const optId = id.nullable().default(null)
const ids = z.array(id).default([])
const limit = (count: number, seconds: number) => z.object({ count: z.number().int().min(0).max(100), seconds: z.number().int().min(1).max(3600) }).default({ count, seconds })
const text = (d: string, max = 2000) => z.string().max(max).default(d)

/** Every module is off until it is switched on in the panel: nothing punishes or posts by surprise. */
export const schemas = {
  welcome: z.object({
    enabled: z.boolean().default(false),
    joinChannel: optId, joinText: text('Welcome to **{server.name}**, {user.mention}! You are member no. {server.member_count}.'),
    leaveChannel: optId, leaveText: text('**{user.name}** has left the server.'),
    dmText: text(''), autoRoles: ids, botRoles: ids,
  }),
  logs: z.object({
    enabled: z.boolean().default(false), messages: optId, members: optId, voice: optId, moderation: optId, server: optId, security: optId,
    /** Single kinds of events: switched off, or with a channel of their own. */
    events: z.partialRecord(z.enum(Object.keys(EVENTS) as [keyof typeof EVENTS]), z.object({ off: z.boolean().default(false), channel: optId })).default({}),
    ignoreChannels: ids, ignoreUsers: ids, ignoreRoles: ids, ignoreBots: z.boolean().default(true),
    /** Days a copy of every message is kept, so that old ones can still be shown when they are deleted. 0 = none. */
    keepDays: z.number().int().min(0).max(30).default(0), keepFiles: z.boolean().default(false), historyDays: z.number().int().min(1).max(365).default(90),
  }),
  giveaways: z.object({ blockedRoles: ids, bypassRoles: ids, dmWinners: z.boolean().default(true) }),
  starboard: z.object({ enabled: z.boolean().default(false), channel: optId, emoji: z.string().min(1).max(80).default('⭐'), threshold: z.number().int().min(1).max(100).default(3), selfStar: z.boolean().default(false), ignoreChannels: ids }),
  suggestions: z.object({ enabled: z.boolean().default(false), channel: optId, thread: z.boolean().default(false), anonymous: z.boolean().default(false), cooldownMinutes: z.number().int().min(0).max(10080).default(5), blockedRoles: ids, dm: z.boolean().default(true) }),
  birthdays: z.object({ enabled: z.boolean().default(false), channel: optId, hour: z.number().int().min(0).max(23).default(9), role: optId, message: text('🎂 Happy birthday, {user.mention}!') }),
  moderation: z.object({ dmOnPunish: z.boolean().default(true), escalation: z.array(z.object({ warns: z.number().int().min(1).max(50), action: z.enum(['timeout', 'kick', 'ban']), minutes: z.number().int().min(0).max(40320).default(60) })).max(10).default([]) }),
  automod: z.object({
    enabled: z.boolean().default(false),
    invites: z.boolean().default(true), links: z.boolean().default(false), allowedDomains: z.array(z.string().max(100)).max(200).default([]),
    words: z.array(z.string().min(1).max(100)).max(500).default([]), maxMentions: z.number().int().min(0).max(50).default(8), capsPercent: z.number().int().min(0).max(100).default(0),
    heat: z.object({ enabled: z.boolean().default(true), max: z.number().min(10).max(1000).default(100), decay: z.number().min(0.5).max(100).default(6), message: z.number().min(0).max(100).default(12), duplicate: z.number().min(0).max(100).default(20), mention: z.number().min(0).max(100).default(15), attachment: z.number().min(0).max(100).default(10), perChars: z.number().min(0).max(100).default(4) }).prefault({}),
    action: z.enum(['delete', 'warn', 'timeout']).default('delete'), timeoutMinutes: z.number().int().min(1).max(40320).default(10),
    exemptRoles: ids, exemptChannels: ids,
  }),
  levels: z.object({
    enabled: z.boolean().default(false), xpMin: z.number().int().min(0).max(1000).default(15), xpMax: z.number().int().min(0).max(1000).default(25), cooldown: z.number().int().min(0).max(3600).default(60), voicePerMinute: z.number().int().min(0).max(100).default(5),
    channel: optId, announce: z.boolean().default(true), message: text('🎉 {user.mention} is now **level {level}**!'), rewards: z.array(z.object({ level: z.number().int().min(1).max(500), role: id })).max(50).default([]), ignoreChannels: ids,
  }),
  tickets: z.object({
    enabled: z.boolean().default(false), transcripts: z.boolean().default(true), transcriptChannel: optId, staffRoles: ids, blockedRoles: ids, blockedUsers: ids, claiming: z.boolean().default(true), feedback: z.boolean().default(true),
    /** Hours without a message until the reminder, and after the reminder until the ticket closes. 0 = never. */
    staleHours: z.number().int().min(0).max(720).default(0), closeHours: z.number().int().min(1).max(720).default(24),
    hours: z.object({ enabled: z.boolean().default(false), text: text('Our team is not available right now. We will get back to you as soon as we can.', 500), days: z.array(z.object({ open: z.boolean(), from: z.string().regex(/^\d\d:\d\d$/), to: z.string().regex(/^\d\d:\d\d$/) })).length(7).default(Array.from({ length: 7 }, () => ({ open: true, from: '09:00', to: '22:00' }))) }).prefault({}),
    panelTitle: text('Open a ticket', 256), panelText: text('Select a topic below. Your ticket will be visible only to you and the team.'),
    categories: z.array(z.object({
      id: z.string().min(1).max(20), name: z.string().min(1).max(80), emoji: z.string().max(80).default(''), description: z.string().max(100).default(''), parent: optId, channelName: z.string().min(1).max(80).default('ticket-{number}'),
      welcome: text('Hello {user.mention}, please describe what you need. The team will be with you shortly.'), staffRoles: ids, pingRoles: ids, requiredRoles: ids, memberLimit: z.number().int().min(1).max(20).default(1), totalLimit: z.number().int().min(1).max(200).default(50), cooldownMinutes: z.number().int().min(0).max(10080).default(0),
      questions: z.array(z.object({ label: z.string().min(1).max(45), placeholder: z.string().max(100).default(''), paragraph: z.boolean().default(false), required: z.boolean().default(true), options: z.array(z.string().min(1).max(100)).max(25).default([]) })).max(5).default([]),
    })).max(25).default([{ id: 'support', name: 'Support', emoji: '🎫', description: '', parent: null, channelName: 'ticket-{number}', welcome: 'Hello {user.mention}, please describe what you need. The team will be with you shortly.', staffRoles: [], pingRoles: [], requiredRoles: [], memberLimit: 1, totalLimit: 50, cooldownMinutes: 0, questions: [] }]),
    tags: z.array(z.object({ name: z.string().min(1).max(50), content: z.string().min(1).max(2000), match: z.string().max(200).default('') })).max(100).default([]),
  }),
  security: z.object({
    enabled: z.boolean().default(false), response: z.enum(['alert', 'quarantine', 'kick', 'ban']).default('quarantine'), autoRestore: z.boolean().default(true),
    trustedUsers: ids, trustedRoles: ids,
    limits: z.object({ channelDelete: limit(3, 30), channelCreate: limit(8, 30), roleDelete: limit(2, 30), roleCreate: limit(6, 30), ban: limit(4, 60), kick: limit(4, 60), webhook: limit(4, 60), prune: limit(1, 60), dangerousRole: limit(2, 60) }).prefault({}),
    blockUnknownBots: z.boolean().default(true),
    raid: z.object({ enabled: z.boolean().default(true), joins: z.number().int().min(2).max(200).default(8), seconds: z.number().int().min(2).max(600).default(15), action: z.enum(['alert', 'kick', 'quarantine']).default('kick'), minutes: z.number().int().min(1).max(1440).default(10), lockdown: z.boolean().default(false) }).prefault({}),
    gate: z.object({ enabled: z.boolean().default(false), minAccountDays: z.number().int().min(0).max(365).default(3), requireAvatar: z.boolean().default(false), action: z.enum(['alert', 'kick', 'quarantine']).default('kick') }).prefault({}),
    snapshotHours: z.number().int().min(0).max(168).default(6),
  }),
  verify: z.object({ enabled: z.boolean().default(false), role: optId, mode: z.enum(['button', 'captcha']).default('captcha'), kickMinutes: z.number().int().min(0).max(1440).default(0), title: text('Verification', 256), text: text('Click the button to get access to the server.') }),
} as const

export type ModuleName = keyof typeof schemas
export type Settings<M extends ModuleName> = z.infer<(typeof schemas)[M]>

export class SettingsStore {
  #cache = new Map<string, unknown>()
  constructor(private db: Db) {}
  get<M extends ModuleName>(guild: string, module: M): Settings<M> {
    const key = `${guild}:${module}`
    let v = this.#cache.get(key)
    if (!v) {
      const row = this.db.get<{ json: string }>('SELECT json FROM settings WHERE guild=? AND module=?', guild, module)
      v = this.#read(guild, module, row ? JSON.parse(row.json) : {})
      this.#cache.set(key, v)
    }
    return v as Settings<M>
  }
  /** An update may tighten a rule. Then only the value that breaks it falls back, and the original stays in the database. */
  #read(guild: string, module: ModuleName, raw: any): unknown {
    const original = JSON.stringify(raw)
    for (;;) {
      const r = schemas[module].safeParse(raw)
      if (r.success) { if (JSON.stringify(raw) !== original) this.db.put('settings_backup', `${guild}:${module}:${Date.now()}`, guild, JSON.parse(original)); return r.data }
      let path = r.error.issues[0]!.path
      console.error(`settings ${guild}:${module}: dropped ${path.join('.') || 'everything'}:`, r.error.issues[0]!.message)
      const parent = () => path.slice(0, -1).reduce((o: any, k) => o?.[k as string], raw)
      // A missing value cannot be dropped, so the object it belongs to goes.
      while (path.length && parent()?.[path.at(-1) as string] === undefined) path = path.slice(0, -1)
      if (!path.length) raw = {}
      else if (Array.isArray(parent())) parent().splice(Number(path.at(-1)), 1)
      else delete parent()[path.at(-1) as string]
    }
  }
  set<M extends ModuleName>(guild: string, module: M, value: unknown): Settings<M> {
    const v = schemas[module].parse(value)
    this.db.run('INSERT INTO settings VALUES(?,?,?) ON CONFLICT(guild,module) DO UPDATE SET json=excluded.json', guild, module, JSON.stringify(v))
    this.#cache.set(`${guild}:${module}`, v)
    return v as Settings<M>
  }
}
