import { useEffect, useState } from 'react'
import { type Any, Btn, Card, Do, F, Head, Modal, Num, Pick, Text, Toggle, useApi, useG, useLoad, VOICE } from '../lib.tsx'
import { flip, GROUPS, has, SERVER_ONLY } from './perms.tsx'
import { type Entries, Face, useCopy, useCopyId, useMenu } from '../menu.tsx'
import { useMember } from './members.tsx'
import { tr } from '../i18n.ts'

const ICON: Record<number, string> = { 0: '#', 2: '🔊', 4: '▾', 5: '📣', 13: '🎙️', 15: '💬', 16: '🖼️' }
const TYPES: [number, string][] = [[0, tr('Text')], [2, tr('Voice')], [4, tr('Category')], [5, tr('Announcements (Community)')], [13, tr('Stage (Community)')], [15, tr('Forum (Community)')]]
type Drag = { kind: 'channel' | 'user'; id: string }
const isVoice = (c: Any) => VOICE.includes(c.type)
/** Discord lists voice channels below text channels inside every category. */
const sorted = (l: Any[]) => [...l].sort((a, b) => Number(isVoice(a)) - Number(isVoice(b)) || a.position - b.position)

export function Channels() {
  const menu = useMenu(), member = useMember(), copy = useCopy(), copyId = useCopyId()
  const [d, load] = useLoad('/channels', ['channels', 'voice']), api = useApi(), g = useG()
  const [sel, setSel] = useState<string | null>(null), [drag, setDrag] = useState<Drag | null>(null), [over, setOver] = useState<string | null>(null), [make, setMake] = useState<Any>(null), [user, setUser] = useState<Any>(null)
  if (!d) return <Head title={tr('Channels')} />
  const all: Any[] = d.channels, cats = all.filter(c => c.type === 4).sort((a, b) => a.position - b.position), kids = (id: string | null) => sorted(all.filter(c => c.type !== 4 && c.parent === id))
  const people = (id: string): Any[] => d.voice.find((v: Any) => v.channel === id)?.members ?? []
  const move = async (from: string, to: Any | null) => {
    const c = all.find(x => x.id === from)!
    if (from === to?.id) return
    let order: Any[]
    if (c.type === 4) {
      const target = to?.type === 4 ? to : cats.find(x => x.id === to?.parent)
      if (!target || target.id === c.id) return
      const l = cats.filter(x => x.id !== c.id); l.splice(l.findIndex(x => x.id === target.id), 0, c)
      order = l.map((x, position) => ({ id: x.id, parent: null, position }))
    } else {
      const parent = to?.type === 4 ? to.id : (to?.parent ?? null), l = kids(parent).filter(x => x.id !== c.id && isVoice(x) === isVoice(c))
      const at = to && to.type !== 4 ? l.findIndex(x => x.id === to.id) : -1
      l.splice(at < 0 ? l.length : at, 0, c)
      order = l.map((x, position) => ({ id: x.id, parent, position }))
    }
    await api('PUT', '/channels/order', order); load()
  }
  const create = (parent: string | null, type = 0) => setMake({ type, parent, name: '' })
  const space = (): Entries => [{ label: tr('Create channel'), icon: 'plus', run: () => create(null) }, { label: tr('Create category'), icon: 'folder', run: () => create(null, 4) }]
  const entries = (c: Any): Entries => {
    const cat = c.type === 4, url = `https://discord.com/channels/${g.id}/${c.id}`, act = async (p: Promise<unknown>) => { if (await p) load() }
    return [
      { label: tr('Edit'), icon: 'edit', run: () => setSel(c.id) },
      { label: tr('Rename'), icon: 'tag', run: async () => { const v = await g.form({ title: tr('Rename “{0}”', c.name), yes: tr('Rename'), fields: [{ key: 'name', label: tr('Name'), value: c.name, max: 100, needed: true }] }); if (v && v.name !== c.name) await act(api('PATCH', `/channels/${c.id}`, { name: v.name }, tr('Renamed'))) } },
      !cat && { label: tr('Duplicate'), icon: 'copy', run: () => act(api('POST', `/channels/${c.id}/clone`, {}, tr('Copy created'))) },
      !cat && { label: tr('Move to'), icon: 'folder', sub: [{ label: tr('No category'), chosen: !c.parent, run: () => c.parent && act(api('PATCH', `/channels/${c.id}`, { parent: null }, tr('Channel saved'))) }, ...cats.map(x => ({ label: x.name, chosen: c.parent === x.id, run: () => c.parent !== x.id && act(api('PATCH', `/channels/${c.id}`, { parent: x.id }, tr('Channel saved'))) }))] },
      !!c.parent && { label: tr('Use category permissions'), icon: 'shield', run: async () => { if (await g.ask(tr('Use the permissions of the category? This channel’s own exceptions will be lost.'), tr('Apply'))) await act(api('POST', `/channels/${c.id}/sync`, {}, tr('Applied'))) } },
      '-', { label: tr('Create channel'), icon: 'plus', run: () => create(cat ? c.id : c.parent) }, { label: tr('Create category'), icon: 'folder', run: () => create(null, 4) },
      '-', !cat && { label: tr('Open in Discord'), icon: 'out', href: url }, !cat && { label: tr('Copy link'), icon: 'out', run: () => copy(url, tr('Link copied')) }, copyId(c.id),
      '-', { label: tr('Delete'), icon: 'trash', bad: true, run: async () => { if (await g.ask(cat ? tr('Delete the category “{0}”? The channels in it stay.', c.name) : tr('Delete “{0}”? All messages in it will be lost for good.', c.name)) && await api('DELETE', `/channels/${c.id}`, undefined, tr('Deleted'))) { setSel(s => s === c.id ? null : s); load() } } },
    ]
  }
  const voice = (u: Any, at: string): Entries => { const put = (b: Any) => api('PATCH', `/voice/${u.id}`, b); return [
    { label: tr('Server mute'), icon: 'mute', check: u.mute, toggle: mute => put({ mute }) }, { label: tr('Server deafen'), icon: 'mute', check: u.deaf, toggle: deaf => put({ deaf }) },
    { label: tr('Move to'), icon: 'folder', sub: all.filter(isVoice).map(c => ({ label: c.name, chosen: c.id === at, run: () => c.id !== at && put({ channel: c.id }) })) }, { label: tr('Disconnect'), icon: 'kick', bad: true, run: () => put({ channel: null }) }] }
  const drop = (e: React.DragEvent, c: Any | null) => {
    e.preventDefault(); e.stopPropagation(); setOver(null); const x = drag; setDrag(null)
    if (!x) return
    if (x.kind === 'channel') void move(x.id, c)
    else if (c && isVoice(c)) void api('PATCH', `/voice/${x.id}`, { channel: c.id })
    else g.toast(tr('People can only be dragged into voice channels.'), true)
  }
  const row = (c: Any, sub: boolean) => <div key={c.id}>
    <div className={`c ${c.type === 4 ? 'cat' : ''} ${sub ? 'sub' : ''} ${sel === c.id ? 'on' : ''} ${over === c.id ? (drag?.kind === 'user' || (c.type === 4 && all.find(x => x.id === drag?.id)?.type !== 4) ? 'into' : 'over') : ''}`} role="button" tabIndex={0} draggable {...menu(() => entries(c), <Face name={c.name} />)}
      onDragStart={e => { e.stopPropagation(); e.dataTransfer.setData('text/plain', c.id); setDrag({ kind: 'channel', id: c.id }) }} onDragEnd={() => { setDrag(null); setOver(null) }} onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOver(c.id) }} onDrop={e => drop(e, c)}
      onClick={() => setSel(c.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(c.id) } }}>
      <span aria-hidden="true">{ICON[c.type] ?? '•'}</span><span className="nm">{c.name}</span>{d.sources.includes(c.id) && <span title={tr('AutoRoom source')}>✨</span>}{c.nsfw && <span className="small dim">18+</span>}{isVoice(c) && (people(c.id).length > 0 || c.userLimit > 0) && <span className="n">{people(c.id).length}{c.userLimit ? `/${c.userLimit}` : ''}</span>}
      {c.type === 4 && <Btn kind="sm" aria-label={tr('Create channel in {0}', c.name)} onClick={e => { e.stopPropagation(); setMake({ type: 0, parent: c.id, name: '' }) }}>+</Btn>}
    </div>
    {people(c.id).map(u => <div key={u.id} className="vu" {...menu(() => member.by(u.id, voice(u, c.id)), <Face img={u.avatar} name={u.name} />)} draggable role="button" tabIndex={0} onDragStart={e => { e.stopPropagation(); e.dataTransfer.setData('text/plain', u.id); setDrag({ kind: 'user', id: u.id }) }} onDragEnd={() => { setDrag(null); setOver(null) }} onClick={() => setUser({ ...u, channel: c.id })} onKeyDown={e => { if (e.key === 'Enter') setUser({ ...u, channel: c.id }) }}>
      <img className="av" src={u.avatar} alt="" /><span className="nm grow">{u.name}</span>{u.streaming && <span className="live">LIVE</span>}{u.video && <span title={tr('Camera on')}>📷</span>}{(u.mute || u.selfMute) && <span title={u.mute ? tr('Muted by the server') : tr('Microphone off')} style={{ filter: u.mute ? 'none' : 'grayscale(1)' }}>🔇</span>}{(u.deaf || u.selfDeaf) && <span title={u.deaf ? tr('Deafened by the server') : tr('Sound off')} style={{ filter: u.deaf ? 'none' : 'grayscale(1)' }}>🎧</span>}</div>)}
  </div>
  const cur = all.find(c => c.id === sel), live = d.voice.reduce((n: number, v: Any) => n + v.members.length, 0), shown = user && d.voice.flatMap((v: Any) => v.members.map((m: Any) => ({ ...m, channel: v.channel }))).find((m: Any) => m.id === user.id)
  return <><Head title={tr('Channels')} text={tr('Drag channels and categories into place. You can drag people in voice chat straight into another channel. {0}', tr('1 person is connected right now.||{0} people are connected right now.', live))}><Btn kind="pri" onClick={() => setMake({ type: 0, parent: cur?.type === 4 ? cur.id : (cur?.parent ?? null), name: '' })}>{tr('Create channel')}</Btn></Head>
    <div className="chan"><div className="tree" {...menu(space)} onDragOver={e => e.preventDefault()} onDrop={e => drop(e, null)}>{kids(null).map(c => row(c, false))}{cats.map(c => <div key={c.id}>{row(c, false)}{kids(c.id).map(x => row(x, true))}</div>)}</div>
      {cur ? <Editor key={cur.id} c={cur} max={d.maxBitrate} cats={cats} done={load} gone={() => { setSel(null); load() }} /> : <Card><p className="empty">{tr('Select a channel on the left to edit it.')}</p></Card>}</div>
    {make && <Modal title={tr('New channel')} close={() => setMake(null)}><div className="stack"><F label={tr('Type')}><Pick v={make.type} set={t => setMake({ ...make, type: Number(t) })} options={TYPES} /></F><F label={tr('Name')}><Text v={make.name} set={name => setMake({ ...make, name })} maxLength={100} /></F>{make.type !== 4 && <F label={tr('Category')}><Pick v={make.parent ?? ''} set={p => setMake({ ...make, parent: p || null })} options={[['', tr('None')], ...cats.map(c => [c.id, c.name] as [string, string])]} /></F>}<div className="row end"><Btn onClick={() => setMake(null)}>{tr('Cancel')}</Btn><Do kind="pri" disabled={!make.name.trim()} run={async () => { const r = await api('POST', '/channels', make, tr('Channel created')); if (r) { setMake(null); setSel(r.id); load() } }}>{tr('Create')}</Do></div></div></Modal>}
    {shown && <Modal title={shown.name} close={() => setUser(null)}><div className="stack"><F label={tr('Move to')}><Pick v={shown.channel} set={c => void api('PATCH', `/voice/${shown.id}`, { channel: c })} options={all.filter(isVoice).map(c => [c.id, c.name])} /></F><Toggle label={tr('Server mute')} v={shown.mute} set={mute => void api('PATCH', `/voice/${shown.id}`, { mute })} /><Toggle label={tr('Server deafen')} v={shown.deaf} set={deaf => void api('PATCH', `/voice/${shown.id}`, { deaf })} /><div className="row end"><Do kind="bad" run={() => api('PATCH', `/voice/${shown.id}`, { channel: null })}>{tr('Disconnect')}</Do><Btn onClick={() => setUser(null)}>{tr('Done')}</Btn></div></div></Modal>}</>
}

