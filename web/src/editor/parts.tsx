import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type Any, Btn, call, EmojiField, F, hex, Pick, Text, useG } from '../lib.tsx'
import { type Entries, More, useMenu } from '../menu.tsx'
import { tr } from '../i18n.ts'
import type { Data, Upload } from './model.ts'
import { PEOPLE } from './preview.tsx'
import { PaintBox } from './tools.tsx'

export const PLACEHOLDERS: [string, string][] = [['{user.mention}', tr('Mention of the person')], ['{user.name}', tr('Name of the person')], ['{user.username}', tr('Account name of the person')], ['{user.id}', tr('ID of the person')], ['{user.avatar_url}', tr('Picture of the person (address)')], ['{server.name}', tr('Name of the server')], ['{server.member_count}', tr('Number of members')], ['{channel.mention}', tr('Mention of the channel')], ['{channel.name}', tr('Name of the channel')]]
interface Hint { at: number; end: number; sign: string; q: string }
const own = new Map<string, Promise<Any[]>>()
/** Suggestions while typing @, # or :name. */
function useHints(box: React.RefObject<HTMLTextAreaElement | null>, v: string, set: (v: string) => void) {
  const g = useG(), id = useId(), [h, setH] = useState<Hint | null>(null), [n, setN] = useState(0), [found, setFound] = useState<{ q: string; l: Any[] }>({ q: '', l: [] })
  const look = (s: string, caret: number) => { const m = /(?:^|[\s(*_~|>])([@#:])([\p{L}\p{N}_.-]{0,30})$/u.exec(s.slice(0, caret)); setN(0); setH(m && (m[1] !== ':' || m[2]!.length > 1) ? { at: caret - m[2]!.length - 1, end: caret, sign: m[1]!, q: m[2]!.toLowerCase() } : null) }
  useEffect(() => {
    if (!h || h.sign === '#' || (h.sign === '@' && !h.q)) return
    let gone = false; const key = h.sign + h.q, done = (l: Any[]) => { if (!gone) setFound({ q: key, l }) }
    if (h.sign === ':') { if (!own.has(g.id)) own.set(g.id, call('GET', `/p/g/${g.id}/emojis`).catch(() => { own.delete(g.id); return [] })); void own.get(g.id)!.then(done); return () => { gone = true } }
    const t = setTimeout(() => { call('GET', `/p/g/${g.id}/members?q=${encodeURIComponent(h.q)}`).then(r => done(r.members), () => {}) }, 200)
    return () => { gone = true; clearTimeout(t) }
  }, [h?.sign, h?.q])
  const has = (s: string) => s.toLowerCase().includes(h!.q), more = h && found.q === h.sign + h.q ? found.l : [], items: { key: string; text: string; put: string; dot?: string; img?: string }[] = !h ? []
    : h.sign === '#' ? g.channels.filter(c => c.type !== 4 && has(c.name)).map(c => ({ key: c.id, text: `#${c.name}`, put: `<#${c.id}>` }))
    : h.sign === ':' ? more.filter(e => has(e.name)).map(e => ({ key: e.id, text: `:${e.name}:`, put: `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`, img: e.url }))
    : [...['everyone', 'here'].filter(has).map(x => ({ key: x, text: `@${x}`, put: `@${x}` })), ...g.roles.filter(r => !r.everyone && has(r.name)).map(r => ({ key: r.id, text: `@${r.name}`, put: `<@&${r.id}>`, dot: hex(r.color) })), ...more.map(m => (PEOPLE.set(m.id, m.name), { key: m.id, text: `@${m.name}`, put: `<@${m.id}>`, img: m.avatar }))]
  const l = items.slice(0, 8), take = (x: (typeof l)[number]) => { set(v.slice(0, h!.at) + x.put + ' ' + v.slice(h!.end)); const at = h!.at + x.put.length + 1; setH(null); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(at, at) }) }
  const keys = (e: React.KeyboardEvent) => { if (!h || !l.length || e.nativeEvent.isComposing) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setN((n + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length) } else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); take(l[Math.min(n, l.length - 1)]!) } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setH(null) } }
  return { look, keys, close: () => setH(null), list: l.length > 0 && <div className="hints" role="listbox" aria-label={tr('Suggestions')} id={id}>{l.map((x, k) => <button key={x.key} type="button" role="option" aria-selected={k === n} className={k === n ? 'on' : ''} onMouseDown={e => e.preventDefault()} onMouseEnter={() => setN(k)} onClick={() => take(x)}>{x.img ? <img src={x.img} alt="" /> : x.dot && <span className="dot" style={{ background: x.dot }} />}{x.text}</button>)}</div> }
}
/** A text field that knows the formatting of Discord. */
export function Rich({ label, v, set, max, rows = 3, hint }: { label: string; v: string; set(v: string): void; max: number; rows?: number; hint?: string }) {
  const box = useRef<HTMLTextAreaElement>(null), g = useG(), [paint, setPaint] = useState(false), hints = useHints(box, v, set)
  const put = (before: string, after = '', line = false) => {
    const el = box.current!, a = el.selectionStart, b = el.selectionEnd, mid = v.slice(a, b), lead = line && a > 0 && v[a - 1] !== '\n' ? '\n' : ''
    set(v.slice(0, a) + lead + before + mid + after + v.slice(b))
    const at = a + lead.length + before.length; requestAnimationFrame(() => { el.focus(); el.setSelectionRange(at, at + mid.length) })
  }
  const more = (): Entries => [
    { label: tr('Placeholder'), icon: 'person', sub: PLACEHOLDERS.map(([k, l]) => ({ label: l, run: () => put(k) })) },
    { label: tr('Channel'), icon: 'list', sub: g.channels.filter(c => c.type !== 4).map(c => ({ label: `#${c.name}`, run: () => put(`<#${c.id}>`) })) },
    { label: tr('Role'), icon: 'shield', sub: g.roles.filter(r => !r.everyone).map(r => ({ label: r.name, dot: hex(r.color), run: () => put(`<@&${r.id}>`) })) },
    { label: tr('Date and time'), icon: 'clock', run: async () => { const x = await g.form({ title: tr('Date and time'), text: tr('Everyone sees it in their own time zone.'), yes: tr('Insert'), fields: [{ key: 't', label: tr('When'), type: 'datetime-local', needed: true }, { key: 's', label: tr('Shown as'), options: [['f', tr('Date and time')], ['D', tr('Date')], ['t', tr('Time')], ['R', tr('Time left')]] }] }); const n = x && new Date(x.t!).getTime(); if (n) put(`<t:${Math.floor(n / 1000)}:${x.s}>`) } },
    '-', { label: tr('Heading'), icon: 'edit', run: () => put('## ', '', true) }, { label: tr('Small text'), icon: 'edit', run: () => put('-# ', '', true) }, { label: tr('List'), icon: 'list', run: () => put('- ', '', true) }, { label: tr('Quote'), icon: 'list', run: () => put('> ', '', true) }, { label: tr('Link'), icon: 'out', run: () => put('[', '](https://)') }, { label: tr('Colored text'), icon: 'edit', run: () => setPaint(true) }, { label: tr('Code block'), icon: 'copy', run: () => put('```\n', '\n```', true) },
  ]
  const B = ({ t, a, b = a, title }: { t: ReactNode; a: string; b?: string; title: string }) => <button type="button" title={title} aria-label={title} onMouseDown={e => e.preventDefault()} onClick={() => put(a, b)}>{t}</button>
  return <div className="f rich"><div className="tools"><span>{label}</span><B t={<b>B</b>} a="**" title={tr('Bold')} /><B t={<i>I</i>} a="*" title={tr('Italic')} /><B t={<u>U</u>} a="__" title={tr('Underlined')} /><B t={<s>S</s>} a="~~" title={tr('Crossed out')} /><B t="▒" a="||" title={tr('Spoiler')} /><B t="</>" a="`" title={tr('Code')} /><EmojiField v="" set={e => put(e)} /><button type="button" aria-haspopup="menu" title={tr('Insert')} aria-label={tr('Insert')} onClick={e => { const b = e.currentTarget.getBoundingClientRect(); g.menu({ x: b.left, y: b.bottom + 4, items: more() }) }}>+</button></div>
    <textarea ref={box} className="in" aria-label={label} rows={rows} value={v} onChange={e => { set(e.target.value); hints.look(e.target.value, e.target.selectionStart) }} onKeyDown={hints.keys} onBlur={hints.close} />{hints.list}{paint && <PaintBox close={() => setPaint(false)} use={x => put(x, '', true)} />}{(hint || v.length > max * 0.8) && <small className={v.length > max ? 'over' : ''}>{v.length > max * 0.8 ? `${v.length} / ${max}` : hint}</small>}</div>
}
export function Color({ v, set }: { v: number | null | undefined; set(v: number | null): void }) {
  const [t, setT] = useState<string | null>(null), code = v ? hex(v) : ''
  return <div className="row no"><input type="color" className="in" style={{ height: 38, padding: 3 }} value={hex(v ?? 0)} onChange={e => set(parseInt(e.target.value.slice(1), 16) || 1)} aria-label={tr('Color')} /><input className="in" style={{ width: 96, flex: 'none' }} aria-label={tr('Color as a code')} placeholder="#58c08a" maxLength={7} value={t ?? code} onChange={e => { const x = e.target.value.trim(), m = /^#?([\da-f]{6})$/i.exec(x); setT(x); if (m) set(parseInt(m[1]!, 16) || 1); else if (!x) set(null) }} onBlur={() => setT(null)} />{!!v && <Btn onClick={() => set(null)}>{tr('None')}</Btn>}</div>
}
/** The address of a picture, or one of the files that go with the message. */
export function Picture({ label, v, set, files }: { label: string; v: string; set(v: string): void; files: Upload[] }) {
  const pics = files.filter(f => /^data:image\//.test(f.data_url))
  return <F label={label}><Text v={v} set={set} placeholder="https://" />{pics.length > 0 && <Pick v={v.startsWith('attachment://') ? v : ''} set={set} options={[['', tr('Or one of the files')], ...pics.map(p => [`attachment://${p.name}`, p.name] as [string, string])]} />}</F>
}
/** The entries for moving, copying and deleting something in a list. */
export const listEntries = <X,>(l: X[], n: number, set: (l: X[]) => void, copy?: () => void): Entries => {
  const move = (by: number) => { const o = [...l]; [o[n], o[n + by]] = [o[n + by]!, o[n]!]; set(o) }
  return [n > 0 && { label: tr('Move up'), icon: 'up', run: () => move(-1) }, n < l.length - 1 && { label: tr('Move down'), icon: 'low', run: () => move(1) }, copy && { label: tr('Duplicate'), icon: 'copy', run: copy }, '-', { label: tr('Remove'), icon: 'trash', bad: true, run: () => set(l.filter((_, k) => k !== n)) }]
}
/** Something that can be folded up, with its actions in a menu. */
export function Fold({ title, sub, start = true, color, menu, children }: { title: string; sub?: string; start?: boolean; color?: string; menu(): Entries; children: ReactNode }) {
  const [open, setOpen] = useState(start), on = useMenu()
  return <section className="fold" style={color ? { borderLeftColor: color } : undefined}><header {...on(menu)}><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={open ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'} /></svg><b>{title}</b>{sub && <span className="dim small">{sub}</span>}</button><More items={menu} label={title} /></header>{open && <div className="stack">{children}</div>}</section>
}
export type Up = (p: Data) => void
const local = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : '' }
/** A date with a time of day, in the time zone of the browser. */
export const Moment = ({ v, set, label }: { v: string | null; set(v: string | null): void; label?: string }) => <input className="in" aria-label={label} type="datetime-local" value={v ? local(v) : ''} onChange={e => { const t = new Date(e.target.value); set(Number.isFinite(t.getTime()) ? t.toISOString() : null) }} />
