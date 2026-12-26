// Discord permission bits with the names Discord uses, grouped the same way.
import { tr } from '../i18n.ts'
export const GROUPS: [string, [number, string][]][] = [
  [tr('General'), [[10, tr('View Channels')], [4, tr('Manage Channels')], [28, tr('Manage Roles / Permissions')], [29, tr('Manage Webhooks')], [0, tr('Create Invite')], [3, tr('Administrator')], [5, tr('Manage Server')], [7, tr('View Audit Log')], [19, tr('View Server Insights')], [43, tr('Create Expressions')], [30, tr('Manage Expressions')]]],
  [tr('Members'), [[1, tr('Kick Members')], [2, tr('Ban Members')], [40, tr('Time out Members')], [26, tr('Change Nickname')], [27, tr('Manage Nicknames')]]],
  [tr('Text'), [[11, tr('Send Messages')], [38, tr('Send Messages in Threads')], [35, tr('Create Public Threads')], [36, tr('Create Private Threads')], [34, tr('Manage Threads')], [14, tr('Embed Links')], [15, tr('Attach Files')], [6, tr('Add Reactions')], [18, tr('Use External Emojis')], [37, tr('Use External Stickers')], [17, tr('Mention @everyone')], [13, tr('Manage Messages')], [51, tr('Pin Messages')], [52, tr('Bypass Slowmode')], [16, tr('Read Message History')], [12, tr('Text-to-Speech')], [31, tr('Use Application Commands')], [46, tr('Send Voice Messages')], [49, tr('Create Polls')]]],
  [tr('Voice'), [[20, tr('Connect')], [21, tr('Speak')], [9, tr('Video and Stream')], [39, tr('Use Activities')], [42, tr('Use Soundboard')], [45, tr('Use External Sounds')], [25, tr('Use Voice Activity')], [8, tr('Priority Speaker')], [22, tr('Mute Members')], [23, tr('Deafen Members')], [24, tr('Move Members')], [32, tr('Request to Speak (Stage)')]]],
  [tr('Events'), [[44, tr('Create Events')], [33, tr('Manage Events')]]],
]
/** Permissions that only mean something for the whole server, not for one channel. */
export const SERVER_ONLY = new Set([3, 5, 7, 19, 43, 30, 1, 2, 40, 26, 27])
export const bit = (n: number) => 1n << BigInt(n)
export const has = (bits: string, n: number) => (BigInt(bits) & bit(n)) !== 0n
export const flip = (bits: string, n: number, on: boolean) => String(on ? BigInt(bits) | bit(n) : BigInt(bits) & ~bit(n))
