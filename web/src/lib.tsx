import { lang, LANGS, say, tr } from './i18n.ts'
import type { FormAt, MenuAt } from './menu.tsx'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'

export type Any = any
/** Time zone of the bot, set after the login. */
export const time = { zone: 'Europe/Berlin' }
export const Guild = createContext<{ id: string; roles: Any[]; channels: Any[]; reload(): void; ask(text: string, yes?: string): Promise<boolean>; form(f: FormAt): Promise<Record<string, string> | null>; menu(m: MenuAt): void; /** Opens the window of a member. */ person(id: string): void; toast(t: string, bad?: boolean): void }>(null!)
export const useG = () => useContext(Guild)

export async function call(method: string, path: string, body?: unknown): Promise<Any> {
  const r = await fetch(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }).catch(() => { throw new Error(tr('The bot cannot be reached.')) })
  const j = await r.json().catch(() => ({}))
  // The login has ended. The start page asks for a new one.
  if (r.status === 401 && !path.startsWith('/p/setup')) location.assign('/')
  if (!r.ok) throw new Error(j.error ? say(j.error) : tr('Error {0}', r.status))
  return j
}
/** Calls below the current server, with errors shown as a toast. Resolves to null after an error. */
export function useApi() {
  const g = useG()
  return useCallback(async (method: string, path: string, body?: unknown, done?: string) => {
    try { const r = await call(method, `/p/g/${g.id}${path}`, body); if (r?.note) g.toast(say(r.note)); else if (done) g.toast(done); return r ?? true } catch (e) { g.toast((e as Error).message, true); return null }
  }, [g.id])
}
// ---------- live updates ----------
const subs = new Set<(e: { type: string; guild: string }) => void>()
let es: EventSource | null = null
function listen(first = true) {
  es = new EventSource('/p/live'); es.onmessage = m => { const e = JSON.parse(m.data); for (const s of subs) s(e) }; es.onopen = () => { if (!first) for (const s of subs) s({ type: '*', guild: '*' }); first = false }
  // The browser gives up after an answer like 404 or 502, which happens while the bot restarts.
  const mine = es; es.onerror = () => { if (mine.readyState === EventSource.CLOSED && es === mine) setTimeout(() => { if (es === mine) listen(false) }, 5000) }
}
// Browsers keep a page that was left for the back button, and its connection with it. After six of them nothing loads any more.
addEventListener('pagehide', () => { es?.close() }); addEventListener('pageshow', e => { if (e.persisted && es) listen(false) })
export function useLive(types: string[], fn: () => void) {
  const g = useContext(Guild), ref = useRef(fn); ref.current = fn
  useEffect(() => {
    if (!es) listen()
    let t: ReturnType<typeof setTimeout> | undefined
    const s = (e: { type: string; guild: string }) => { if (e.type !== '*' && (e.guild !== g?.id || !types.includes(e.type))) return; clearTimeout(t); t = setTimeout(() => ref.current(), 120) }
    subs.add(s)
    return () => { subs.delete(s); clearTimeout(t) }
  }, [g?.id, types.join()])
}
export function useLoad<T = Any>(path: string | null, live: string[] = []): [T | null, () => void] {
  const g = useG(), [d, set] = useState<T | null>(null), seq = useRef(0)
  const load = useCallback(() => { if (path === null) return; const n = ++seq.current; call('GET', `/p/g/${g.id}${path}`).then(r => { if (n === seq.current) set(r) }, e => g.toast(e.message, true)) }, [g.id, path])
  useEffect(() => { set(null); load() }, [load])
  useLive(live, load)
  return [d, load]
}
export function useSettings(module: string) {
  const [d, load] = useLoad(`/settings/${module}`), api = useApi(), g = useG(), [v, setV] = useState<Any>(null), [saved, setSaved] = useState('')
  useEffect(() => { if (d) { setV(d); setSaved(JSON.stringify(d)) } }, [d])
  const save = async () => { const r = await api('PUT', `/settings/${module}`, v, tr('Saved')); if (r) { setV(r); setSaved(JSON.stringify(r)); g.reload() } return !!r }
  /** Saves one value right away and leaves other unsaved changes alone. */
  const now = async (p: Any, done: string) => { const r = await api('PUT', `/settings/${module}`, { ...JSON.parse(saved), ...p }, done); if (r) { setSaved(JSON.stringify(r)); setV((x: Any) => ({ ...x, ...p })); g.reload() } return !!r }
  return { v, load, now, set: (p: Any) => setV((x: Any) => ({ ...x, ...p })), save, reset: () => setV(JSON.parse(saved)), dirty: !!v && JSON.stringify(v) !== saved }
}
export type Form = ReturnType<typeof useSettings>

