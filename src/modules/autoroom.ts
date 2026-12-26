import { ActionRowBuilder, ActivityType, ApplicationCommandOptionType as O, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, type Guild, type GuildMember, MessageFlags, ModalBuilder, OverwriteType, PermissionFlagsBits as P, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, type VoiceBasedChannel, type VoiceChannel, type VoiceState } from 'discord.js'
import { type Ctx, type GuildCommand, type Module, on, UserError } from '../ctx.ts'
import { expected, quarantined } from '../lib/guild.ts'
import { foreign } from '../lib/placed.ts'
import { renderTemplate } from '../lib/text.ts'
import { card } from '../lib/reply.ts'

export type RoomType = 'public' | 'locked' | 'private'
export interface Source { id: string; category: string; type: RoomType; name: string; limit: number; bitrate: number; adminAccess: boolean; modRoles: string[]; controls: boolean }
export interface Room { source: string; owner: string; type: RoomType; allowed: string[]; denied: string[]; panel?: string }
export const NAME_USER = "{{name}}'s place{% if number > 1 %} {{number}}{% endif %}"
export const NAME_GAME = "{% if game %}{{game}}{% else %}{{name}}'s place{% endif %}{% if number > 1 %} {{number}}{% endif %}"

export interface Overwrite { id: string; type: OverwriteType; allow: bigint; deny: bigint }
/**
 * Permissions of a room. When @everyone may not connect to the source, the roles that may are the
 * "member roles": only they can ever see or join the rooms made from it. `eligible` tells who may use the
 * source; an owner cannot let anyone else in.
 */
export function roomOverwrites(o: { everyone: string; source: Overwrite[]; room: Pick<Room, 'owner' | 'type' | 'allowed' | 'denied'>; bot: string; staff: string[]; roleIds?: Set<string>; quarantine?: string; ownerActive?: boolean; eligible?: (id: string) => boolean }): Overwrite[] {
  const { everyone, source, room } = o
  const map = new Map<string, Overwrite>()
  const put = (id: string, type: OverwriteType, allow: bigint, deny: bigint) => map.set(id, { id, type, allow, deny })
  const base = source.find(x => x.id === everyone)
  const memberStyle = !!base && (base.deny & P.Connect) !== 0n
  const audience = (id: string, type: OverwriteType) => {
    if (room.type === 'public') put(id, type, P.ViewChannel | P.Connect, 0n)
    else if (room.type === 'locked') put(id, type, P.ViewChannel, P.Connect)
    else put(id, type, 0n, P.ViewChannel | P.Connect)
  }
  if (memberStyle) {
    put(everyone, OverwriteType.Role, 0n, P.Connect | (base.deny & P.ViewChannel))
    for (const x of source) if (x.type === OverwriteType.Role && x.id !== everyone && (x.allow & P.Connect) !== 0n) audience(x.id, OverwriteType.Role)
  } else audience(everyone, OverwriteType.Role)
  const isRole = (id: string) => o.roleIds?.has(id) ?? false
  for (const id of room.denied) put(id, isRole(id) ? OverwriteType.Role : OverwriteType.Member, 0n, P.ViewChannel | P.Connect)
  for (const id of room.allowed) if (id !== everyone && (o.eligible?.(id) ?? true)) put(id, isRole(id) ? OverwriteType.Role : OverwriteType.Member, P.ViewChannel | P.Connect, 0n)
  for (const id of o.staff) put(id, OverwriteType.Role, P.ViewChannel | P.Connect, 0n)
  if (o.quarantine) put(o.quarantine, OverwriteType.Role, 0n, P.ViewChannel | P.Connect | P.SendMessages)
  if (o.ownerActive ?? true) put(room.owner, OverwriteType.Member, P.ViewChannel | P.Connect | P.Speak | P.Stream | P.SendMessages | P.ManageMessages, 0n)
  put(o.bot, OverwriteType.Member, P.ViewChannel | P.Connect | P.ManageChannels | P.MoveMembers | P.SendMessages, 0n)
  return [...map.values()]
}
/** What a name template may use. The names in the second line are older, saved templates still have them. */
export const templateVars = (name: string, game: string, time: string, number: number) => ({
  name, game, time, number,
  username: name, mention: name, datetime: time, dupenum: number,
})
export function roomName(tpl: string, vars: { username: string; game: string }, taken: Set<string>): string {
  const now = new Date().toISOString().slice(0, 16).replace('T', ' ')
  let name = ''
  for (let number = 1; number <= 100; number++) {
    const next = renderTemplate(tpl, templateVars(vars.username, vars.game, now, number)).slice(0, 100).trim() || `${vars.username}'s place`.slice(0, 100)
    if (next === name) break
    name = next
    if (!taken.has(name)) break
  }
  return name
}

