import type { FastifyInstance } from 'fastify'
import { ChannelType, type Guild, Routes } from 'discord.js'
import { z } from 'zod'
import { type Ctx, UserError } from '../ctx.ts'
import { newId } from '../db.ts'
import { baseVars } from '../lib/guild.ts'
import { trouble } from '../lib/trouble.ts'
import { attached, changed, files, fire, type Json, listed, nextRuns, pokeSticky, type Saved, type Schedule, sendEditor, type Sticky, toBody } from '../modules/embeds.ts'

const id = z.string().regex(/^\d{15,22}$/), key = z.string().min(1).max(40), name = z.string().trim().min(1, 'Please enter a name.').max(100)
/** The message itself is checked by Discord. Here it only has to be a message at all, and what the bot walks through has to be a list. */
const data = z.looseObject({ content: z.string().nullish(), embeds: z.array(z.looseObject({})).nullish(), components: z.array(z.looseObject({})).nullish(), flags: z.number().int().nullish(), actions: z.record(z.string(), z.looseObject({ actions: z.array(z.looseObject({})) })).nullish() })
const about = z.string().max(300).nullable(), saveBody = z.object({ name, description: about.default(null), data }), changeBody = z.object({ name, description: about.optional(), data: data.optional() })
const place = { channel: id.nullable().default(null), /** Name of the post when the channel is a forum. */ thread: z.string().trim().max(100).nullable().default(null), message: id.nullable().default(null), webhook: z.object({ id, token: z.string().regex(/^[\w-]{10,200}$/), thread: id.nullable().default(null) }).nullable().default(null) }
const sendBody = z.object({ ...place, data, files: z.array(z.object({ name: z.string().min(1).max(200), description: z.string().max(1024).nullable().default(null), data_url: z.string().regex(/^data:/), size: z.number() })).max(10).default([]), /** Files that stay when a message is changed. Null: nothing changes about them. */ keep: z.array(id).max(10).nullable().default(null), /** Also to the servers that follow the channel. */ publish: z.boolean().default(false) })
const loadBody = z.object({ ...place, message: id })
const date = z.iso.datetime()
const planBody = z.object({ cron: z.string().max(100).nullable().default(null), /** Every Nth hour, day, week or month. */ every: z.number().int().min(1).max(365).default(1), zone: z.string().max(60).default('UTC'), times: z.array(date).max(50).default([]), start: date.nullable().default(null), end: date.nullable().default(null) })
const scheduleBody = planBody.extend({ name, saved: key, channel: id, thread: z.string().trim().max(100).nullable().default(null), message: id.nullable().default(null), publish: z.boolean().default(false), enabled: z.boolean().default(true) })
const stickyBody = z.object({ name, saved: key, channel: id, cooldown: z.number().int().min(5).max(900), enabled: z.boolean() })