function Editor({ c, max, cats, done, gone }: { c: Any; max: number; cats: Any[]; done(): void; gone(): void }) {
  const pickBase = (x: Any) => ({ name: x.name, topic: x.topic ?? '', nsfw: x.nsfw, slowmode: x.slowmode, userLimit: x.userLimit, bitrate: x.bitrate, parent: x.parent })
  const [v, setV] = useState<Any>(pickBase(c)), [base, setBase] = useState(JSON.stringify(pickBase(c))), api = useApi(), g = useG(), set = (p: Any) => setV((x: Any) => ({ ...x, ...p }))
  const now = JSON.stringify(pickBase(c)), dirty = JSON.stringify(v) !== base
  // Follow changes made in Discord, unless something is being edited here.
  useEffect(() => { if (now !== base && !dirty) { setV(JSON.parse(now)); setBase(now) } }, [now])
  const voice = isVoice(c), cat = c.type === 4
  const save = async () => { const old = JSON.parse(base), diff = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== old[k])); if (await api('PATCH', `/channels/${c.id}`, diff, tr('Channel saved'))) { setBase(JSON.stringify(v)); done() } }
  return <div><Card title={cat ? tr('Category') : tr('Channel')}><div className="stack">
    <F label={tr('Name')}><Text v={v.name} set={name => set({ name })} maxLength={100} /></F>
    {!voice && !cat && <F label={tr('Topic')}><Text area v={v.topic} set={topic => set({ topic })} maxLength={1024} /></F>}
    {!cat && <div className="grid2"><F label={tr('Category')}><Pick v={v.parent ?? ''} set={p => set({ parent: p || null })} options={[['', tr('None')], ...cats.map(x => [x.id, x.name] as [string, string])]} /></F><F label={tr('Slowmode (seconds)')}><Num v={v.slowmode} set={slowmode => set({ slowmode })} max={21600} /></F>{voice && <><F label={tr('User limit')} hint={tr('0 = unlimited')}><Num v={v.userLimit} set={userLimit => set({ userLimit })} max={99} /></F><F label={tr('Bitrate (kbit/s)')} hint={tr('At most {0}', max)}><Num v={v.bitrate} set={bitrate => set({ bitrate })} min={8} max={max} /></F></>}</div>}
    {!cat && <Toggle label={tr('Age-restricted (18+)')} v={v.nsfw} set={nsfw => set({ nsfw })} />}
    <div className="row"><Do kind="pri" disabled={!dirty || !v.name.trim()} run={save}>{tr('Save')}</Do>{!cat && <Do run={async () => { if (await api('POST', `/channels/${c.id}/clone`, {}, tr('Copy created'))) done() }}>{tr('Duplicate')}</Do>}<span className="grow" /><Btn kind="bad" onClick={async () => { if (await g.ask(cat ? tr('Delete the category “{0}”? The channels in it stay.', c.name) : tr('Delete “{0}”? All messages in it will be lost for good.', c.name)) && await api('DELETE', `/channels/${c.id}`, undefined, tr('Deleted'))) gone() }}>{tr('Delete')}</Btn></div></div></Card>
    <Perms c={c} done={done} /></div>
}