// ---------- building blocks ----------
export const Head = ({ title, text, children }: { title: string; text?: string; children?: ReactNode }) => <div className="head"><div><h1>{title}</h1>{text && <p>{text}</p>}</div>{children && <div className="row">{children}</div>}</div>
export const Card = ({ title, text, children }: { title?: string; text?: string; children: ReactNode }) => <section className="card">{title && <h2>{title}</h2>}{text && <p>{text}</p>}{children}</section>
/** Settings, one per line: what it is on the left, the control on the right. */
export const Sheet = ({ title, text, children }: { title?: string; text?: ReactNode; children: ReactNode }) => <section className="card">{title && <h2>{title}</h2>}{text && <p>{text}</p>}<div className="rows">{children}</div></section>
/** The main switch of a feature. It works immediately, without saving. */
export function Power({ f, name, on, off }: { f: Form; name: string; on: string; off: string }) {
  const [busy, setBusy] = useState(false), v = f.v.enabled
  return <div className={`power ${v ? 'on' : ''}`}><div><b>{v ? tr('{0}: on', name) : tr('{0}: off', name)}</b><span>{v ? on : off}</span></div><Btn kind={v ? '' : 'pri'} busy={busy} onClick={async () => { setBusy(true); await f.now({ enabled: !v }, v ? tr('Turned off') : tr('Turned on')); setBusy(false) }}>{v ? tr('Turn off') : tr('Turn on')}</Btn></div>
}
export const Btn = ({ kind = '', busy, ...p }: { kind?: string; busy?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...p} disabled={p.disabled || busy} className={`btn ${kind}`} />
/** Button that stays disabled while its action runs, so nothing is sent twice. */
export function Do({ run, ...p }: { run(): Promise<unknown>; kind?: string; children: ReactNode; disabled?: boolean; title?: string }) { const [b, set] = useState(false), alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false } }, []); return <Btn {...p} busy={b} onClick={async () => { set(true); try { await run() } finally { if (alive.current) set(false) } }} /> }
export function F({ label, hint, wide, group, children }: { label: string; hint?: ReactNode; wide?: boolean; group?: boolean; children: ReactNode }) { const El = group ? 'div' : 'label'; return <El className={wide ? 'f wide' : 'f'} {...(group && { role: 'group', 'aria-label': label })}><span>{label}</span>{children}{hint && <small>{hint}</small>}</El> }
export const Text = ({ v, set, area, ...p }: { v: string; set(v: string): void; area?: boolean; placeholder?: string; maxLength?: number; type?: string }) => area ? <textarea className="in" value={v} onChange={e => set(e.target.value)} {...p} /> : <input className="in" value={v} onChange={e => set(e.target.value)} {...p} />
export function Num({ v, set, min = 0, max = 1e6, step, unit, label }: { v: number; set(v: number): void; min?: number; max?: number; step?: number; unit?: string; label?: string }) { const [t, setT] = useState(String(v)); useEffect(() => { if (Number(t) !== v) setT(String(v)) }, [v]); const box = <input className="in" aria-label={label} type="number" value={t} min={min} max={max} step={step} onChange={e => { setT(e.target.value); if (e.target.value !== '' && Number.isFinite(e.target.valueAsNumber)) set(Math.min(max, Math.max(min, e.target.valueAsNumber))) }} onBlur={() => setT(String(v))} />; return unit ? <span className="num">{box}{unit}</span> : box }
export const Toggle = ({ v, set, label, hint }: { v: boolean; set(v: boolean): void; label: string; hint?: string }) => <label className="tg"><input type="checkbox" role="switch" checked={v} onChange={e => set(e.target.checked)} /><span>{label}{hint && <small>{hint}</small>}</span></label>
export const Pick = ({ v, set, options }: { v: string | number; set(v: string): void; options: [string | number, string][] }) => <select className="in" value={v} onChange={e => set(e.target.value)}>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
export const TEXTY = [0, 5], VOICE = [2, 13]
export function ChannelPick({ v, set, types = TEXTY, none = tr('None'), label }: { v: string | null; set(v: string | null): void; types?: number[]; none?: string; label?: string }) {
  const { channels } = useG(), cat = (id: string | null) => channels.find(c => c.id === id)
  const list = channels.filter(c => types.includes(c.type)).sort((a, b) => (cat(a.parent)?.position ?? -1) - (cat(b.parent)?.position ?? -1) || a.position - b.position)
  return <select className="in" aria-label={label} value={v ?? ''} onChange={e => set(e.target.value || null)}><option value="">{none}</option>{v && !list.some(c => c.id === v) && <option value={v}>{tr('Deleted channel')}</option>}{list.map(c => <option key={c.id} value={c.id}>{c.type === 4 ? '' : VOICE.includes(c.type) ? '🔊 ' : '# '}{c.name}{c.parent ? ` (${cat(c.parent)?.name ?? ''})` : ''}</option>)}</select>
}
export const hex = (n: number) => (n ? `#${n.toString(16).padStart(6, '0')}` : '#8a958e')
export function RolePick({ v, set, none = tr('None'), all }: { v: string | null; set(v: string | null): void; none?: string; all?: boolean }) { const { roles } = useG(); return <select className="in" value={v ?? ''} onChange={e => set(e.target.value || null)}><option value="">{none}</option>{v && !roles.some(r => r.id === v) && <option value={v}>{tr('Deleted role')}</option>}{roles.filter(r => !r.everyone && (all || !r.managed)).map(r => <option key={r.id} value={r.id} disabled={!all && !r.editable}>{r.name}{!all && !r.editable ? ` (${tr('above the bot')})` : ''}</option>)}</select> }
export function RoleChips({ v, set, all = true, label = tr('Add role') }: { v: string[]; set(v: string[]): void; all?: boolean; label?: string }) {
  const { roles } = useG()
  return <div className="chips">{v.map(id => { const r = roles.find(x => x.id === id); return <span className="chip" key={id}><span className="dot" style={{ background: hex(r?.color ?? 0) }} />{r?.name ?? tr('Deleted')}<button type="button" aria-label={tr('Remove {0}', r?.name ?? id)} onClick={() => set(v.filter(x => x !== id))}>✕</button></span> })}
    <select className="btn sm" aria-label={label} value="" onChange={e => e.target.value && set([...v, e.target.value])}><option value="">+ {label}</option>{roles.filter(r => !r.everyone && !v.includes(r.id) && (all || (r.editable && !r.managed))).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
}
export function ChannelChips({ v, set, categories }: { v: string[]; set(v: string[]): void; categories?: boolean }) { const { channels } = useG(); return <div className="chips">{v.map(id => <span className="chip" key={id}>{channels.find(c => c.id === id)?.type === 4 ? '📁 ' : '#'}{channels.find(c => c.id === id)?.name ?? tr('deleted')}<button type="button" aria-label={tr('Remove')} onClick={() => set(v.filter(x => x !== id))}>✕</button></span>)}<select className="btn sm" aria-label={tr('Add channel')} value="" onChange={e => e.target.value && set([...v, e.target.value])}><option value="">+ {tr('Add channel')}</option>{channels.filter(c => (categories || c.type !== 4) && !v.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.type === 4 ? '📁 ' : ''}{c.name}</option>)}</select></div> }
/** One entry per line. Keeps what is being typed, including empty lines, until it is saved. */
export function Lines({ v, set, ...p }: { v: string[]; set(v: string[]): void; placeholder?: string }) { const [t, setT] = useState(v.join('\n')); useEffect(() => { if (t.split('\n').map(s => s.trim()).filter(Boolean).join('\n') !== v.join('\n')) setT(v.join('\n')) }, [v]); return <textarea className="in" value={t} onChange={e => { setT(e.target.value); set(e.target.value.split('\n').map(s => s.trim()).filter(Boolean)) }} {...p} /> }
export function Modal({ title, close, wide, children }: { title: string; close(): void; wide?: boolean; children: ReactNode }) { const r = useRef<HTMLDialogElement>(null); useEffect(() => { r.current?.showModal() }, []); return <dialog ref={r} className={wide ? 'wide' : ''} onCancel={e => { if (e.target !== e.currentTarget) return; e.preventDefault(); close() }}><h2>{title}</h2>{children}</dialog> }
/** Every text is chosen while the page loads, so a change loads it again. */
export const Language = () => <select className="in lang" aria-label={tr('Language')} value={lang.code} onChange={e => { localStorage.setItem('lang', e.target.value); location.reload() }}>{Object.entries(LANGS).map(([k, l]) => <option key={k} value={k} lang={k}>{l}</option>)}</select>
export const Tabs = ({ v, set, items }: { v: string; set(v: string): void; items: [string, string][] }) => <div className="tabs" role="tablist">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={v === k} className={v === k ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</div>
export const SaveBar = ({ f }: { f: Form }) => f.dirty ? <div className="bar"><span className="grow">{tr('You have unsaved changes.')}</span><Btn onClick={f.reset}>{tr('Discard')}</Btn><Do kind="pri" run={f.save}>{tr('Save')}</Do></div> : null
export const when = (t: number) => new Date(t).toLocaleString(lang.locale, { dateStyle: 'medium', timeStyle: 'short' })
export const ago = (t: number) => { const s = (Date.now() - t) / 1000, f = new Intl.RelativeTimeFormat(lang.locale, { numeric: 'auto' }); return s < 60 ? tr('just now') : s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : f.format(-Math.floor(s / 86400), 'day') }
export const span = (ms: number) => { const m = Math.round(ms / 6e4); return m < 60 ? tr('{0} min', m) : m < 1440 ? tr('{0} h {1} min', Math.floor(m / 60), m % 60) : tr('{0} d {1} h', Math.floor(m / 1440), Math.floor((m % 1440) / 60)) }
export const VARS = '{user.mention}, {user.name}, {server.name}, {server.member_count}'
const EMOJI = import.meta.glob('../../node_modules/@emoji-mart/data/i18n/{en,de,fr,es,it,pt,nl,pl,tr,ru,uk,ja,ko,zh}.json')
export function EmojiField({ v, set }: { v: string; set(v: string): void }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null), g = useG()
  useEffect(() => {
    if (!open) return
    let gone = false
    void Promise.all([import('emoji-mart'), import('@emoji-mart/data'), EMOJI[`../../node_modules/@emoji-mart/data/i18n/${lang.code}.json`]!(), call('GET', `/p/g/${g.id}/emojis`)]).then(([m, data, en, own]) => {
      if (gone || !box.current) return
      const el = new (m as Any).Picker({ data: (data as Any).default, locale: lang.code, theme: 'dark', previewPosition: 'none', skinTonePosition: 'search', i18n: { ...(en as Any).default, categories: { ...(en as Any).default.categories, server: tr('Server') } }, custom: own.length ? [{ id: 'server', name: tr('Server'), emojis: own.map((e: Any) => ({ id: e.id, name: e.name, keywords: [e.name], skins: [{ src: e.url }] })) }] : [], onEmojiSelect: (e: Any) => { const o = own.find((x: Any) => x.id === e.id); set(o ? `<${o.animated ? 'a' : ''}:${o.name}:${o.id}>` : e.native); setOpen(false) } })
      box.current.replaceChildren(el)
    })
    const out = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', out)
    return () => { gone = true; document.removeEventListener('mousedown', out) }
  }, [open])
  return <div className="pick row no" ref={wrap}><Btn aria-label={tr('Choose an emoji')} onClick={() => setOpen(!open)}><Emoji v={v} /></Btn>{v && <Btn kind="sm" aria-label={tr('Remove emoji')} onClick={() => set('')}>✕</Btn>}{open && <div className="pop" ref={box} />}</div>
}
export const Emoji = ({ v }: { v: string }) => { const m = /^<(a?):(\w+):(\d+)>$/.exec(v); return m ? <img alt={m[2]} width={20} height={20} src={`https://cdn.discordapp.com/emojis/${m[3]}.${m[1] ? 'gif' : 'png'}?size=48`} /> : <span>{v || '🙂+'}</span> }
export const readFile = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f) })