const gameOf = (m: GuildMember) => m.presence?.activities.find(a => a.type === ActivityType.Playing)?.name ?? ''
/** Whether a person or role may use the source itself. Quarantined people may not, their role is denied there. */
function mayUse(src: VoiceBasedChannel, id: string) {
  const who = src.guild.roles.cache.get(id) ?? src.guild.members.cache.get(id)
  return !!who && src.permissionsFor(who).has(P.Connect)
}
function overwritesFor(ctx: Ctx, ch: VoiceBasedChannel, src: Source, room: Room) {
  const g = ch.guild
  const staff = [...(src.adminAccess ? g.roles.cache.filter(r => !r.managed && r.id !== g.id && r.permissions.has(P.Administrator)).keys() : []), ...src.modRoles.filter(r => g.roles.cache.has(r))]
  const quarantine = ctx.db.doc<{ role: string }>('quarantine_role', g.id)?.role
  return roomOverwrites({ ownerActive: !quarantined(ctx, g.id, room.owner), quarantine: quarantine && g.roles.cache.has(quarantine) ? quarantine : undefined, eligible: id => mayUse(ch, id), everyone: g.id, bot: ctx.client.user.id, staff, room, roleIds: new Set(g.roles.cache.keys()), source: [...ch.permissionOverwrites.cache.values()].map(x => ({ id: x.id, type: x.type, allow: x.allow.bitfield, deny: x.deny.bitfield })) })
}
/** Gives a released person their rooms back, computed from what the rooms look like now. */
export async function refreshRooms(ctx: Ctx, g: Guild, userId: string) {
  for (const { id, ...room } of ctx.db.list<Room>('autoroom', g.id)) {
    const ch = g.channels.cache.get(id)
    if ((room.owner === userId || room.allowed.includes(userId)) && ch?.type === ChannelType.GuildVoice) await applyRoom(ctx, ch, room).catch(e => console.error('[autoroom]', e.message))
  }
}
async function applyRoom(ctx: Ctx, ch: VoiceChannel, room: Room) {
  const src = ctx.db.doc<Source>('autoroom_source', room.source), srcCh = ch.guild.channels.cache.get(room.source)
  if (!src || !srcCh?.isVoiceBased()) throw new UserError('The source of this room no longer exists.')
  // Writing the room's permissions again would undo the lockdown for it.
  if (ctx.db.doc('lockdown', ch.guild.id)) throw new UserError('Rooms cannot be changed during a lockdown.')
  await ch.permissionOverwrites.set(overwritesFor(ctx, srcCh, src, room), 'AutoRoom')
  ctx.db.patch('autoroom', ch.id, room)
  await refreshPanel(ctx, ch)
}

