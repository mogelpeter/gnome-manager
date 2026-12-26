import { useState } from 'react'
import { type Any, Btn, Card, ChannelPick, F, Modal, Pick, RoleChips, RolePick, Text, Toggle } from '../lib.tsx'
import { GROUPS } from '../pages/perms.tsx'
import { tr } from '../i18n.ts'
import { ASK, blank, type Data, isBlocks, normal, problems, setsIn, toBlocks, toClassic } from './model.ts'
import { type Change, Fields } from './fields.tsx'
import { Preview } from './preview.tsx'
import { Fold, listEntries, Rich } from './parts.tsx'

export interface Stored { id: string; name: string }
const KIND: [number, string][] = [[1, tr('Reply with a text')], [5, tr('Reply with a message')], [ASK, tr('Ask questions in a window')], [2, tr('Give or take a role')], [3, tr('Give a role')], [4, tr('Take a role')], [6, tr('Send the person a direct message')], [7, tr('Send the person a designed message')], [11, tr('Write in a channel')], [12, tr('Send a message to a channel')], [8, tr('Replace this message with a text')], [9, tr('Replace this message with another one')], [10, tr('Only with a role or permission')], [15, tr('Only if …')]]
export const kindName = (t: number) => KIND.find(k => k[0] === t)?.[1] ?? tr('Unknown action')
const IF: [string, string][] = [['has_roles', tr('has all of these roles')], ['lacks_roles', tr('has none of these roles')], ['has_permissions', tr('has the permission')], ['outranks', tr('is below the person who pressed')], ['not_self', tr('is not the person who pressed')], ['compare', tr('Compare two texts')]]
/** A saved message, or one that belongs to this action alone. */
function Saved({ a, set, saved, vars }: { a: Data; set(p: Data): void; saved: Stored[]; vars: Record<string, Any> }) {
  const [own, setOwn] = useState(false), pick = (x: string) => { if (x === ':own') { set({ target_id: null, message: a.message ?? blank() }); setOwn(true) } else set({ target_id: x || null, message: undefined }) }
  return <><F label={tr('Message')}><Pick v={a.message ? ':own' : (a.target_id ?? '')} set={pick} options={[['', tr('Please choose')], [':own', tr('Written only for this action')], ...(a.target_id && !saved.some(s => s.id === a.target_id) ? [[a.target_id, tr('Deleted')] as [string, string]] : []), ...saved.map(s => [s.id, tr('Saved: {0}', s.name)] as [string, string])]} /></F>{a.message && <div className="row"><Btn kind="sm" onClick={() => setOwn(true)}>{tr('Edit the message')}</Btn></div>}{a.type === 7 && <p className="small dim">{tr('In direct messages only buttons with a link work.')}</p>}
    {own && <Own d={a.message} direct={a.type === 7} saved={saved} vars={vars} done={message => { set({ message, target_id: null }); setOwn(false) }} close={() => setOwn(false)} />}</>
}
function Own({ d: from, saved, vars, direct, done, close }: { d: Data; saved: Stored[]; vars: Record<string, Any>; direct: boolean; done(d: Data): void; close(): void }) {
  const [d, setD] = useState(() => normal(from ?? {})), set: Change = f => setD(o => typeof f === 'function' ? f(o) : { ...o, ...f }), blocks = isBlocks(d), bad = [...problems(d, []), ...(direct && setsIn(d.components).size ? [tr('In direct messages only buttons with a link work.')] : [])]
  return <Modal wide title={tr('Message of this action')} close={close}><div className="ed"><div><Fields d={d} set={set} files={[]} kept={[]} saved={saved} vars={vars} /></div><div className="edside"><Card title={tr('Preview')}><Preview d={d} vars={vars} files={[]} kept={[]} /></Card>{bad.length > 0 && <div className="note">{bad.slice(0, 6).map(x => <div key={x}>{x}</div>)}</div>}</div></div>
    <div className="row"><div className="grow"><Btn onClick={() => setD(blocks ? toClassic(d) : toBlocks(d))}>{blocks ? tr('Change to a normal message') : tr('Change to blocks')}</Btn></div><Btn onClick={close}>{tr('Cancel')}</Btn><Btn kind="pri" onClick={() => done(d)}>{tr('Done')}</Btn></div></Modal>
}
const Permission = ({ v, set }: { v: string; set(v: string): void }) => { const l = GROUPS.flatMap(([, x]) => x.map(([n, t]) => [String(1n << BigInt(n)), t] as [string, string])); return <F label={tr('Permission')}><Pick v={v || '0'} set={set} options={[['0', tr('None')], ...(v && v !== '0' && !l.some(x => x[0] === v) ? [[v, tr('Several')] as [string, string]] : []), ...l]} /></F> }