/** Picture chooser that also takes dropped files. */
export function FilePick({ onFiles, multiple, accept = 'image/png,image/jpeg,image/gif,image/webp', title, hint, children }: { onFiles(f: File[]): void; multiple?: boolean; accept?: string; title: string; hint?: string; children?: ReactNode }) {
  const r = useRef<HTMLInputElement>(null), [over, setOver] = useState(false)
  return <button type="button" className={`drop ${over ? 'over' : ''}`} onClick={() => r.current?.click()} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); const l = [...e.dataTransfer.files]; if (l.length) onFiles(multiple ? l : l.slice(0, 1)) }}>
    {children ?? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4" /></svg>}<span><b>{title}</b>{hint && <small>{hint}</small>}</span>
    <input ref={r} type="file" hidden multiple={multiple} accept={accept} onClick={e => e.stopPropagation()} onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) onFiles(l) }} /></button>
}
/** Sends a message once and from then on edits, moves or deletes that same message. */
export function Publish({ at, f, path, done }: { at: { channel: string; message: string } | null; f: Form; path: string; done(): void }) {
  const [pick, setPick] = useState<string | null>(null), api = useApi(), g = useG(), ch = pick ?? at?.channel ?? null, moved = !!at && ch !== at.channel
  return <><F label={tr('Channel')} hint={at ? <>{tr('Published.')} <a href={`https://discord.com/channels/${g.id}/${at.channel}/${at.message}`} target="_blank" rel="noreferrer">{tr('Open the message in Discord')}</a></> : tr('Not published yet.')}><ChannelPick none={tr('Please choose')} v={ch} set={setPick} /></F>
    <div className="row end">{at && <Do kind="bad" run={async () => { if (await g.ask(tr('Delete the message in Discord? Your settings stay.')) && await api('DELETE', path, undefined, tr('Message deleted'))) { setPick(null); done() } }}>{tr('Delete message')}</Do>}<Do kind="pri" disabled={!ch} run={async () => { if (f.dirty && !await f.save()) return; if (await api('POST', path, { channel: ch }, moved ? tr('Message moved') : at ? tr('Message updated') : tr('Message sent'))) { setPick(null); f.load(); done(); g.reload() } }}>{moved ? tr('Move message') : at ? tr('Update message') : tr('Send message')}</Do></div></>
}
/** Settings whose message in Discord follows every save. */
export function usePublished(module: string, path: string, at: { channel: string } | null | undefined): Form { const f = useSettings(module), api = useApi(), g = useG(); return { ...f, save: async () => { const ok = await f.save(); if (ok && at && (await api('POST', path, { channel: null }))?.updated) g.toast(tr('Saved, the message in Discord is up to date')); return ok } } }