const busy = new Set<string>(), lastCreate = new Map<string, number>()
async function create(ctx: Ctx, state: VoiceState, src: Source) {
  const m = state.member!, g = state.guild, key = `${g.id}:${m.id}`
  if (busy.has(key)) return
  busy.add(key)
  try {
    const wait = 4000 - (Date.now() - (lastCreate.get(key) ?? 0))
    if (wait > 0) await new Promise(r => setTimeout(r, wait))
    if (m.voice.channelId !== src.id || quarantined(ctx, g.id, m.id) || ctx.db.doc('lockdown', g.id)) return
    lastCreate.set(key, Date.now())
    const from = state.channel ?? g.channels.cache.get(src.id)
    if (!from?.isVoiceBased() || !g.channels.cache.has(src.category)) return
    const room: Room = { source: src.id, owner: m.id, type: src.type, allowed: [], denied: [] }
    const taken = new Set(g.channels.cache.filter(c => c.parentId === src.category).map(c => c.name))
    const ch = await g.channels.create({
      name: roomName(src.name, { username: m.displayName, game: gameOf(m) }, taken), type: ChannelType.GuildVoice, parent: src.category, permissionOverwrites: overwritesFor(ctx, from, src, room),
      bitrate: Math.min(src.bitrate ? src.bitrate * 1000 : from.bitrate, g.maximumBitrate), userLimit: src.limit || from.userLimit, reason: `AutoRoom for ${m.user.username}`,
    })
    ctx.db.put('autoroom', ch.id, g.id, room)
    // A lockdown that began meanwhile does not know this room.
    if (ctx.db.doc('lockdown', g.id)) return removeRoom(ctx, ch)
    // They may have left while the channel was being made. An empty room would never fire a leave event.
    const moved = await m.voice.setChannel(ch).then(() => true, () => false)
    if (!moved) return removeRoom(ctx, ch)
    if (!src.controls) return
    const panel = await ch.send(controls(ch, ctx.db.doc<Room>('autoroom', ch.id) ?? room)).catch(() => null)
    // Anything may have changed while the panel was being sent.
    if (panel && ctx.db.patch('autoroom', ch.id, { panel: panel.id })) await refreshPanel(ctx, ch)
  } finally { busy.delete(key) }
}
async function removeRoom(ctx: Ctx, ch: VoiceBasedChannel) {
  expected.add(ch.id)
  shown.delete(ch.id)
  await ch.delete('AutoRoom is empty').then(() => ctx.db.del('autoroom', ch.id), e => { if (e.code === 10003) ctx.db.del('autoroom', ch.id); else throw e })
}

