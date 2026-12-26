import { createPortal } from 'react-dom'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Btn, F, Modal, Pick, Text, useG } from './lib.tsx'
import { tidy } from './tidy.ts'
import { tr } from './i18n.ts'

/** Right-click menus, the server list and small forms, all in the look of the panel. */
export interface Entry {
  label: string; icon?: keyof typeof ICONS; /** Picture or colored dot in front of the label. */ img?: string | null; dot?: string; bad?: boolean
  /** Not possible right now, and why. */ off?: string | false | null
  /** A switch. The menu stays open, and an answer of false or null undoes the change. */ check?: boolean; toggle?(on: boolean): Promise<unknown>
  /** One of several, the chosen one has a tick. */ chosen?: boolean
  run?(): unknown; href?: string; download?: boolean; sub?: Entries
}
export type Entries = (Entry | '-' | false | null | undefined | 0 | '')[]
export interface MenuAt { x: number; y: number; items: Entries | Promise<Entries | null>; head?: ReactNode; width?: number }
export interface Field { key: string; label: string; hint?: string; value?: string; area?: boolean; max?: number; needed?: boolean; placeholder?: string; type?: string; options?: [string, string][] }
export interface FormAt { title: string; text?: string; fields: Field[]; yes: string; bad?: boolean }

const ICONS = {
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.500-6 8-6s8 2 8 6', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', shield: 'M12 3l8 4v5c0 5-3.500 8-8 9-4.500-1-8-4-8-9V7z', warn: 'M12 4 2.500 20h19zM12 10v4M12 17v.01', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  kick: 'M14 4h5v16h-5M4 12h11M11 8l4 4-4 4', ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.600 5.600l12.800 12.800', lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  plus: 'M12 5v14M5 12h14', folder: 'M3 6h7l2 2h9v11H3z', down: 'M12 4v12M7 11l5 5 5-5M4 20h16', play: 'M7 4l12 8-12 8z', pause: 'M8 5v14M16 5v14', redo: 'M20 5v5h-5M20 10a8 8 0 1 0 0 5', people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M16 3.500a4 4 0 0 1 0 7M18 15c2.500.700 4 2.700 4 6',
  mute: 'M4 10v4h4l5 4V6L8 10zM17 9l4 6M21 9l-4 6', send: 'M4 12 20 4l-5 16-3-7z', tag: 'M4 4h8l8 8-8 8-8-8zM8 8v.01', up: 'M12 19V5M6 11l6-6 6 6', low: 'M12 5v14M6 13l6 6 6-6', check: 'M5 12.500l4.500 4.500L19 7.500', list: 'M9 6h11M9 12h11M9 18h11M4 6v.01M4 12v.01M4 18v.01',
}
const Svg = ({ d, className = 'ic' }: { d: string; className?: string }) => <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>