const ask = (): Data => ({ title: '', questions: [{ label: '', needed: true }], channel_id: null, text: '' })
function Ask({ a, up }: { a: Data; up(p: Data): void }) {
  const l: Data[] = a.questions ?? [], put = (questions: Data[]) => up({ questions }), one = (n: number, p: Data) => put(l.map((x, k) => k === n ? { ...x, ...p } : x))
  return <><p className="small dim">{tr('Discord opens a window with your questions. Only conditions may stand before this action.')}</p><F label={tr('Title of the window')}><Text v={a.title ?? ''} set={title => up({ title })} maxLength={45} /></F>
    {l.map((q, n) => <Fold key={n} title={q.label || tr('Question {0}', n + 1)} start={!q.label} menu={() => listEntries(l, n, put, l.length < 5 ? () => put([...l.slice(0, n + 1), { ...q }, ...l.slice(n + 1)]) : undefined)}><div className="grid2"><F label={tr('Question')}><Text v={q.label ?? ''} set={label => one(n, { label })} maxLength={45} /></F><F label={tr('Example in the empty field')}><Text v={q.placeholder ?? ''} set={placeholder => one(n, { placeholder })} maxLength={100} /></F></div><Toggle label={tr('Room for a long answer')} v={!!q.long} set={long => one(n, { long })} /><Toggle label={tr('Has to be answered')} v={!!q.needed} set={needed => one(n, { needed })} /></Fold>)}
    <div><Btn kind="sm" disabled={l.length >= 5} onClick={() => put([...l, { label: '', needed: true }])}>{tr('Add question')}</Btn></div>
    <F label={tr('Send the answers to')}><ChannelPick none={tr('No channel')} v={a.channel_id ?? null} set={channel_id => up({ channel_id })} /></F><F label={tr('Afterwards the person reads')} hint={tr('Empty: a standard sentence.')}><Text v={a.text ?? ''} set={text => up({ text })} maxLength={500} /></F>
    <p className="small dim">{tr('Later actions can use the answers: {0} is the first, {1} the second.', '{answer.a}', '{answer.b}')}</p></>
}
/** What happens when somebody presses a button or chooses something. */
export function Actions({ title, list, set, saved, vars, picks, close }: { title: string; list: Data[]; set(l: Data[]): void; saved: Stored[]; vars: Record<string, Any>; /** The menu chooses people, so actions can be about them. */ picks: boolean; close(): void }) {
  const add = (type: number) => set([...list, { type, ...([1, 6, 8, 11].includes(type) && { text: '' }), ...(type === ASK && ask()), ...(type === 15 && { conditions: [{ type: 'has_roles', role_ids: [] }] }) }])
  return <Modal wide title={tr('What happens: {0}', title)} close={close}><div className="stack"><p className="dim">{tr('From top to bottom. If a condition is not met, everything below it is skipped.')}</p>
    {list.map((a, n) => {
      const up = (p: Data) => set(list.map((x, k) => k === n ? { ...x, ...p } : x))
      const who = picks && <F label={tr('For')}><Pick v={a.user?.source ?? 'invoker'} set={source => up({ user: { source } })} options={[['invoker', tr('The person who pressed')], ['selected', tr('The chosen people')]]} /></F>
      return <Fold key={n} title={`${n + 1}. ${kindName(a.type)}`} menu={() => listEntries(list, n, set, () => set([...list.slice(0, n + 1), structuredClone(a), ...list.slice(n + 1)]))}>
        <F label={tr('Action')}><Pick v={a.type} set={t => up({ type: Number(t), ...(Number(t) === ASK && !a.questions && ask()), ...(Number(t) === 15 && !a.conditions && { conditions: [{ type: 'has_roles', role_ids: [] }] }) })} options={KIND} /></F>
        {[1, 6, 8, 11].includes(a.type) && <Rich label={tr('Text')} v={a.text ?? ''} set={text => up({ text })} max={2000} />}
        {[5, 7, 9, 12].includes(a.type) && <Saved a={a} set={up} saved={saved} vars={vars} />}
        {a.type === ASK && <Ask a={a} up={up} />}
        {[11, 12].includes(a.type) && <F label={tr('Channel')}><ChannelPick none={tr('Please choose')} v={a.channel_id ?? null} set={channel_id => up({ channel_id })} /></F>}
        {a.type === 11 && <Toggle label={tr('Mentioned roles are notified')} v={!!a.allow_role_mentions} set={allow_role_mentions => up({ allow_role_mentions })} />}
        {[1, 5].includes(a.type) && <Toggle label={tr('Everybody can see the reply')} v={!!a.public} set={x => up({ public: x })} />}
        {[2, 3, 4].includes(a.type) && <><div className="grid2"><F label={tr('Role')}><RolePick none={tr('Please choose')} v={a.target_id ?? null} set={target_id => up({ target_id })} /></F>{who}</div><Toggle label={tr('Say what was changed')} v={!a.disable_default_response} set={on => up({ disable_default_response: !on })} /></>}
        {a.type === 10 && <><F group label={tr('Needs all of these roles')}><RoleChips v={a.role_ids ?? []} set={role_ids => up({ role_ids })} /></F><Permission v={String(a.permissions ?? '0')} set={permissions => up({ permissions })} /></>}
        {a.type === 15 && <>{(a.conditions ?? []).map((c: Any, k: number) => {
          const put = (p: Data) => up({ conditions: a.conditions.map((x: Data, y: number) => y === k ? { ...x, ...p } : x) })
          return <div className="cond" key={k}><div className="row no"><span className="dim small">{k ? tr('and') : tr('if')}</span><div className="grow"><Pick v={c.type} set={type => put({ type })} options={IF} /></div><Btn kind="sm bad" aria-label={tr('Remove')} onClick={() => up({ conditions: a.conditions.filter((_: Data, y: number) => y !== k) })}>✕</Btn></div>
            {picks && c.type !== 'compare' && <F label={tr('Who')}><Pick v={c.user?.source ?? 'invoker'} set={source => put({ user: { source } })} options={[['invoker', tr('The person who pressed')], ['selected', tr('The chosen people')]]} /></F>}
            {['has_roles', 'lacks_roles'].includes(c.type) && <RoleChips v={c.role_ids ?? []} set={role_ids => put({ role_ids })} />}{c.type === 'has_permissions' && <Permission v={String(c.permissions ?? '0')} set={permissions => put({ permissions })} />}
            {c.type === 'compare' && <div className="grid2"><Text v={c.text ?? ''} set={text => put({ text })} placeholder="{user.name}" /><Pick v={c.operator ?? 'equals'} set={operator => put({ operator })} options={[['equals', tr('is')], ['not_equals', tr('is not')], ['contains', tr('contains')]]} /><Text v={c.value ?? ''} set={value => put({ value })} /></div>}</div>
        })}<div><Btn kind="sm" onClick={() => up({ conditions: [...(a.conditions ?? []), { type: 'has_roles', role_ids: [] }] })}>{tr('Add condition')}</Btn></div></>}
        {[10, 15].includes(a.type) && <F label={tr('Otherwise the person reads')} hint={tr('Empty: a standard sentence.')}><Text v={a.text ?? ''} set={text => up({ text, ...(a.type === 10 && { disable_default_response: !!text }) })} maxLength={500} /></F>}</Fold>
    })}
    {!list.length && <Card><p className="empty">{tr('Nothing happens yet.')}</p></Card>}
    <div className="row"><div className="grow"><Pick v="" set={t => t && add(Number(t))} options={[['', `+ ${tr('Add action')}`], ...(list.length < 10 ? KIND : [])]} /></div><Btn kind="pri" onClick={close}>{tr('Done')}</Btn></div></div></Modal>
}