const TYPE_LABEL: Record<RoomType, string> = { public: '🌐 Public', locked: '🔒 Locked', private: '🙈 Private' }
const isRoleId = (g: Guild, id: string) => g.roles.cache.has(id)
/** The panel in the room's chat. It offers only what would change something right now. */
export function controls(ch: VoiceChannel, room: Room) {
  const g = ch.guild, ownerHere = ch.members.has(room.owner)
  const list = (l: string[]) => l.slice(0, 30).map(x => (isRoleId(g, x) ? `<@&${x}>` : `<@${x}>`)).join(' ') + (l.length > 30 ? ' …' : '')
  const buttons = (['public', 'locked', 'private'] as const).filter(t => t !== room.type).map(t => new ButtonBuilder().setCustomId(`ar:type:${t}`).setLabel(`Make ${t}`).setEmoji(TYPE_LABEL[t].split(' ')[0]!).setStyle(ButtonStyle.Secondary))
  buttons.push(new ButtonBuilder().setCustomId('ar:edit').setLabel('Name & limit').setEmoji('✏️').setStyle(ButtonStyle.Primary))
  if (!ownerHere) buttons.push(new ButtonBuilder().setCustomId('ar:claim').setLabel('Claim room').setEmoji('👑').setStyle(ButtonStyle.Success))
  const people = (id: string, text: string) => new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(new UserSelectMenuBuilder().setCustomId(id).setPlaceholder(text))
  return {
    ...card([
      ownerHere ? `<@${room.owner}>, this is your room. It disappears once everyone has left.` : `The owner <@${room.owner}> is not here. Anyone in the room can claim it.`,
      `Access: **${TYPE_LABEL[room.type]}**`,
      ...(room.type !== 'public' && room.allowed.length ? [`Allowed: ${list(room.allowed)}`] : []),
      ...(room.denied.length ? [`Blocked: ${list(room.denied)}`] : []),
    ].join('\n'), 'fun'),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons),
      ...(room.type !== 'public' ? [people('ar:allow', 'Allow a person')] : []),
      people('ar:deny', 'Block a person'),
      ...(room.denied.length ? [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId('ar:unblock').setPlaceholder('Unblock').addOptions(room.denied.slice(0, 25).map(x => ({ value: x, label: (g.roles.cache.get(x)?.name ?? g.members.cache.get(x)?.displayName ?? x).slice(0, 100) || x }))))] : []),
    ],
  }
}
const shown = new Map<string, string>()
/** Brings the panel up to date, but only when it would look different. */
async function refreshPanel(ctx: Ctx, ch: VoiceBasedChannel) {
  const room = ctx.db.doc<Room>('autoroom', ch.id)
  if (!room?.panel || ch.type !== ChannelType.GuildVoice) return
  const body = controls(ch, room), text = JSON.stringify(body)
  if (shown.get(ch.id) === text) return
  shown.set(ch.id, text)
  await ch.messages.edit(room.panel, body).catch(async e => {
    // Sent by another bot account, whose buttons no longer lead anywhere.
    if (foreign(e)) { ctx.db.patch('autoroom', ch.id, { panel: (await ch.send(body)).id }); await ch.messages.delete(room.panel!).catch(() => {}); return }
    shown.delete(ch.id); if (e.code !== 10008 && e.code !== 10003) console.error('[autoroom panel]', e.message)
  })
}

/** The room the member is in, which has to be theirs unless `any`. */
function own(ctx: Ctx, m: GuildMember, any = false) {
  if (quarantined(ctx, m.guild.id, m.id)) throw new UserError('You are in quarantine.')
  const ch = m.voice.channel, room = ch && ctx.db.doc<Room>('autoroom', ch.id)
  if (!ch || !room || ch.type !== ChannelType.GuildVoice) throw new UserError('You are not in an AutoRoom right now.')
  if (!any && room.owner !== m.id && !m.permissions.has(P.ManageChannels)) throw new UserError('Only the owner of the room may do that.')
  return { ch, room }
}
async function setType(ctx: Ctx, m: GuildMember, type: RoomType) { const { ch, room } = own(ctx, m); if (room.type === type) throw new UserError(`The room is already ${type}.`); await applyRoom(ctx, ch, { ...room, type }); return `The room is now: ${TYPE_LABEL[type]}` }
async function access(ctx: Ctx, m: GuildMember, id: string, allow: boolean) {
  const { ch, room } = own(ctx, m)
  if (id === room.owner || id === ctx.client.user.id || id === m.guild.id) throw new UserError('That is not possible.')
  const src = m.guild.channels.cache.get(room.source)
  if (allow && src?.isVoiceBased() && !mayUse(src, id)) throw new UserError('Whoever may not join the source may not join this room either.')
  if ((allow ? room.allowed : room.denied).includes(id)) throw new UserError(allow ? 'Already allowed.' : 'Already blocked.')
  const without = (l: string[]) => l.filter(x => x !== id)
  const next = { ...room, allowed: allow ? [...without(room.allowed), id] : without(room.allowed), denied: allow ? without(room.denied) : [...without(room.denied), id] }
  await applyRoom(ctx, ch, next)
  const isRole = m.guild.roles.cache.has(id)
  if (!allow) for (const x of ch.members.values()) if ((x.id === id || (isRole && x.roles.cache.has(id))) && x.id !== room.owner && !next.allowed.includes(x.id) && !x.permissions.has(P.Administrator)) await x.voice.disconnect('Blocked from the AutoRoom').catch(() => {})
  return `${isRole ? `<@&${id}>` : `<@${id}>`} ${allow ? 'can join now.' : 'is blocked.'}`
}
async function unblock(ctx: Ctx, m: GuildMember, id: string) {
  const { ch, room } = own(ctx, m)
  if (!room.denied.includes(id)) throw new UserError('Not blocked any more.')
  await applyRoom(ctx, ch, { ...room, denied: room.denied.filter(x => x !== id) })
  return `${isRoleId(m.guild, id) ? `<@&${id}>` : `<@${id}>`} is no longer blocked.`
}
async function claim(ctx: Ctx, m: GuildMember) {
  const { ch, room } = own(ctx, m, true)
  if (room.owner === m.id) throw new UserError('The room is already yours.')
  if (ch.members.has(room.owner) && !m.permissions.has(P.ManageChannels)) throw new UserError('The owner is still in the room.')
  await applyRoom(ctx, ch, { ...room, owner: m.id, denied: room.denied.filter(x => x !== m.id) })
  return `The room now belongs to <@${m.id}>.`
}
async function edit(ctx: Ctx, m: GuildMember, o: { name?: string; limit?: number; bitrate?: number }) {
  const { ch } = own(ctx, m)
  // Discord allows two renames per ten minutes and otherwise silently waits, so tell people instead.
  const r = await Promise.race([ch.edit({ ...(o.name && o.name !== ch.name && { name: o.name.slice(0, 100) }), ...(o.limit !== undefined && { userLimit: o.limit }), ...(o.bitrate && { bitrate: Math.min(o.bitrate * 1000, m.guild.maximumBitrate) }) }).then(() => true), new Promise<false>(f => setTimeout(f, 5000, false))])
  return r ? 'Room updated.' : 'Discord allows only two renames in 10 minutes. The change will follow a little later.'
}

