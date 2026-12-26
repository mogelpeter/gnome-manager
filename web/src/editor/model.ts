import { tr } from '../i18n.ts'

/** A message the way Discord describes it. Buttons have an `action_set_id`, and `actions` says what each of those does. */
export type Data = Record<string, any>
export interface Upload { name: string; description: string | null; data_url: string; size: number }
export interface Kept { id: string; name: string; size: number; url: string }
export const BLOCKS = 1 << 15, SILENT = 1 << 12, NO_LINKS = 1 << 2
export const T = { row: 1, button: 2, select: 3, users: 5, roles: 6, both: 7, channels: 8, section: 9, text: 10, thumbnail: 11, gallery: 12, file: 13, line: 14, container: 17, folds: 24, more: 25, entry: 26 }
/** A menu that something is chosen from. */
export const isMenu = (c: Data | undefined) => !!c && [T.select, T.users, T.roles, T.both, T.channels].includes(c.type)
export const uid = () => `s${Math.random().toString(36).slice(2, 11)}`
export const isBlocks = (d: Data) => !!((d.flags ?? 0) & BLOCKS)
export const setFlag = (d: Data, f: number, on: boolean): Data => ({ ...d, flags: on ? (d.flags ?? 0) | f : (d.flags ?? 0) & ~f })
/** Fills in what a stored or pasted message may lack, and keeps everything it does not know. Buttons from other tools get a place for their actions. */
export function normal(d: Data): Data {
  const n: Data = { ...d, content: d.content ?? '', embeds: Array.isArray(d.embeds) ? d.embeds : [], components: Array.isArray(d.components) ? d.components : [], actions: d.actions && typeof d.actions === 'object' ? d.actions : {}, flags: Number(d.flags) || 0 }, c = structuredClone(n.components) as Data[]
  walk(c, x => { if (x.type === T.select) for (const o of x.options ?? []) o.action_set_id ??= uid(); else if (x.type === T.button ? ![5, 6].includes(x.style) : x.type === T.entry ? !x.url : [T.users, T.roles, T.both, T.channels].includes(x.type)) x.action_set_id ??= uid() })
  return { ...n, components: c }
}
export const blank = () => normal({})
/** Every component, also those inside others. */
export function walk(l: Data[] | undefined, f: (c: Data) => void) { for (const c of l ?? []) { f(c); walk(c.components, f); if (c.accessory) walk([c.accessory], f); for (const x of [...(c.items ?? []), ...(c.groups ?? [])]) walk(x.components, f) } }
export function setsIn(l: Data[] | undefined) { const s = new Set<string>(); walk(l, c => { if (c.action_set_id) s.add(String(c.action_set_id)); for (const o of c.options ?? []) if (o.action_set_id) s.add(String(o.action_set_id)) }); return s }

const filled = (o: Data) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined))
/** Without empty parts and without actions that no button leads to any more. This is what is sent and saved. */
export function finish(d: Data): Data {
  const used = setsIn(d.components), components = structuredClone(d.components ?? []) as Data[]
  // Discord does not take an empty description.
  walk(components, c => { for (const x of [c, ...(c.items ?? []), ...(c.options ?? []), ...(c.groups ?? [])]) for (const k of ['description', 'placeholder', ...(x === c ? [] : ['label'])]) if (x[k] === '') delete x[k] })
  return {
    ...d, components, actions: Object.fromEntries(Object.entries(d.actions ?? {}).filter(([k]) => used.has(k)).map(([k, s]) => [k, { ...(s as Data), actions: ((s as Data).actions ?? []).map((a: Data) => a.message ? { ...a, message: finish(normal(a.message)) } : a) }])),
    embeds: (d.embeds ?? []).map((e: Data) => filled({ ...e, author: e.author?.name ? filled(e.author) : null, footer: e.footer?.text ? filled(e.footer) : null, image: e.image?.url ? { url: e.image.url } : null, thumbnail: e.thumbnail?.url ? { url: e.thumbnail.url } : null })),
    poll: d.poll?.question?.text ? { ...d.poll, answers: d.poll.answers.filter((a: Data) => a.poll_media?.text) } : undefined,
  }
}
/** A copy with action sets of its own, so that changing one button does not change the other. */
export function copyOf(part: Data, actions: Data): { part: Data; actions: Data } {
  const next = { ...actions }, fresh = (id: unknown) => { const n = uid(); next[n] = structuredClone(actions[String(id)] ?? { actions: [] }); return n }, p = structuredClone(part)
  walk([p], c => { if (c.action_set_id) c.action_set_id = fresh(c.action_set_id); for (const o of c.options ?? []) if (o.action_set_id) o.action_set_id = fresh(o.action_set_id) })
  return { part: p, actions: next }
}

