import { useRef, useState } from 'react'
import { type Any, Btn, Card, Do, F, Modal, Pick, Text, Toggle, useApi, useG, when } from '../lib.tsx'
import { useCopy } from '../menu.tsx'
import { tr } from '../i18n.ts'
import { born, fromAnsi, type Ink, restyle, toAnsi, webhookLink } from './model.ts'
import { Marked } from './preview.tsx'
import { Moment } from './parts.tsx'

/** The colors Discord uses in ANSI code blocks. */
export const INK: [number, string, string][] = [[30, '#4f545c', tr('Grey')], [31, '#dc322f', tr('Red')], [32, '#859900', tr('Green')], [33, '#b58900', tr('Yellow')], [34, '#268bd2', tr('Blue')], [35, '#d33682', tr('Pink')], [36, '#2aa198', tr('Teal')], [37, '#ffffff', tr('White')]]
export const PAPER: [number, string, string][] = [[40, '#002b36', tr('Dark blue')], [41, '#cb4b16', tr('Orange')], [42, '#586e75', tr('Dark grey')], [43, '#657b83', tr('Grey')], [44, '#839496', tr('Light grey')], [45, '#6c71c4', tr('Violet')], [46, '#93a1a1', tr('Silver')], [47, '#fdf6e3', tr('Cream')]]
/** Text that is colored by marking it and choosing a color. Gives back a code block Discord shows in color. */
export function Paint({ use, label }: { use(block: string): void; label: string }) {
  const [t, setT] = useState(tr('Mark a part of this text and choose a color.')), [ink, setInk] = useState<Ink[]>([]), box = useRef<HTMLTextAreaElement>(null), block = `\`\`\`ansi\n${toAnsi(t, ink)}\n\`\`\``
  const put = (f: (i: Ink) => Ink) => { const el = box.current!, a = el.selectionStart, b = el.selectionEnd, [from, to] = a === b ? [0, t.length] : [a, b]; setInk(Array.from({ length: t.length }, (_, n) => n >= from && n < to ? f(ink[n] ?? {}) : (ink[n] ?? {}))); requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a, b) }) }
  const B = ({ title, bg, text, f }: { title: string; bg?: string; text?: string; f(i: Ink): Ink }) => <button type="button" className={bg ? 'ink' : 'btn sm'} style={bg ? { background: bg } : undefined} title={title} aria-label={title} onMouseDown={e => e.preventDefault()} onClick={() => put(f)}>{text}</button>
  return <div className="stack"><F label={tr('Text')} hint={tr('Without a marked part, the color applies to everything.')}><textarea ref={box} className="in" rows={4} value={t} onChange={e => { const raw = e.target.value.replace(/^```ansi\n?|\n?```$/g, ''); if (raw.includes('\u001b[')) { const x = fromAnsi(raw); setT(x.text); setInk(x.ink) } else { setInk(restyle(t, raw, ink)); setT(raw) } }} /></F>
    <F group label={tr('Text color')}><div className="chips">{INK.map(([c, bg, l]) => <B key={c} title={l} bg={bg} f={i => ({ ...i, f: c })} />)}<B title={tr('Bold')} text="B" f={i => ({ ...i, bold: !i.bold })} /><B title={tr('Underlined')} text="U" f={i => ({ ...i, line: !i.line })} /><B title={tr('Remove all colors')} text="✕" f={() => ({})} /></div></F>
    <F group label={tr('Background')}><div className="chips">{PAPER.map(([c, bg, l]) => <B key={c} title={l} bg={bg} f={i => ({ ...i, b: c })} />)}</div></F>
    <div className="preview"><Marked t={block} /></div><p className="small dim">{tr('Discord shows the colors on computers. On phones the text can be plain.')}</p><div className="row end"><Btn kind="pri" disabled={!t.trim()} onClick={() => use(block)}>{label}</Btn></div></div>
}
export const PaintBox = ({ use, close }: { use(block: string): void; close(): void }) => <Modal wide title={tr('Colored text')} close={close}><Paint label={tr('Insert')} use={x => { use(x); close() }} /><div className="row end" style={{ marginTop: 10 }}><Btn onClick={close}>{tr('Cancel')}</Btn></div></Modal>

const Row = ({ label, v }: { label: string; v: string | null }) => { const copy = useCopy(); return v ? <div className="msg row no"><div className="grow"><small className="dim">{label}</small><div>{v}</div></div><Btn kind="sm" onClick={() => copy(v)}>{tr('Copy')}</Btn></div> : null }
export function Tools() {
  const g = useG(), api = useApi(), copy = useCopy(), [t, setT] = useState<string | null>(() => new Date().toISOString()), [id, setId] = useState(''), [hook, setHook] = useState(''), [info, setInfo] = useState<Any>(null)
  const s = t ? Math.floor(Date.parse(t) / 1000) : null, made = born(id)
  return <><Card title={tr('Colored text')} text={tr('A block with colored letters for any message, also for those you write in Discord yourself.')}><Paint label={tr('Copy')} use={x => void copy(x)} /></Card>
    <Card title={tr('Date and time')} text={tr('Copied into a message, everyone sees it in their own time zone.')}><F label={tr('When')}><Moment v={t} set={setT} /></F>{s !== null && ['t', 'T', 'd', 'D', 'f', 'F', 'R'].map(k => <div className="msg row no" key={k}><div className="grow"><Marked t={`<t:${s}:${k}>`} /></div><code className="small dim">{`<t:${s}:${k}>`}</code><Btn kind="sm" onClick={() => copy(`<t:${s}:${k}>`)}>{tr('Copy')}</Btn></div>)}</Card>
    <Card title={tr('Look into an ID')} text={tr('Every ID in Discord says when something was created: an account, a server, a message.')}><F label={tr('ID, mention or link')}><Text v={id} set={x => { const l = /channels\/\d+\/\d+\/(\d+)/.exec(x); setId(l ? l[1]! : x) }} placeholder="123456789012345678" /></F>{made ? <><Row label={tr('Created')} v={when(made.getTime())} /><Row label={tr('For a message')} v={`<t:${Math.floor(made.getTime() / 1000)}:F>`} /></> : id && <p className="empty">{tr('There is no ID in it.')}</p>}</Card>
    <Card title={tr('Look into a webhook')} text={tr('Shows where a webhook writes to. The address is not stored.')}><div className="stack"><F label={tr('Address of the webhook')}><Text type="password" v={hook} set={x => { setHook(x); setInfo(null) }} placeholder="https://discord.com/api/webhooks/…" /></F><div className="row"><Do disabled={!hook} run={async () => { const w = webhookLink(hook); if (!w) return g.toast(tr('This is not the address of a webhook.'), true); setInfo(await api('POST', '/messages/webhook', { webhook: w })) }}>{tr('Show')}</Do></div></div>
      {info && <div style={{ marginTop: 12 }}><div className="row no">{info.avatar && <img className="av" src={info.avatar} alt="" />}<b>{info.name ?? tr('Without a name')}</b>{info.mine && <span className="dim small">{tr('belongs to this bot')}</span>}</div><Row label={tr('Channel')} v={info.channelName ? `#${info.channelName}` : info.channel} /><Row label={tr('Server')} v={info.guildName ?? info.guild} /><Row label="ID" v={info.id} /></div>}</Card></>
}
