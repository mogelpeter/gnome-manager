/** Every kind of event the log knows. Shared with the panel, so this file must not import anything. */
export type Kind = 'messages' | 'members' | 'voice' | 'moderation' | 'server' | 'security'
export const KINDS: [Kind, string][] = [['messages', 'Messages'], ['members', 'Members'], ['voice', 'Voice channels'], ['moderation', 'Moderation'], ['server', 'Server'], ['security', 'Protection']]
const GREEN = 0x3fb68b, RED = 0xe5484d, AMBER = 0xe8a13a, BLUE = 0x5b8def, GREY = 0x7d8590
export const EVENTS = {
  message_delete: ['messages', 'Message deleted', RED], message_edit: ['messages', 'Message edited', AMBER], message_bulk: ['messages', 'Many messages deleted at once', RED],
  message_pin: ['messages', 'Message pinned or unpinned', BLUE], reaction_remove: ['messages', 'Reaction removed', GREY], reaction_clear: ['messages', 'All reactions removed', AMBER],
  thread_create: ['messages', 'Thread created', GREEN], thread_delete: ['messages', 'Thread deleted', RED], thread_update: ['messages', 'Thread changed, closed or locked', AMBER],
  member_join: ['members', 'Joined', GREEN], member_leave: ['members', 'Left', RED], member_name: ['members', 'Name changed', BLUE], member_avatar: ['members', 'Avatar changed', BLUE], member_roles: ['members', 'Roles given or taken', BLUE], member_boost: ['members', 'Boost started or ended', 0xf47fff],
  voice_join: ['voice', 'Joined a voice channel', GREEN], voice_leave: ['voice', 'Left a voice channel', RED], voice_move: ['voice', 'Changed the voice channel', BLUE], voice_mute: ['voice', 'Muted or deafened by the team', AMBER], voice_stream: ['voice', 'Stream or camera', GREY], voice_moderator: ['voice', 'Moved or disconnected by the team', AMBER],
  mod_warn: ['moderation', 'Warning', AMBER], mod_timeout: ['moderation', 'Timeout', AMBER], mod_untimeout: ['moderation', 'Timeout removed', GREEN], mod_kick: ['moderation', 'Kick', RED], mod_ban: ['moderation', 'Ban', RED], mod_unban: ['moderation', 'Unban', GREEN], automod: ['moderation', 'AutoMod', AMBER], ticket: ['moderation', 'Tickets', BLUE],
  channel_create: ['server', 'Channel created', GREEN], channel_delete: ['server', 'Channel deleted', RED], channel_update: ['server', 'Channel changed', AMBER], channel_perms: ['server', 'Channel permissions changed', AMBER],
  role_create: ['server', 'Role created', GREEN], role_delete: ['server', 'Role deleted', RED], role_update: ['server', 'Role changed', AMBER], server_update: ['server', 'Server settings changed', AMBER],
  invite: ['server', 'Invite created or deleted', BLUE], emoji: ['server', 'Emojis, stickers and sounds', BLUE], webhook: ['server', 'Webhooks', AMBER], bot: ['server', 'Bots and integrations', AMBER], schedule: ['server', 'Events and stages', BLUE], automod_rule: ['server', "Discord's own AutoMod rules", AMBER],
  giveaway: ['server', 'Giveaways', GREEN],
} as const satisfies Record<string, readonly [Kind, string, number]>
export type EventType = keyof typeof EVENTS
