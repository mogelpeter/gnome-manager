import { EventEmitter } from 'node:events'
import type { ButtonInteraction, ChatInputCommandInteraction, Client, ClientEvents, MessageComponentInteraction, MessageContextMenuCommandInteraction, ModalSubmitInteraction, RESTPostAPIApplicationCommandsJSONBody } from 'discord.js'
import type { Db } from './db.ts'
import type { SettingsStore } from './settings.ts'
import { trouble } from './lib/trouble.ts'

export type Live = { type: 'channels' | 'voice' | 'roles' | 'members' | 'security' | 'tickets' | 'log' | 'giveaways' | 'community'; guild: string }
export interface Ctx { client: Client<true>; db: Db; settings: SettingsStore; bus: EventEmitter<{ live: [Live] }> }
export type GuildCommand = ChatInputCommandInteraction<'cached'>
export type ComponentI = MessageComponentInteraction<'cached'> | ModalSubmitInteraction<'cached'>
export interface Command { data: RESTPostAPIApplicationCommandsJSONBody; run(i: GuildCommand, ctx: Ctx): Promise<unknown> }
export interface Module {
  commands?: Command[]
  /** Routed by the part of the custom id before the first colon. */
  components?: Record<string, (i: ComponentI, args: string[], ctx: Ctx) => Promise<unknown>>
  /** Components used in direct messages, where there is no guild member. */
  dm?: Record<string, (i: ButtonInteraction | ModalSubmitInteraction, args: string[], ctx: Ctx) => Promise<unknown>>
  menus?: { data: RESTPostAPIApplicationCommandsJSONBody; run(i: MessageContextMenuCommandInteraction<'cached'>, ctx: Ctx): Promise<unknown> }[]
  init?(ctx: Ctx): void | Promise<void>
}
/** Error whose text is meant for the person who triggered it. */
export class UserError extends Error {}

/** What is being worked on, so that a restart can wait for it instead of cutting it off. */
export const work = { running: 0, stopping: false }
export async function tracked(fn: () => unknown) { if (work.stopping) return; work.running++; try { await fn() } finally { work.running-- } }
export async function drain(ms = 10_000) { work.stopping = true; for (const end = Date.now() + ms; work.running > 0 && Date.now() < end;) await new Promise(r => setTimeout(r, 50)) }

/** Registers a listener that can never take the process down. */
export function on<E extends keyof ClientEvents>(ctx: Ctx, event: E, fn: (...a: ClientEvents[E]) => unknown) {
  ctx.client.on(event as never, (async (...a: ClientEvents[E]) => { try { await tracked(() => fn(...a)) } catch (e) { console.error(`[${String(event)}]`, trouble(e)) } }) as never)
}
export function every(ms: number, fn: () => unknown) {
  let busy = false
  return setInterval(async () => { if (busy) return; busy = true; try { await tracked(fn) } catch (e) { console.error('[timer]', trouble(e)) } finally { busy = false } }, ms)
}