// ---------- from one form to the other ----------
const text = (content: string) => ({ type: T.text, content })
export function toBlocks(d: Data): Data {
  const boxes = d.embeds.map((e: Data) => {
    const head = [e.author?.name && `**${e.author.name}**`, e.title && `## ${e.url ? `[${e.title}](${e.url})` : e.title}`, e.description].filter(Boolean).join('\n'), l: Data[] = []
    if (e.thumbnail?.url && head) l.push({ type: T.section, components: [text(head)], accessory: { type: T.thumbnail, media: { url: e.thumbnail.url } } }); else if (head) l.push(text(head))
    if (e.fields?.length) l.push(text(e.fields.map((f: Data) => `**${f.name}**\n${f.value}`).join('\n')))
    if (e.image?.url) l.push({ type: T.gallery, items: [{ media: { url: e.image.url } }] })
    if (e.footer?.text) l.push(text(`-# ${e.footer.text}`))
    return { type: T.container, accent_color: e.color || null, components: l.length ? l : [text('')] }
  })
  return { ...setFlag(d, BLOCKS, true), content: '', embeds: [], poll: undefined, components: [...(d.content ? [text(d.content)] : []), ...boxes, ...d.components] }
}
/** Parts that only exist in blocks, as something a normal message can show: names of sections as bold text, entries of a menu as buttons. */
const simple = (l: Data[]): Data[] => l.flatMap(c => {
  const buttons = (x: Data): Data[] => x.type === T.more ? (x.groups ?? []).flatMap((y: Data) => y.components ?? []).map(({ description: _d, ...y }: Data) => ({ ...y, type: T.button, style: y.style === 3 ? 5 : y.style === 2 ? 4 : 2 })) : [x]
  const rows = (x: Data[]) => { const o: Data[] = []; for (let n = 0; n < x.length; n += 5) o.push({ type: T.row, components: x.slice(n, n + 5) }); return o }
  if (c.type === T.folds) return (c.items ?? []).flatMap((x: Data) => [...(x.label ? [text(`**${x.label}**`)] : []), ...simple(x.components ?? [])])
  if (c.type === T.row) return rows((c.components ?? []).flatMap(buttons))
  if (c.type === T.section && c.accessory?.type === T.more) return [{ ...c, accessory: undefined }, ...rows(buttons(c.accessory))]
  return [c.type === T.container ? { ...c, components: simple(c.components ?? []) } : c]
})
export function toClassic(from: Data): Data {
  const d: Data = { ...from, components: simple(from.components) }
  const rows: Data[] = [], embeds: Data[] = [], content: string[] = []
  const words = (l: Data[]) => { const o: string[] = []; walk(l, c => { if (c.type === T.text && c.content) o.push(c.content) }); return o.join('\n') }, first = (l: Data[], type: number) => { let u = ''; walk(l, c => { if (!u && c.type === type) u = c.items?.[0]?.media?.url ?? c.media?.url ?? '' }); return u }
  walk(d.components, c => { if (c.type === T.row) rows.push(c); else if (c.type === T.section && c.accessory?.type === T.button) rows.push({ type: T.row, components: [c.accessory] }) })
  for (const c of d.components) if (c.type === T.container) embeds.push({ description: words([c]), ...(c.accent_color && { color: c.accent_color }), ...(first([c], T.gallery) && { image: { url: first([c], T.gallery) } }), ...(first([c], T.thumbnail) && { thumbnail: { url: first([c], T.thumbnail) } }) }); else if (c.type !== T.row) { const w = words([c]); if (w) content.push(w); const u = first([c], T.gallery); if (u) embeds.push({ image: { url: u } }) }
  return { ...setFlag(d, BLOCKS, false), content: content.join('\n'), embeds, components: rows }
}