const sub = (name: string, description: string, options: any[] = []) => ({ type: O.Subcommand as const, name, description, options })
const who = [{ type: O.Mentionable, name: 'who', description: 'Person or role', required: true }]
export const autoroom: Module = {
  commands: [{
    data: { name: 'autoroom', description: 'Manage your AutoRoom', contexts: [0], options: [sub('settings', 'Show settings'), sub('public', 'Everyone can see and join the room'), sub('locked', 'Everyone can see it, nobody can join'), sub('private', 'Nobody can see the room'), sub('allow', 'Allow a person or role', who), sub('deny', 'Block a person or role', who), sub('claim', 'Claim an abandoned room'), sub('name', 'Rename the room', [{ type: O.String, name: 'name', description: 'New name', required: true, max_length: 100 }]), sub('limit', 'Set the user limit', [{ type: O.Integer, name: 'amount', description: '0 = unlimited', required: true, min_value: 0, max_value: 99 }]), sub('bitrate', 'Set the bitrate', [{ type: O.Integer, name: 'kbps', description: 'kbit/s', required: true, min_value: 8, max_value: 384 }])] },
    async run(i: GuildCommand, ctx) {
      const s = i.options.getSubcommand()
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      if (s === 'settings') {
        const { ch, room } = own(ctx, i.member, true)
        const ment = (l: string[]) => l.map(x => (i.guild.roles.cache.has(x) ? `<@&${x}>` : `<@${x}>`)).join(' ') || '—'
        return i.editReply({ embeds: [new EmbedBuilder().setTitle(ch.name).setColor(0x9b7bea).addFields({ name: 'Owner', value: `<@${room.owner}>`, inline: true }, { name: 'Access', value: TYPE_LABEL[room.type], inline: true }, { name: 'Bitrate', value: `${ch.bitrate / 1000} kbit/s`, inline: true }, { name: 'Allowed', value: ment(room.allowed) }, { name: 'Blocked', value: ment(room.denied) })] })
      }
      const m = i.member
      return i.editReply(card(s === 'public' || s === 'locked' || s === 'private' ? await setType(ctx, m, s) : s === 'allow' || s === 'deny' ? await access(ctx, m, i.options.getMentionable('who', true).id, s === 'allow') : s === 'claim' ? await claim(ctx, m) : await edit(ctx, m, { name: i.options.getString('name') ?? undefined, limit: i.options.getInteger('amount') ?? undefined, bitrate: i.options.getInteger('kbps') ?? undefined }), 'fun'))
    },
  }],
  components: {
    async ar(i, [action, arg], ctx) {
      if (action === 'edit' && i.isMessageComponent()) {
        const { ch } = own(ctx, i.member)
        return i.showModal(new ModalBuilder().setCustomId('ar:save').setTitle('Edit the room').addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('name').setLabel('Name').setStyle(TextInputStyle.Short).setMaxLength(100).setValue(ch.name)), new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('limit').setLabel('User limit (0 = unlimited)').setStyle(TextInputStyle.Short).setMaxLength(2).setValue(String(ch.userLimit)))))
      }
      await i.deferReply({ flags: MessageFlags.Ephemeral })
      let text = ''
      if (action === 'type') text = await setType(ctx, i.member, arg as RoomType)
      else if (action === 'claim') text = await claim(ctx, i.member)
      else if (action === 'unblock' && i.isStringSelectMenu()) text = await unblock(ctx, i.member, i.values[0]!)
      else if (action === 'save' && i.isModalSubmit()) {
        const limit = Number(i.fields.getTextInputValue('limit'))
        if (!Number.isInteger(limit) || limit < 0) throw new UserError('The limit must be a number from 0 to 99.')
        text = await edit(ctx, i.member, { name: i.fields.getTextInputValue('name'), limit })
      } else if (i.isUserSelectMenu()) text = await access(ctx, i.member, i.values[0]!, action === 'allow')
      await i.editReply(card(text, 'fun'))
    },
  },
  async init(ctx) {
    const left = async (ch: VoiceBasedChannel) => { if (ctx.db.doc('autoroom', ch.id) && ch.members.size === 0) await removeRoom(ctx, ch) }
    on(ctx, 'voiceStateUpdate', async (a, b) => {
      if (a.channelId === b.channelId) return
      if (a.channel) { await left(a.channel); await refreshPanel(ctx, a.channel) }
      if (b.channel) await refreshPanel(ctx, b.channel)
      const src = b.channelId && ctx.db.doc<Source>('autoroom_source', b.channelId)
      if (src && b.member && !b.member.user.bot) await create(ctx, b, { ...src, id: b.channelId! })
    })
    on(ctx, 'channelDelete', ch => { ctx.db.del('autoroom', ch.id); ctx.db.del('autoroom_source', ch.id) })
    // Discord drops member overwrites when someone leaves, so put bans back before they can rejoin a room.
    on(ctx, 'guildMemberAdd', async m => {
      for (const r of ctx.db.list<Room>('autoroom', m.guild.id)) if (r.denied.includes(m.id)) await (m.guild.channels.cache.get(r.id) as VoiceChannel | undefined)?.permissionOverwrites.edit(m.id, { ViewChannel: false, Connect: false })
    })
    // Clean up what happened while the bot was offline.
    for (const g of ctx.client.guilds.cache.values()) {
      if (!g.available) continue
      for (const r of ctx.db.list<Room>('autoroom', g.id)) { const ch = g.channels.cache.get(r.id); if (!ch) ctx.db.del('autoroom', r.id); else if (ch.isVoiceBased()) await left(ch).then(() => refreshPanel(ctx, ch)).catch(e => console.error('[autoroom]', e.message)) }
      for (const s of ctx.db.list<Source>('autoroom_source', g.id)) for (const m of (g.channels.cache.get(s.id) as VoiceChannel | undefined)?.members.values() ?? []) if (!m.user.bot) void create(ctx, m.voice, s).catch(e => console.error('[autoroom]', e.message))
    }
  },
}