function Perms({ c, done }: { c: Any; done(): void }) {
  const api = useApi(), g = useG(), src = JSON.stringify(c.overwrites), [v, setV] = useState<Any[]>(c.overwrites), [base, setBase] = useState(src), [who, setWho] = useState<string>(g.id), [found, setFound] = useState<Any[]>([]), [q, setQ] = useState('')
  const dirty = JSON.stringify(v) !== base
  useEffect(() => { if (src !== base && !dirty) { setV(JSON.parse(src)); setBase(src) } }, [src])
  useEffect(() => { if (q.length < 2) return setFound([]); const t = setTimeout(async () => { const r = await api('GET', `/members?q=${encodeURIComponent(q)}`); if (r) setFound(r.members.slice(0, 8)) }, 250); return () => clearTimeout(t) }, [q])
  const name = (o: Any) => o.id === g.id ? '@everyone' : o.type === 0 ? (g.roles.find(r => r.id === o.id)?.name ?? tr('Deleted role')) : (o.name ?? o.id)
  const list = v.some(o => o.id === g.id) ? v : [{ id: g.id, type: 0, allow: '0', deny: '0' }, ...v], cur = list.find(o => o.id === who)
  const add = (o: Any) => { if (!list.some(x => x.id === o.id)) setV([...list, { ...o, allow: '0', deny: '0' }]); setWho(o.id); setQ('') }
  const put = (n: number, s: 'a' | 'z' | 'd') => setV(list.map(o => o.id === who ? { ...o, allow: flip(o.allow, n, s === 'a'), deny: flip(o.deny, n, s === 'd') } : o))
  return <Card title={tr('Permissions')} text={tr('Exceptions for this channel. Neutral means that the permissions of the role apply.')}>
    <div className="chips" style={{ marginBottom: 12 }}>{list.map(o => <button key={o.id} type="button" className={`btn sm ${o.id === who ? 'pri' : ''}`} onClick={() => setWho(o.id)}>{o.type === 1 && '👤 '}{name(o)}</button>)}</div>
    <div className="grid2" style={{ marginBottom: 14 }}><Pick v="" set={id => id && add({ id, type: 0 })} options={[['', `+ ${tr('Add role')}`], ...g.roles.filter(r => !list.some(o => o.id === r.id)).map(r => [r.id, r.name] as [string, string])]} /><div className="pick"><Text v={q} set={setQ} placeholder={`+ ${tr('Search a member')}`} />{found.length > 0 && <div className="pop card" style={{ padding: 6, width: '100%' }}>{found.map(m => <div className="vu" style={{ margin: 0, cursor: 'pointer' }} key={m.id} role="button" tabIndex={0} onClick={() => add({ id: m.id, type: 1, name: m.name })} onKeyDown={e => { if (e.key === 'Enter') add({ id: m.id, type: 1, name: m.name }) }}><img className="av" src={m.avatar} alt="" />{m.name}</div>)}</div>}</div></div>
    {cur && GROUPS.map(([t, l]) => { const p = l.filter(([n]) => !SERVER_ONLY.has(n)); return p.length ? <details key={t} open={t === GROUPS[0]![0]}><summary style={{ cursor: 'pointer', fontWeight: 600, padding: '5px 0' }}>{t}</summary>{p.map(([n, label]) => { const s = has(cur.allow, n) ? 'a' : has(cur.deny, n) ? 'd' : 'z'; return <div className="perm" key={n}><span>{label}</span><div className="tri" role="group" aria-label={label}>{([['d', '✕', tr('Deny')], ['z', '/', tr('Neutral')], ['a', '✓', tr('Allow')]] as const).map(([k, i, a]) => <button key={k} type="button" className={`${k} ${s === k ? 'on' : ''}`} aria-pressed={s === k} title={a} aria-label={a} onClick={() => put(n, k)}>{i}</button>)}</div></div> })}</details> : null })}
    <div className="row" style={{ marginTop: 12 }}><Do kind="pri" disabled={!dirty} run={async () => { if (await api('PUT', `/channels/${c.id}/overwrites`, v.map(({ id, type, allow, deny }) => ({ id, type, allow, deny })), tr('Permissions saved'))) { setBase(JSON.stringify(v)); done() } }}>{tr('Save permissions')}</Do>{cur && cur.id !== g.id && <Btn onClick={() => { setV(v.filter(o => o.id !== who)); setWho(g.id) }}>{tr('Remove “{0}”', name(cur))}</Btn>}{c.parent && <Do run={async () => { if (await g.ask(tr('Use the permissions of the category? This channel’s own exceptions will be lost.'), tr('Apply')) && await api('POST', `/channels/${c.id}/sync`, {}, tr('Applied'))) done() }}>{tr('Use category permissions')}</Do>}</div>
  </Card>
}
