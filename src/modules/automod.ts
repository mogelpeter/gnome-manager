import type { Message } from 'discord.js'
import { type Ctx, every, type Module, on } from '../ctx.ts'
import { HeatMap } from '../lib/heat.ts'
import type { Settings } from '../settings.ts'
import { log } from './logs.ts'
import { punish } from './moderation.ts'

const INVITE = /(?:discord\.gg|discord(?:app)?\.com\/invite|dsc\.gg)\/[\w-]+/i
// A lookahead, so that a second address inside the first one, as in [a](https://x)[b](https://y), is checked too.
const URL_RE = /(?=(https?:[/\\]{2,}[^\s<]+))/gi
/** The host a browser would open, or null when that is not beyond doubt. Doubtful addresses count as forbidden. */
function hostOf(raw: string) {
  const authority = /^https?:[/\\]*([^/\\?#]*)/i.exec(raw)![1]!
  const m = /^([\p{L}\p{N}.-]+)(?::\d*)?(.*)$/su.exec(authority)
  // What may follow the host: closing punctuation or markdown, or the start of the next link. Never an @.
  if (!m || !/^(?:[)\]}|*_~"'`.,;!>]*|[)\]|*_~,;.]*(?:\[[^@\]]*\])?[(|,;]*https?:)$/i.test(m[2]!)) return null
  try { return new URL(`https://${m[1]}`).hostname.replace(/\.+$/, '') } catch { return null }
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Where an address ends depends on the markdown around it, so every markdown character is a possible end. */
const MARK = /[()[\]|*_~`]/g
const ends = (s: string) => [s, ...[...s.matchAll(MARK)].slice(0, 50).map(m => s.slice(0, m.index))]

/** Whether any address in the text leads to an invite once it is read the way a browser reads it. */
function hidesInvite(text: string) {
  for (const m of text.matchAll(/(?=((?:https?:[/\\]*|(?<![\p{L}\p{N}.-])(?=[\p{L}\p{N}-]+[.。．｡]))[^\s<>]+))/giu)) for (const raw of ends(m[1]!)) try {
    const u = new URL(raw.replace(/^(?!https?:)/i, 'https://'))
    // Nobody writes an honest Discord link with this much markdown.
    if (/(?:^|\.)(?:discord\.gg|discord(?:app)?\.com|dsc\.gg)\.*$/.test(u.hostname) && (m[1]!.match(MARK)?.length ?? 0) > 50) return true
    // One by one: a single broken escape must not keep the others hidden.
    const path = u.pathname.replace(/%([2-7][0-9a-f])/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    if (INVITE.test(u.hostname.replace(/\.+$/, '') + new URL(`https://x${path.replace(/[/\\]+/g, '/')}`).pathname)) return true
  } catch { /* not an address */ }
  return false
}

/** Pure content check, returns why a message is not allowed. */
export function checkContent(content: string, mentions: number, s: Settings<'automod'>): string | null {
  // Discord drops the backslash of an escaped character, so look at the text both ways.
  const plain = content.replace(/\\([^0-9A-Za-z\s])/g, '$1'), forms = plain === content ? [content] : [content, plain]
  if (s.invites && forms.some(x => INVITE.test(x) || hidesInvite(x))) return 'Invite link'
  if (s.links) for (const m of forms.flatMap(x => [...x.matchAll(URL_RE)])) {
    const host = hostOf(m[1]!)
    if (!host) return 'Disguised link'
    if (!s.allowedDomains.some(d => host === d.toLowerCase() || host.endsWith('.' + d.toLowerCase()))) return `Link (${host})`
  }
  if (s.words.length && new RegExp(`(?<![\\p{L}\\p{N}])(?:${s.words.map(w => escape(w.trim()).replace(/\\\*/g, '[\\p{L}\\p{N}]*')).join('|')})(?![\\p{L}\\p{N}])`, 'iu').test(content)) return 'Forbidden word'
  if (s.maxMentions && mentions > s.maxMentions) return `${mentions} mentions`
  const letters = content.replace(/[^\p{L}]/gu, '')
  if (s.capsPercent && letters.length >= 12 && (letters.replace(/[^\p{Lu}]/gu, '').length / letters.length) * 100 >= s.capsPercent) return 'Too many capitals'
  return null
}
export function messageHeat(m: { content: string; mentions: number; attachments: number; duplicate: boolean }, h: Settings<'automod'>['heat']) {
  return h.message + (m.duplicate ? h.duplicate : 0) + m.mentions * h.mention + m.attachments * h.attachment + Math.floor(m.content.length / 200) * h.perChars
}

const heat = new HeatMap(), last = new Map<string, { text: string; at: number }>(), recent = new Map<string, Message<true>[]>()

export const automod: Module = {
  init(ctx) {
    every(300_000, () => { heat.sweep(); const t = Date.now(); for (const [k, v] of last) if (t - v.at > 600_000) { last.delete(k); recent.delete(k) } })
    const check = async (m: Message, edited: boolean) => {
      if (!m.inGuild() || m.author.bot || m.webhookId || m.system) return
      const s = ctx.settings.get(m.guildId, 'automod')
      const member = m.member
      if (!s.enabled || !member || member.permissions.has('ManageMessages') || s.exemptChannels.includes(m.channelId) || member.roles.cache.some(r => s.exemptRoles.includes(r.id))) return
      const mentions = m.mentions.users.size + m.mentions.roles.size + (m.mentions.everyone ? 3 : 0)
      const key = `${m.guildId}:${m.author.id}`
      const why = checkContent(m.content, mentions, s)
      if (why) return enforce(ctx, m, why, s.action, [m])
      if (!s.heat.enabled || edited) return
      const text = m.content.trim().toLowerCase(), prev = last.get(key), now = Date.now()
      last.set(key, { text, at: now })
      const list = [...(recent.get(key) ?? []).filter(x => now - x.createdTimestamp < 30_000), m].slice(-20)
      recent.set(key, list)
      const h = heat.add(key, messageHeat({ content: m.content, mentions, attachments: m.attachments.size, duplicate: !!text && prev?.text === text }, s.heat), s.heat.decay)
      if (h >= s.heat.max) { heat.reset(key); recent.delete(key); await enforce(ctx, m, 'Spam', 'timeout', list) }
    }
    on(ctx, 'messageCreate', m => check(m, false))
    on(ctx, 'messageUpdate', (_a, m) => check(m as Message, true))
  },
}

async function enforce(ctx: Ctx, m: Message<true>, why: string, action: Settings<'automod'>['action'], remove: Message<true>[]) {
  const s = ctx.settings.get(m.guildId, 'automod')
  for (const x of remove) await x.delete().catch(() => {})
  await log(ctx, m.guild, 'moderation', `AutoMod: ${why}`, `<@${m.author.id}> in <#${m.channelId}>`, [['Content', m.content]], { type: 'automod', user: m.author.id, channel: m.channelId })
  if (action !== 'delete') await punish(ctx, m.guild, { type: action, userId: m.author.id, modId: ctx.client.user.id, reason: `AutoMod: ${why}`, ms: action === 'timeout' ? s.timeoutMinutes * 6e4 : null })
}