// ---------- files ----------
/** The names of the uploaded files a message shows itself. */
export const shown = (d: Data) => new Set([...JSON.stringify([d.embeds, d.components]).matchAll(/"attachment:\/\/([^"]+)"/g)].map(m => m[1]!))
/** Files inside embeds, which Discord does not list among the files of a message. Only their addresses tell that they exist. */
export const embedded = (d: Data, channel: string) => [...new Set([...JSON.stringify([d.embeds, d.components]).matchAll(/\/attachments\/(\d+)\/(\d+)\//g)].filter(m => m[1] === channel).map(m => m[2]!))]

// ---------- what Discord would refuse ----------
/** The action that opens a window with questions. */
export const ASK = 20
/** Whether something an action needs was not chosen yet. */
export function unfinished(a: Data): boolean {
  if ([1, 6, 8, 11].includes(a.type) && !a.text?.trim()) return true
  if ([5, 7, 9, 12].includes(a.type) && (a.message ? !!problems(normal(a.message), []).length || (a.type === 7 && setsIn(a.message.components).size > 0) : !a.target_id)) return true
  if (a.type === ASK) return !a.title?.trim() || !a.questions?.length || a.questions.some((q: Data) => !q.label?.trim())
  if ([2, 3, 4].includes(a.type) && !a.target_id) return true
  if ([11, 12].includes(a.type) && !a.channel_id && (a.type === 12 || !a.target_id)) return true
  if (a.type === 10) return !a.role_ids?.length && !Number(a.permissions ?? 0)
  return a.type === 15 && (!a.conditions?.length || a.conditions.some((c: Data) => ['has_roles', 'lacks_roles'].includes(c.type) && !c.role_ids?.length))
}
const long = (what: string, s: unknown, max: number) => String(s ?? '').length > max ? tr('{0}: {1} of at most {2} characters', what, String(s).length, max) : null
export function problems(d: Data, files: string[]): string[] {
  const o: (string | null | false)[] = [], blocks = isBlocks(d); let count = 0, words = 0
  o.push(long(tr('Name'), d.username, 80))
  if (!blocks) {
    o.push(long(tr('Text'), d.content, 2000))
    if (!d.content?.trim() && !d.embeds.length && !files.length && !d.poll?.question?.text) o.push(tr('The message is still empty.'))
    if (d.components.length > 5) o.push(tr('At most 5 rows of buttons and menus are possible.'))
    let all = 0
    d.embeds.forEach((e: Data, n: number) => {
      const at = tr('Embed {0}', n + 1), f = e.fields ?? []
      o.push(long(`${at}, ${tr('Title')}`, e.title, 256), long(`${at}, ${tr('Text')}`, e.description, 4096), long(`${at}, ${tr('Author')}`, e.author?.name, 256), long(`${at}, ${tr('Footer')}`, e.footer?.text, 2048))
      f.forEach((x: Data, k: number) => { o.push(long(`${at}, ${tr('Field {0}', k + 1)}`, x.name, 256), long(`${at}, ${tr('Field {0}', k + 1)}`, x.value, 1024)); if (!x.name?.trim() || !x.value?.trim()) o.push(`${at}, ${tr('Field {0}', k + 1)}: ${tr('needs a name and a text')}`) })
      if (!e.title && !e.description && !f.length && !e.author?.name && !e.footer?.text && !e.image?.url && !e.thumbnail?.url) o.push(`${at}: ${tr('is still empty')}`)
      all += [e.title, e.description, e.author?.name, e.footer?.text, ...f.flatMap((x: Data) => [x.name, x.value])].join('').length
    })
    if (all > 6000) o.push(tr('All embeds together may have at most 6000 characters, these have {0}.', all))
  } else if (!d.components.length) o.push(tr('The message is still empty.'))
  const acts = (id: unknown) => (d.actions[String(id)]?.actions ?? []) as Data[], used = shown(d)
  for (const id of setsIn(d.components)) { const l = acts(id), n = l.findIndex(a => a.type === ASK); if (n >= 0 && (l.slice(0, n).some(a => ![10, 15].includes(a.type)) || l.slice(n + 1).some(a => a.type === ASK))) o.push(tr('Questions in a window have to come first, only conditions may stand before them, and only once per button.')); if (n >= 0 && !l[n]!.channel_id && !l.slice(n + 1).some(a => (!a.message && a.target_id && [5, 7, 9, 12].includes(a.type)) || JSON.stringify(a).includes('{answer.'))) o.push(tr('Nobody gets to see the answers to your questions yet. Choose a channel for them.')) }
  for (const f of used) if (!files.includes(f)) o.push(tr('The file “{0}” is missing. Please choose it again.', f))
  if (blocks) for (const f of files) if (!used.has(f)) o.push(tr('The file “{0}” is not shown anywhere yet. Add a part for it.', f))
  walk(d.components, c => {
    count++
    if (c.type === T.text) { words += String(c.content ?? '').length; if (!c.content?.trim()) o.push(tr('A text block is still empty.')) }
    if (c.type === T.button) { if (!c.label && !c.emoji) o.push(tr('A button needs a label or an emoji.')); o.push(long(tr('Button'), c.label, 80)); if (c.style === 5 && !/^(https?|discord):\/\//.test(c.url ?? '')) o.push(tr('The button “{0}” needs an address that starts with https://.', c.label ?? '')); if (![5, 6].includes(c.style) && !c.disabled) o.push(!acts(c.action_set_id).length ? tr('The button “{0}” does nothing yet.', c.label ?? '') : acts(c.action_set_id).some(unfinished) && tr('The button “{0}” has an action that is not finished.', c.label ?? '')) }
    if (isMenu(c)) { const most = c.max_values ?? 1, l: Data[] | null = c.type === T.select ? (c.options ?? []) : null; if ((c.min_values ?? 1) > most || (l?.length && (most > l.length || l.filter(x => x.default).length > most))) o.push(tr('“At least”, “At most” and the choices of a menu do not fit together.')); if (l && most > 1 && l.some(x => acts(x.action_set_id).some(a => a.type === ASK))) o.push(tr('Questions in a window only work in a menu where “At most” is 1.')) }
    if (c.type === T.select) { if (!c.options?.length) o.push(tr('A menu needs at least one choice.')); if (c.options?.some((x: Data) => !x.label?.trim())) o.push(tr('Every choice of a menu needs a name.')); if (!c.disabled) for (const x of c.options ?? []) o.push(!acts(x.action_set_id).length ? tr('The choice “{0}” does nothing yet.', x.label ?? '') : acts(x.action_set_id).some(unfinished) && tr('The choice “{0}” has an action that is not finished.', x.label ?? '')) }
    if ([T.users, T.roles, T.both, T.channels].includes(c.type) && !c.disabled) o.push(!acts(c.action_set_id).length ? tr('A menu does nothing yet.') : acts(c.action_set_id).some(unfinished) && tr('A menu has an action that is not finished.'))
    if (c.type === T.folds) { if (!c.items?.length || c.items.some((x: Data) => !x.label?.trim() || !x.components?.length)) o.push(tr('Every fold-out section needs a name and something inside.')) }
    if (c.type === T.more) { const l = (c.groups ?? []).flatMap((x: Data) => x.components ?? []); if (!l.length || c.groups.some((x: Data) => !x.components?.length)) o.push(tr('A menu with three dots needs at least one entry in every group.')); if (l.length > 8) o.push(tr('A menu with three dots can have at most 8 entries.')) }
    if (c.type === T.entry) { if (!c.label?.trim()) o.push(tr('Every entry of a menu needs a name.')); else if (c.style === 3 ? !/^(https?|discord):\/\//.test(c.url ?? '') : false) o.push(tr('The button “{0}” needs an address that starts with https://.', c.label)); else if (c.style !== 3 && !c.disabled) o.push(!acts(c.action_set_id).length ? tr('The button “{0}” does nothing yet.', c.label) : acts(c.action_set_id).some(unfinished) && tr('The button “{0}” has an action that is not finished.', c.label)) }
    if (c.type === T.file && !c.file?.url) o.push(tr('A part for a file has no file yet.'))
    if (c.type === T.gallery && (!c.items?.length || c.items.some((x: Data) => !x.media?.url))) o.push(tr('A picture has no address yet.'))
    if (c.type === T.thumbnail && !c.media?.url) o.push(tr('A picture has no address yet.'))
    if (c.type === T.section && !c.components?.length) o.push(tr('A text block is still empty.'))
    if (c.type === T.row && !c.components?.length) o.push(tr('A row has no buttons yet.'))
    if (c.type === T.container && !c.components?.length) o.push(tr('A box is still empty.'))
  })
  if (blocks && words > 4000) o.push(tr('All text blocks together may have at most 4000 characters, these have {0}.', words)); if (blocks && count > 40) o.push(tr('At most 40 parts are possible, these are {0}.', count))
  if (d.poll?.question?.text && d.poll.answers.filter((a: Data) => a.poll_media?.text).length < 1) o.push(tr('The poll needs at least one answer.'))
  return [...new Set(o.filter(x => !!x) as string[])]
}

// ---------- emojis: text in the panel, an object for Discord ----------
export const emojiText = (e: Data | null | undefined) => !e ? '' : e.id ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : (e.name ?? '')
export const emojiOf = (s: string): Data | undefined => { const m = /^<(a?):(\w+):(\d+)>$/.exec(s); return m ? { id: m[3], name: m[2], animated: !!m[1] } : s ? { name: s } : undefined }

/** Nothing but emojis, which Discord then shows large. */
export const onlyEmojis = (s: string) => { const l = s.match(/<a?:\w+:\d+>|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*|\p{Regional_Indicator}{2}/gu); return !!l && l.length <= 30 && !s.replace(/<a?:\w+:\d+>|[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D\s]/gu, '') }

// ---------- colored text ----------
/** Look of one character: text color 30–37, background 40–47, bold and underlined. */
export interface Ink { f?: number; b?: number; bold?: boolean; line?: boolean }
const codeOf = (i: Ink) => [i.bold && 1, i.line && 4, i.f, i.b].filter(Boolean).join(';')
/** Keeps the colors at their letters while the text is being changed. */
export function restyle(old: string, now: string, ink: Ink[]): Ink[] {
  let a = 0, z = 0; const max = Math.min(old.length, now.length)
  while (a < max && old[a] === now[a]) a++
  while (z < max - a && old[old.length - 1 - z] === now[now.length - 1 - z]) z++
  return [...ink.slice(0, a), ...Array.from({ length: now.length - a - z }, () => ink[a - 1] ?? {}), ...ink.slice(old.length - z)]
}
export function toAnsi(text: string, ink: Ink[]): string {
  let out = '', last = ''
  for (let n = 0; n < text.length; n++) { const c = codeOf(ink[n] ?? {}); if (c !== last) { out += `${last ? '\u001b[0m' : ''}${c ? `\u001b[${c}m` : ''}`; last = c } out += text[n] }
  return out + (last ? '\u001b[0m' : '')
}
/** The other way round, also for text from elsewhere. */
export function fromAnsi(s: string): { text: string; ink: Ink[] } {
  let now: Ink = {}, text = ''; const ink: Ink[] = []
  for (const [k, p] of s.split(/\u001b\[([\d;]*)m/).entries()) {
    if (k % 2) for (const c of (p || '0').split(';').map(Number)) now = !c ? {} : c === 1 ? { ...now, bold: true } : c === 4 ? { ...now, line: true } : c >= 30 && c < 38 ? { ...now, f: c } : c >= 40 && c < 48 ? { ...now, b: c } : now
    else { text += p; for (let n = 0; n < p.length; n++) ink.push(now) }
  }
  return { text, ink }
}
/** When something in Discord was created is part of its ID. */
export const born = (s: string) => { const id = /\d{15,22}/.exec(s)?.[0]; return id ? new Date(Number((BigInt(id) >> 22n) + 1420070400000n)) : null }
/** Messages out of a file: our own, a single one, or what other editors write. */
export function readMessages(v: unknown): { name: string; description: string | null; data: Data }[] {
  const out: { name: string; description: string | null; data: Data }[] = []
  const is = (d: any) => d && typeof d === 'object' && !Array.isArray(d) && ['content', 'embeds', 'components'].some(k => k in d) && ['embeds', 'components'].every(k => d[k] == null || (Array.isArray(d[k]) && d[k].every((x: unknown) => x && typeof x === 'object')))
  const go = (x: any, name: string, depth: number) => { if (!x || typeof x !== 'object' || depth > 6) return; if (Array.isArray(x)) return x.forEach(y => go(y, name, depth + 1)); const n = String(x.name || name).trim().slice(0, 100); if (is(x.data)) out.push({ name: n, description: typeof x.description === 'string' ? x.description.slice(0, 300) || null : null, data: normal(x.data) }); else if (is(x)) out.push({ name: n, description: null, data: normal(x) }); else for (const k of ['messages', 'saved_messages', 'backups', 'data']) go(x[k], n, depth + 1) }
  go(v, '', 0); return out
}

// ---------- links to messages and webhooks ----------
export const messageLink = (s: string) => { const m = /channels\/(\d+)\/(\d+)\/(\d+)/.exec(s); return m ? { guild: m[1]!, channel: m[2]!, message: m[3]! } : null }
export const webhookLink = (s: string) => { const m = /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)(?:.*[?&]thread_id=(\d+))?/.exec(s.trim()); return m ? { id: m[1]!, token: m[2]!, thread: m[3] ?? null } : null }

// ---------- plans ----------
export interface Plan { kind: 'once' | 'hour' | 'day' | 'week' | 'month' | 'cron'; time: string; days: number[]; dom: number; cron: string }
/** Reads the usual patterns of cron. Everything else stays as it is and can be changed as text. */
export function planOf(cron: string | null): Plan {
  const p: Plan = { kind: 'once', time: '09:00', days: [1], dom: 1, cron: cron ?? '' }
  if (!cron) return p
  const m = /^(\d{1,2}) (\d{1,2}|\*) (\d{1,2}|\*|\?) \* ([\d,]+|\*|\?)$/.exec(cron.trim())
  if (!m) return { ...p, kind: 'cron' }
  const [, min = '0', h = '*', dom = '*', dow = '*'] = m, any = (x: string) => x === '*' || x === '?', time = `${(any(h) ? '0' : h).padStart(2, '0')}:${min.padStart(2, '0')}`
  if (Number(min) > 59 || (!any(h) && Number(h) > 23)) return { ...p, kind: 'cron' }
  if (any(h)) return any(dom) && any(dow) ? { ...p, kind: 'hour', time } : { ...p, kind: 'cron' }
  if (!any(dom) && !any(dow)) return { ...p, kind: 'cron' }
  return !any(dow) ? { ...p, kind: 'week', time, days: [...new Set(dow.split(',').filter(Boolean).map(x => Number(x) % 7))] } : !any(dom) ? { ...p, kind: 'month', time, dom: Number(dom) } : { ...p, kind: 'day', time }
}
export function cronOf(p: Plan): string | null {
  const [h, m] = p.time.split(':').map(Number)
  return { once: null, hour: `${m} * * * *`, day: `${m} ${h} * * *`, week: `${m} ${h} * * ${[...p.days].sort().join(',')}`, month: `${m} ${h} ${p.dom} * *`, cron: p.cron.trim() }[p.kind]
}
