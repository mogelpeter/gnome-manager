import type { APIEmbed } from 'discord.js'
import { clip } from './text.ts'

const TONE = { info: 0x5b8def, good: 0x3fb68b, warn: 0xe8a13a, bad: 0xe5484d, fun: 0x9b7bea }
export type Ping = { users?: string[]; roles?: string[] }
/**
 * Everything the bot says goes through here, so that all of it is an embed. Mentions inside an embed notify nobody,
 * so whoever has to be notified is named above it. Nobody else ever is, no matter what the text contains.
 */
export function card(text: string, tone: keyof typeof TONE = 'info', ping: Ping = {}, more: Omit<APIEmbed, 'description'> = {}) {
  const users = [...new Set(ping.users ?? [])].slice(0, 50), roles = [...new Set(ping.roles ?? [])].slice(0, 30)
  return { content: [...users.map(u => `<@${u}>`), ...roles.map(r => `<@&${r}>`)].join(' '), allowedMentions: { parse: [] as [], users, roles }, embeds: [{ color: TONE[tone], ...more, description: clip(text, 4000) || '\u200b' } as APIEmbed] }
}
/** Who is mentioned in a text that someone wrote for the bot. */
export const mentioned = (text: string, roles = false): Ping => ({ users: [...text.matchAll(/<@!?(\d+)>/g)].map(m => m[1]!), roles: roles ? [...text.matchAll(/<@&(\d+)>/g)].map(m => m[1]!) : [] })
/** Only the person a text is about may be notified by it, and only when it mentions them. */
export const about = (text: string, id: string): Ping => ({ users: text.includes(`<@${id}>`) ? [id] : [] })
