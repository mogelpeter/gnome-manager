import { useEffect, useState } from 'react'
import { type Any, Btn, Card, Do, F, Head, hex, Text, Toggle, useApi, useG, useLoad } from '../lib.tsx'
import { flip, GROUPS, has } from './perms.tsx'
import { type Entries, Face, useCopyId, useMenu } from '../menu.tsx'
import { tr } from '../i18n.ts'
export function Roles() {
  const g = useG(), menu = useMenu(), copyId = useCopyId()
  const [d, load] = useLoad<Any[]>('/roles', ['roles']), api = useApi(), [sel, setSel] = useState<string | null>(null), [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null)
  if (!d) return <Head title={tr('Roles')} />
  const cur = d.find(r => r.id === sel)
  const drop = async (to: Any) => {
    setOver(null); const from = d.find(r => r.id === drag); setDrag(null)
    if (!from || from.id === to.id || to.everyone || !to.editable) return
    const mine = d.filter(r => r.editable && !r.everyone), slots = mine.map(r => r.position), l = mine.filter(r => r.id !== from.id)
    l.splice(mine.findIndex(r => r.id === to.id), 0, from)
    // Only the slots the bot may touch are handed out again, so roles above it never move.
    await api('PUT', '/roles/order', l.map((r, n) => ({ role: r.id, position: slots[n] })), tr('Order saved')); load()
  }
  const entries = (r: Any): Entries => {
    const off = !r.editable && tr('Above the bot'), put = async (b: Any, done = tr('Role saved')) => { const ok = await api('PATCH', `/roles/${r.id}`, b, done); if (ok) load(); return !!ok }
    return [{ label: tr('Edit'), icon: 'edit', run: () => setSel(r.id) },
      !r.everyone && { label: tr('Rename'), icon: 'tag', off, run: async () => { const v = await g.form({ title: tr('Rename “{0}”', r.name), yes: tr('Rename'), fields: [{ key: 'name', label: tr('Name'), value: r.name, max: 100, needed: true }] }); if (v && v.name !== r.name) await put({ name: v.name }, tr('Renamed')) } },
      !r.everyone && { label: tr('Show separately in the member list'), icon: 'list', off, check: r.hoist, toggle: hoist => put({ hoist }) }, !r.everyone && { label: tr('Everyone can mention this role'), icon: 'send', off, check: r.mentionable, toggle: mentionable => put({ mentionable }) },
      !r.everyone && { label: tr('Duplicate'), icon: 'copy', run: async () => { const x = await api('POST', '/roles', { name: r.name.slice(0, 100), color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions }, tr('Copy created')); if (x) { setSel(x.id); load() } } },
      '-', copyId(r.id), '-',
      !r.everyone && !r.managed && { label: tr('Delete'), icon: 'trash', bad: true, off, run: async () => { if (await g.ask(tr('Delete the role “{0}”? Members who lose it: {1}', r.name, r.members)) && await api('DELETE', `/roles/${r.id}`, undefined, tr('Deleted'))) { setSel(s => s === r.id ? null : s); load() } } }]
  }
  return <><Head title={tr('Roles')} text={tr('Higher roles rank above lower ones. The bot cannot change roles above its own.')}><Do kind="pri" run={async () => { const r = await api('POST', '/roles', { name: tr('New role'), permissions: '0' }, tr('Role created')); if (r) { setSel(r.id); load() } }}>{tr('Create role')}</Do></Head>
    <div className="chan"><div className="tree">{d.map(r => <div key={r.id} className={`c ${sel === r.id ? 'on' : ''} ${over === r.id ? 'over' : ''}`} role="button" tabIndex={0} {...menu(() => entries(r), <Face name={r.name} />)} draggable={r.editable && !r.everyone} onDragStart={e => { e.dataTransfer.setData('text/plain', r.id); setDrag(r.id) }} onDragEnd={() => { setDrag(null); setOver(null) }} onDragOver={e => { e.preventDefault(); setOver(r.id) }} onDrop={e => { e.preventDefault(); void drop(r) }} onClick={() => setSel(r.id)} onKeyDown={e => { if (e.key === 'Enter') setSel(r.id) }}><span className="dot" style={{ background: hex(r.color) }} /><span className="nm">{r.name}</span>{r.dangerous && <span title={tr('Has powerful permissions')}>⚠️</span>}{r.managed && <span className="small">{tr('Bot')}</span>}{!r.editable && <span title={tr('Above the bot')}>🔒</span>}<span className="n">{r.everyone ? '' : r.members}</span></div>)}</div>
      {cur ? <Edit key={cur.id} r={cur} done={load} gone={() => { setSel(null); load() }} /> : <Card><p className="empty">{tr('Select a role on the left.')}</p></Card>}</div></>
}
function Edit({ r, done, gone }: { r: Any; done(): void; gone(): void }) {
  const base = (x: Any) => ({ name: x.name, color: x.color, hoist: x.hoist, mentionable: x.mentionable, permissions: x.permissions }), src = JSON.stringify(base(r)), [saved, setSaved] = useState(src), [v, setV] = useState<Any>(base(r)), api = useApi(), g = useG(), set = (p: Any) => setV((x: Any) => ({ ...x, ...p })), dirty = JSON.stringify(v) !== saved
  useEffect(() => { if (src !== saved && !dirty) { setV(JSON.parse(src)); setSaved(src) } }, [src])
  return <Card title={r.name}>{!r.editable && <div className="note">{tr('This role is above the bot. Move the bot role up in Discord to change it here.')}</div>}<fieldset disabled={!r.editable} style={{ border: 0, padding: 0, margin: 0 }}><div className="stack">
    {!r.everyone && <><div className="grid2"><F label={tr('Name')}><Text v={v.name} set={name => set({ name })} maxLength={100} /></F><F label={tr('Color')}><div className="row no"><input type="color" className="in" style={{ height: 38, padding: 3 }} value={hex(v.color)} onChange={e => set({ color: parseInt(e.target.value.slice(1), 16) })} />{v.color > 0 && <Btn onClick={() => set({ color: 0 })}>{tr('None')}</Btn>}</div></F></div><Toggle label={tr('Show separately in the member list')} v={v.hoist} set={hoist => set({ hoist })} /><Toggle label={tr('Everyone can mention this role')} v={v.mentionable} set={mentionable => set({ mentionable })} /></>}
    {has(v.permissions, 3) && <div className="note">{tr('Administrator overrides all other settings.')}</div>}
    {GROUPS.map(([t, l]) => <details key={t} open={t === GROUPS[0]![0]}><summary style={{ cursor: 'pointer', fontWeight: 600, padding: '5px 0' }}>{t}</summary>{l.map(([n, label]) => <Toggle key={n} label={label} v={has(v.permissions, n)} set={on => set({ permissions: flip(v.permissions, n, on) })} />)}</details>)}
    <div className="row"><Do kind="pri" disabled={!dirty || !v.name.trim()} run={async () => { if (await api('PATCH', `/roles/${r.id}`, r.everyone ? { permissions: v.permissions } : v, tr('Role saved'))) { setSaved(JSON.stringify(v)); done() } }}>{tr('Save')}</Do><span className="grow" />{!r.everyone && !r.managed && <Btn kind="bad" onClick={async () => { if (await g.ask(tr('Delete the role “{0}”? Members who lose it: {1}', r.name, r.members)) && await api('DELETE', `/roles/${r.id}`, undefined, tr('Deleted'))) gone() }}>{tr('Delete')}</Btn>}</div></div></fieldset></Card>
}