type Place = { x: number; y: number } | { beside: DOMRect }
function Panel({ items, place, close, head, width, label, back }: { items: (Entry | '-')[]; place: Place; close(): void; head?: ReactNode; width?: number; label?: string; back?(): void }) {
  const r = useRef<HTMLDivElement>(null), [at, setAt] = useState<{ left: number; top: number } | null>(null), [sub, setSub] = useState<{ n: number; rect: DOMRect; keys: boolean } | null>(null), wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [on, setOn] = useState<Record<number, boolean>>({})
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = r.current!, W = innerWidth - 8, H = innerHeight - 8
    const left = 'beside' in place ? (place.beside.right - 4 + w <= W ? place.beside.right - 4 : place.beside.left - w + 4) : place.x + w <= W ? place.x : place.x - w, top = 'beside' in place ? place.beside.top - 6 : place.y
    setAt({ left: Math.max(8, Math.min(left, W - w)), top: Math.max(8, Math.min(top, H - h)) })
  }, [items.length])
  const buttons = () => [...r.current!.querySelectorAll<HTMLElement>(':scope>[data-n]')]
  useEffect(() => { if (back) buttons()[0]?.focus({ preventScroll: true }); else r.current!.focus({ preventScroll: true }); return () => clearTimeout(wait.current) }, [])
  const open = (n: number, el: HTMLElement, keys = false) => { clearTimeout(wait.current); setSub({ n, rect: el.getBoundingClientRect(), keys }) }
  const act = (x: Entry, n: number, el: HTMLElement, keys: boolean) => {
    if (x.off) return
    if (x.sub) return open(n, el, keys)
    if (x.toggle) { const now = !(on[n] ?? x.check); const show = (v: boolean) => { x.check = v; setOn(o => ({ ...o, [n]: v })) }; show(now) /* also in the entry: a submenu is built anew each time it opens */; void x.toggle(now).then(ok => { if (ok === false || ok === null) show(!now) }); return }
    close(); void x.run?.()
  }
  const key = (e: React.KeyboardEvent) => {
    const l = buttons(), now = l.indexOf(document.activeElement as HTMLElement), to = (n: number) => l[(n + l.length) % l.length]?.focus()
    const x = now >= 0 ? items[Number(l[now]!.dataset.n)] as Entry : null
    if (e.key === 'ArrowDown') to(now + 1); else if (e.key === 'ArrowUp') to(now < 0 ? l.length - 1 : now - 1); else if (e.key === 'Home') to(0); else if (e.key === 'End') to(l.length - 1)
    else if (e.key === 'ArrowRight' && x?.sub && !x.off) open(Number(l[now]!.dataset.n), l[now]!, true); else if (e.key === 'ArrowLeft' && back) back(); else if (e.key === 'Tab') close()
    else if ((e.key === 'Enter' || e.key === ' ') && x && !x.href) act(x, Number(l[now]!.dataset.n), l[now]!, true)
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) { const k = e.key.toLowerCase(), order = [...l.slice(now + 1), ...l.slice(0, now + 1)]; order.find(b => (items[Number(b.dataset.n)] as Entry).label.toLowerCase().startsWith(k))?.focus() } else return
    e.preventDefault(); e.stopPropagation()
  }
  const child = sub && items[sub.n] !== '-' ? items[sub.n] as Entry : null
  return <><div ref={r} className="ctx" role="menu" aria-label={label} tabIndex={-1} onKeyDown={key} onContextMenu={e => e.preventDefault()} style={{ ...(at ?? { left: 0, top: 0, opacity: 0 }), width }}>
    {head && <div className="ctxh">{head}</div>}
    {items.map((x, n) => {
      if (x === '-') return <hr key={n} />
      const ticked = on[n] ?? x.check, body = <>{x.img !== undefined ? (x.img ? <img src={x.img} alt="" /> : <span className="none" aria-hidden="true">{[...x.label][0]}</span>) : x.dot ? <span className="dot" style={{ background: x.dot }} /> : x.icon && <Svg d={ICONS[x.icon]} />}<span className="nm">{x.label}{x.off && x.off !== ' ' && <small>{x.off}</small>}</span>{x.toggle && <span className={`box ${ticked ? 'on' : ''}`}>{ticked && <Svg d={ICONS.check} />}</span>}{x.chosen && <Svg d={ICONS.check} className="ic tick" />}{x.sub && <Svg d="M9 6l6 6-6 6" className="ic more" />}</>
      const p = { 'data-n': n, tabIndex: -1, className: `${x.bad ? 'bad' : ''} ${sub?.n === n ? 'on' : ''}`, 'aria-disabled': x.off ? true : undefined, onPointerEnter: (e: React.PointerEvent<HTMLElement>) => { if (e.pointerType !== 'mouse') return; const el = e.currentTarget; el.focus({ preventScroll: true }); clearTimeout(wait.current); wait.current = setTimeout(() => { if (x.sub && !x.off) open(n, el); else setSub(null) }, 130) } }
      return x.href && !x.off ? <a key={n} role="menuitem" {...p} href={x.href} {...(x.download ? { download: '' } : { target: '_blank', rel: 'noreferrer' })} onClick={() => setTimeout(close)}>{body}</a>
        : <button key={n} type="button" role={x.toggle ? 'menuitemcheckbox' : x.chosen !== undefined ? 'menuitemradio' : 'menuitem'} aria-checked={x.toggle ? !!ticked : x.chosen} aria-haspopup={x.sub ? 'menu' : undefined} aria-expanded={x.sub ? sub?.n === n : undefined} {...p} onClick={e => act(x, n, e.currentTarget, false)}>{body}</button>
    })}
    {!items.length && <span className="empty">{tr('Nothing here.')}</span>}</div>
    {child?.sub && <Panel key={sub!.n} items={tidy(child.sub)} place={{ beside: sub!.rect }} close={close} label={child.label} back={() => { const n = sub!.n; setSub(null); r.current!.querySelector<HTMLElement>(`:scope>[data-n="${n}"]`)?.focus() }} />}</>
}
export function Menu({ m, close: end }: { m: MenuAt; close(): void }) {
  const [items, setItems] = useState(Array.isArray(m.items) ? tidy(m.items) : null), before = useRef(document.activeElement as HTMLElement | null), wrap = useRef<HTMLDivElement>(null)
  // Everything outside an open window is out of reach, so a menu that belongs to a window has to stand in it.
  const [home] = useState(() => [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body)
  const close = () => { if (wrap.current?.contains(document.activeElement)) before.current?.focus({ preventScroll: true }); end() }
  useEffect(() => { let gone = false; if (!Array.isArray(m.items)) void m.items.then(l => { if (gone) return; if (l) setItems(tidy(l)); else end() }); return () => { gone = true } }, [])
  useEffect(() => {
    const out = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) close() }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }
    document.addEventListener('pointerdown', out, true); document.addEventListener('scroll', out, true); document.addEventListener('keydown', esc, true); addEventListener('resize', close); addEventListener('blur', close)
    return () => { document.removeEventListener('pointerdown', out, true); document.removeEventListener('scroll', out, true); document.removeEventListener('keydown', esc, true); removeEventListener('resize', close); removeEventListener('blur', close) }
  }, [])
  return createPortal(<div ref={wrap}>{items && <Panel items={items} place={{ x: m.x, y: m.y }} close={close} head={m.head} width={m.width} />}</div>, home)
}