/** Messages designed in the panel: sending, changing, saving, planning and keeping them at the end of a channel. */
export function messageRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, client } = ctx
  const P = (r: { params: unknown }) => r.params as Record<string, string>
  const guild = (r: { params: unknown }): Guild => { const g = client.guilds.cache.get(P(r).g!); if (!g) throw new UserError('Server not found.'); return g }
  const mine = <T>(kind: string, g: Guild, x: string) => { const d = db.list<T>(kind, g.id).find(y => y.id === x); if (!d) throw new UserError('Entry not found.'); return d }
  const hook = (w: { id: string; token: string }) => [w.id, w.token] as const

  app.register(async a => {
    /** What the placeholders stand for right now. Those about a person are only known when somebody presses something. */
    a.get('/messages/vars', r => ({ ...baseVars(guild(r)), bot: client.user.username, avatar: client.user.displayAvatarURL({ size: 128 }) }))

    // ----- sending -----
    a.post('/messages/send', async r => {
      const g = guild(r), b = sendBody.parse(r.body)
      if (!b.webhook) {
        if (!b.channel) throw new UserError('Choose a channel.')
        const m = await sendEditor(ctx, g, b.channel, b.data, { attachments: b.files, keep: (b.message && b.keep) || undefined, threadName: b.thread, messageId: b.message })
        // The message is out by now. Failing here would look as if it were not.
        const published = !b.publish || !!b.message || await client.rest.post(Routes.channelMessageCrosspost(m.channel_id, m.message_id)).then(() => true, e => { console.error('[crosspost]', trouble(e)); return false })
        return { channel: m.channel_id, message: m.message_id, files: m.files, published }
      }
      const f = files(b.files), { username, avatar_url, tts, poll, ...body } = toBody(b.data, false, baseVars(g)), query = new URLSearchParams({ wait: 'true', with_components: 'true', ...(b.webhook.thread && { thread_id: b.webhook.thread }) })
      if (f.length || (b.message && b.keep)) body.attachments = [...((b.message && b.keep) || []).map(x => ({ id: x })), ...listed(b.files)]
      const o = { files: f, query, auth: false }, w = hook(b.webhook)
      const m = (b.message ? await client.rest.patch(Routes.webhookMessage(...w, b.message), { ...o, body: changed(body) }) : await client.rest.post(Routes.webhook(...w), { ...o, body: { ...body, username, avatar_url, tts, poll, ...(b.thread && { thread_name: b.thread }) } })) as { id: string; channel_id: string; attachments?: Json[] }
      return { channel: m.channel_id, message: m.id, files: attached(m) }
    })
    /** A message from Discord, back in the form the editor works with. What its buttons do comes from our own store. */
    const back = (c: Json): Json => {
      const { custom_id: cid, id: _i, ...o } = c, out: Json = { ...o }
      for (const k of ['components', 'items', 'groups']) if (Array.isArray(c[k])) out[k] = c[k].map(back)
      if (c.accessory) out.accessory = back(c.accessory)
      if (c.type === 3) { out.reset_selection = String(cid).startsWith('actsel:r'); out.options = (c.options ?? []).map(({ value, ...x }: Json) => ({ ...x, ...(String(cid).startsWith('actsel:') && { action_set_id: value }) })) } else if (/^act(ion|ent):/.test(cid ?? '')) { out.action_set_id = String(cid).split(':').at(-1); if (String(cid).startsWith('actent:')) out.reset_selection = String(cid).startsWith('actent:r:') }
      return out
    }
    a.post('/messages/load', async r => {
      const g = guild(r), b = loadBody.parse(r.body)
      if (!b.webhook && (!b.channel || !(g.channels.cache.get(b.channel) ?? await g.channels.fetch(b.channel).catch(() => null)))) throw new UserError('Channel not found.')
      const m = (b.webhook ? await client.rest.get(Routes.webhookMessage(...hook(b.webhook), b.message), { auth: false, query: new URLSearchParams(b.webhook.thread ? { thread_id: b.webhook.thread } : {}) }) : await client.rest.get(Routes.channelMessage(b.channel!, b.message))) as Json
      // The webhook of a thread belongs to the channel above it.
      const at = b.webhook ? null : await g.channels.fetch(m.channel_id ?? b.channel).catch(() => null), home = at?.isThread() ? at.parentId! : (at?.id ?? b.channel!)
      const own = !b.webhook && !!m.webhook_id && (await client.rest.get(Routes.channelWebhooks(home)).catch(() => []) as Json[]).some(w => w.id === m.webhook_id && w.application_id === client.application.id)
      return {
        /** Only messages sent from here can be changed. Others can still be used as a template. */ own: own || !!b.webhook,
        data: { content: m.content ?? '', ...(m.webhook_id && { username: m.author?.username }), embeds: (m.embeds ?? []).filter((e: Json) => e.type === 'rich').map(({ type: _t, ...e }: Json) => e), components: (m.components ?? []).map(back), flags: (m.flags ?? 0) & ((1 << 15) | 4), actions: db.doc<{ sets: Json }>('actions', b.message)?.sets ?? {} },
        files: attached(m),
      }
    })

    /** What a webhook address belongs to. Discord tells everybody who has it. */
    a.post('/messages/webhook', async r => {
      guild(r); const w = z.object({ webhook: place.webhook.unwrap().unwrap() }).parse(r.body).webhook, x = await client.rest.get(Routes.webhook(...hook(w)), { auth: false }).catch(() => { throw new UserError('Discord does not know this webhook. It was probably deleted.') }) as Json, g = client.guilds.cache.get(x.guild_id)
      return { id: x.id, name: x.name, avatar: x.avatar ? `https://cdn.discordapp.com/avatars/${x.id}/${x.avatar}.png?size=128` : null, guild: x.guild_id ?? null, guildName: g?.name ?? null, channel: x.channel_id ?? null, channelName: g?.channels.cache.get(x.channel_id)?.name ?? null, mine: x.application_id === client.application.id }
    })

    // ----- links for passing a message on inside the panel -----
    a.post('/messages/share', r => {
      const g = guild(r), b = z.object({ data }).parse(r.body), x = newId(), all = db.list<{ until: number }>('shared', g.id).sort((p, q) => p.until - q.until)
      for (const o of all.slice(0, Math.max(0, all.length - 99))) db.del('shared', o.id)
      db.put('shared', x, g.id, { data: b.data, until: Date.now() + 7 * 864e5 }); return { id: x }
    })
    a.get('/messages/share/:x', r => { const d = db.list<{ data: Json; until: number }>('shared', guild(r).id).find(y => y.id === P(r).x); if (!d || d.until < Date.now()) throw new UserError('This link has expired.'); return { data: d.data } })

    // ----- saved messages -----
    a.get('/messages/export', r => ({ messages: db.list<Saved>('saved', guild(r).id).map(m => ({ name: m.name, description: m.description, data: m.data })) }))
    a.post('/messages/import', r => {
      const g = guild(r), { messages } = z.object({ messages: z.array(saveBody.extend({ name: z.string().trim().max(100).transform(n => n || 'Imported') })).min(1).max(1000) }).parse(r.body)
      if (db.list('saved', g.id).length + messages.length > 1000) throw new UserError('At most 1000 messages can be saved.')
      for (const m of messages) db.put('saved', newId(), g.id, { ...m, updated_at: new Date().toISOString(), versions: [] } satisfies Saved)
      return { count: messages.length }
    })
    a.get('/messages', r => {
      const g = guild(r), used = [...db.list<Schedule>('schedule', g.id).map(s => s.saved_message_id), ...db.list<Sticky>('sticky', g.id).map(s => s.saved_message_id), ...db.list<{ saved: string | null }>('command', g.id).map(c => c.saved)]
      return db.list<Saved>('saved', g.id).map(m => ({ id: m.id, name: m.name, description: m.description, at: m.updated_at, used: used.filter(x => x === m.id).length, blocks: !!((m.data.flags ?? 0) & (1 << 15)), text: String(m.data.content || m.data.embeds?.[0]?.title || m.data.embeds?.[0]?.description || '').slice(0, 160) }))
    })
    a.get('/messages/:x', r => { const { versions, ...m } = mine<Saved>('saved', guild(r), P(r).x!); return { ...m, versions: versions ?? [] } })
    a.post('/messages', r => {
      const g = guild(r), b = saveBody.parse(r.body), x = newId()
      if (db.list('saved', g.id).length >= 1000) throw new UserError('At most 1000 messages can be saved.')
      db.put('saved', x, g.id, { ...b, updated_at: new Date().toISOString(), versions: [] } satisfies Saved); return { id: x }
    })
    a.put('/messages/:x', r => {
      const g = guild(r), { id: x, ...old } = mine<Saved>('saved', g, P(r).x!), b = changeBody.parse(r.body), m: Saved = { ...old, name: b.name, description: b.description === undefined ? old.description : b.description }
      if (b.data && JSON.stringify(b.data) !== JSON.stringify(old.data)) { m.versions = [{ id: newId(), created_at: old.updated_at, name: old.name, data: old.data }, ...(old.versions ?? [])].slice(0, 25); m.data = b.data; m.updated_at = new Date().toISOString() }
      db.put('saved', x, g.id, m); return { id: x }
    })
    a.delete('/messages/:x', r => { db.del('saved', mine('saved', guild(r), P(r).x!).id); return { ok: true } })

    // ----- planned messages. The names of the stored fields are older than this page, so they are translated here. -----
    const plan = (b: z.infer<typeof planBody>) => {
      const p = { cron_expression: b.cron || null, cron_timezone: b.zone, cron_interval: b.every, start_at: b.start ?? b.times[0] ?? new Date().toISOString(), end_at: b.end, run_times: b.cron ? null : b.times }
      try { nextRuns(p, new Date(), 1) } catch { throw new UserError('This is not a valid plan. Please check the times.') }
      return p
    }
    const shown = ({ id: x, ...s }: Schedule & { id: string }) => { let runs: Date[] = []; try { if (s.enabled) runs = nextRuns(s, new Date(), 4) } catch {} return { id: x, name: s.name, saved: s.saved_message_id, channel: s.channel_id, thread: s.thread_name, message: s.message_id, publish: s.crosspost, enabled: s.enabled, cron: s.cron_expression, every: Math.max(1, s.cron_interval || 1), zone: s.cron_timezone || 'UTC', times: s.run_times ?? (s.cron_expression ? [] : [s.start_at]), start: s.start_at, end: s.end_at, next: runs.map(d => d.toISOString()), sent: s.last_sent_at, error: s.last_error, errorAt: s.last_error_at } }
    const schedule = (g: Guild, body: unknown, old?: Schedule): Schedule => {
      const b = scheduleBody.parse(body), p = plan(b), now = new Date().toISOString(), next = nextRuns(p, new Date(), 1)[0]
      mine('saved', g, b.saved); if (!g.channels.cache.has(b.channel)) throw new UserError('Channel not found.')
      if (b.enabled && !next) throw new UserError('There is no date left in the future.')
      return { ...p, name: b.name, description: old?.description ?? null, channel_id: b.channel, thread_name: b.thread, message_id: b.message, crosspost: b.publish, saved_message_id: b.saved, enabled: b.enabled, created_at: old?.created_at ?? now, updated_at: now, next_at: (next ?? new Date(p.start_at)).toISOString(), last_sent_at: old?.last_sent_at ?? null, last_error: null, last_error_at: null, last_crosspost_error: null }
    }
    a.get('/schedules', r => db.list<Schedule>('schedule', guild(r).id).map(shown))
    /** Everything that will be sent in a stretch of time, for the calendar. */
    a.get('/schedules/runs', r => {
      const g = guild(r), q = z.object({ from: date, to: date }).parse(r.query), now = Date.now(), from = new Date(Math.max(now, Date.parse(q.from) - 1)), to = Date.parse(q.to), out: { id: string; name: string; at: string }[] = []
      if (to - Date.parse(q.from) > 45 * 864e5) throw new UserError('This is not a valid plan. Please check the times.')
      // A message that goes out every hour would fill the calendar, so there is an end to it.
      for (const s of db.list<Schedule>('schedule', g.id)) if (s.enabled) try { for (const d of nextRuns(s, from, 100)) if (+d < to) out.push({ id: s.id, name: s.name, at: d.toISOString() }) } catch {}
      return out.sort((x, y) => x.at < y.at ? -1 : 1)
    })
    a.post('/schedules', r => { const g = guild(r), s = schedule(g, r.body), x = newId(); if (db.list('schedule', g.id).length >= 100) throw new UserError('At most 100 messages can be planned.'); db.put('schedule', x, g.id, s); return { id: x } })
    a.put('/schedules/:x', r => { const g = guild(r), old = mine<Schedule>('schedule', g, P(r).x!); db.put('schedule', old.id, g.id, schedule(g, r.body, old)); return { id: old.id } })
    a.delete('/schedules/:x', r => { db.del('schedule', mine('schedule', guild(r), P(r).x!).id); return { ok: true } })
    a.post('/schedules/preview', r => { guild(r); return nextRuns(plan(planBody.parse(r.body)), new Date(), 5).map(d => d.toISOString()) })
    a.post('/schedules/:x/run', async r => { const g = guild(r); await fire(ctx, g, mine<Schedule>('schedule', g, P(r).x!)); return { ok: true } })

    // ----- sticky messages -----
    const sticky = (g: Guild, body: unknown, old?: Sticky): Sticky => {
      const b = stickyBody.parse(body), c = g.channels.cache.get(b.channel), now = new Date().toISOString(); mine('saved', g, b.saved)
      if (!c?.isTextBased() || c.type === ChannelType.GuildStageVoice) throw new UserError('Channel not found.')
      return { name: b.name, saved_message_id: b.saved, channel_id: b.channel, cooldown_seconds: b.cooldown, enabled: b.enabled, created_at: old?.created_at ?? now, updated_at: now, last_posted_at: old?.last_posted_at ?? null, last_error: null, last_error_at: null, message: old?.channel_id === b.channel ? old.message : null }
    }
    const clear = async (s: Sticky) => { if (s.message) { await client.rest.delete(Routes.channelMessage(s.channel_id, s.message)).catch(() => {}); db.del('actions', s.message) } }
    a.get('/stickies', r => db.list<Sticky>('sticky', guild(r).id).map(s => ({ id: s.id, name: s.name, saved: s.saved_message_id, channel: s.channel_id, cooldown: s.cooldown_seconds, enabled: s.enabled, posted: s.last_posted_at, error: s.last_error, errorAt: s.last_error_at })))
    a.post('/stickies', r => { const g = guild(r), s = sticky(g, r.body), x = newId(); if (db.list('sticky', g.id).length >= 25) throw new UserError('At most 25 sticky messages are possible.'); db.put('sticky', x, g.id, s); pokeSticky(ctx, g, x, true); return { id: x } })
    a.put('/stickies/:x', async r => { const g = guild(r), old = mine<Sticky>('sticky', g, P(r).x!), s = sticky(g, r.body, old); if (old.channel_id !== s.channel_id || !s.enabled) { await clear(old); s.message = null } db.put('sticky', old.id, g.id, s); pokeSticky(ctx, g, old.id, true); return { id: old.id } })
    a.delete('/stickies/:x', async r => { const s = mine<Sticky>('sticky', guild(r), P(r).x!); await clear(s); db.del('sticky', s.id); return { ok: true } })
  }, { prefix: '/p/g/:g' })
}