/** What an element needs so that a right-click (or the menu key) opens a menu. Shift keeps the menu of the browser, and so do text fields and links. */
export function useMenu() {
  const g = useG()
  return (items: () => Entries | Promise<Entries | null>, head?: ReactNode) => ({
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      const el = e.target as Element
      if (e.shiftKey || el.closest('input,textarea,select') || (el.closest('dialog') && !el.closest('dialog')!.contains(e.currentTarget)) || (el.closest('a') && el.closest('a') !== e.currentTarget)) return
      e.preventDefault(); e.stopPropagation()
      const b = e.currentTarget.getBoundingClientRect(), at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: b.left + 24, y: b.top + b.height / 2 }
      g.menu({ ...at, items: items(), head })
    },
  })
}
/** The same menu for touch screens and for everybody who does not think of the right mouse button. */
export function More({ items, head, label }: { items(): Entries | Promise<Entries | null>; head?: ReactNode; label: string }) {
  const g = useG()
  return <button type="button" className="btn sm dots" aria-haspopup="menu" aria-label={tr('Actions for {0}', label)} title={tr('Actions')} onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); const b = e.currentTarget.getBoundingClientRect(); g.menu({ x: b.left, y: b.bottom + 4, items: items(), head }) }}><Svg d="M5 12v.01M12 12v.01M19 12v.01" /></button>
}
export const Face = ({ img, name, text }: { img?: string | null; name: string; text?: string }) => <>{img && <img className="av" src={img} alt="" />}<span><b>{name}</b>{text && <small>{text}</small>}</span></>

/** Asks for one or a few values. Answers null when it was cancelled. */
export function Form({ f, done }: { f: FormAt; done(v: Record<string, string> | null): void }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(f.fields.map(x => [x.key, x.value ?? x.options?.[0]?.[0] ?? '']))), box = useRef<HTMLFormElement>(null)
  useEffect(() => { const el = box.current?.querySelector<HTMLInputElement>('input,textarea'); el?.focus(); el?.select?.() }, [])
  return <Modal title={f.title} close={() => done(null)}><form ref={box} className="stack" onSubmit={e => { e.preventDefault(); if (!f.fields.some(x => x.needed && !v[x.key]!.trim())) done(v) }}>{f.text && <p style={{ whiteSpace: 'pre-line' }}>{f.text}</p>}
    {f.fields.map(x => <F key={x.key} label={x.label} hint={x.hint}>{x.options ? <Pick v={v[x.key]!} set={s => setV({ ...v, [x.key]: s })} options={x.options} /> : <Text area={x.area} v={v[x.key]!} set={s => setV({ ...v, [x.key]: s })} maxLength={x.max} placeholder={x.placeholder} type={x.area ? undefined : x.type} />}</F>)}
    <div className="row end"><Btn onClick={() => done(null)}>{tr('Cancel')}</Btn><button type="submit" className={`btn ${f.bad ? 'bad' : 'pri'}`} disabled={f.fields.some(x => x.needed && !v[x.key]!.trim())}>{f.yes}</button></div></form></Modal>
}
/** Browsers offer the clipboard only with https or on this computer, but the panel usually runs without it at home. */
export async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => true, () => false)
  const t = Object.assign(document.createElement('textarea'), { value: text }), before = document.activeElement as HTMLElement | null
  t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select()
  const ok = document.execCommand('copy'); t.remove(); before?.focus?.({ preventScroll: true }); return ok
}
export function useCopy() { const g = useG(); return (text: string, done = tr('Copied')) => copyText(text).then(ok => g.toast(ok ? done : tr('The browser does not allow copying.'), !ok)) }
export function useCopyId() { const copy = useCopy(); return (id: string): Entry => ({ label: tr('Copy ID'), icon: 'copy', run: () => copy(id, tr('ID copied')) }) }
