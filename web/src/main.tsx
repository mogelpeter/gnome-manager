import '@fontsource-variable/figtree'
import './style.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { version } from '../../package.json'
import { type Any, Btn, call, Guild, Language, Modal, time, useLive } from './lib.tsx'
import { Login, Setup } from './pages/start.tsx'
import { Access } from './pages/access.tsx'
import { AutoMod, Moderation, Welcome, Levels } from './pages/modules.tsx'
import { AutoRooms } from './pages/autorooms.tsx'
import { Channels } from './pages/channels.tsx'
import { Birthdays, Starboard, Suggestions } from './pages/community.tsx'
import { Giveaways } from './pages/giveaways.tsx'
import { Logs } from './pages/logs.tsx'
import { Form, type FormAt, Menu, type MenuAt } from './menu.tsx'
import { Member, Members } from './pages/members.tsx'
import { Messages } from './pages/messages.tsx'
import { Overview } from './pages/overview.tsx'
import { Roles } from './pages/roles.tsx'
import { Security } from './pages/security.tsx'
import { Emojis, Server } from './pages/server.tsx'
import { Tickets } from './pages/tickets.tsx'
import { tr } from './i18n.ts'

const I = (d: string) => () => <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
type Page = { id: string; label: string; icon: () => Any; page: () => Any; module?: string; broad?: boolean; owner?: boolean }
const NAV: [string, Page[]][] = [
  ['', [{ id: '', label: tr('Overview'), icon: I('M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-3H4z'), page: Overview, broad: true }]],
  [tr('Server'), [
    { id: 'channels', label: tr('Channels'), icon: I('M9 4 7 20M17 4l-2 16M4 9h16M3 15h16'), page: Channels, broad: true },
    { id: 'roles', label: tr('Roles'), icon: I('M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z'), page: Roles, broad: true },
    { id: 'members', label: tr('Members'), icon: I('M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M16 3.5a4 4 0 0 1 0 7M18 15c2.500.7 4 2.700 4 6'), page: Members },
    { id: 'emojis', label: tr('Emojis'), icon: I('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.500 14.500c1.800 2.300 5.200 2.300 7 0M9 9.500v.01M15 9.500v.01'), page: Emojis },
    { id: 'server', label: tr('Settings'), icon: I('M4 7h10M18 7h2M4 17h2M10 17h10M16 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z'), page: Server },
    { id: 'access', label: tr('Access'), icon: I('M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5zM12 15v2'), page: Access, owner: true },
  ]],
  [tr('Community'), [
    { id: 'messages', label: tr('Messages'), icon: I('M4 5h16v11H9l-5 4z'), page: Messages, broad: true },
    { id: 'autorooms', label: tr('AutoRooms'), icon: I('M4 10v4h4l5 4V6L8 10zM17 9a4 4 0 0 1 0 6'), page: AutoRooms },
    { id: 'tickets', label: tr('Tickets'), icon: I('M3 8V6h18v2a4 4 0 0 0 0 8v2H3v-2a4 4 0 0 0 0-8zM14 6v12'), page: Tickets, module: 'tickets' },
    { id: 'welcome', label: tr('Welcome'), icon: I('M14 4h5v16h-5M4 12h11M11 8l4 4-4 4'), page: Welcome, module: 'welcome' },
    { id: 'level', label: tr('Levels'), icon: I('M4 20v-6h4v6M10 20V9h4v11M16 20V4h4v16'), page: Levels, module: 'levels' },
    { id: 'giveaways', label: tr('Giveaways'), icon: I('M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-5 0-5-5-2.500-5S12 7 12 7zM12 7c5 0 5-5 2.500-5S12 7 12 7z'), page: Giveaways },
    { id: 'starboard', label: tr('Starboard'), icon: I('M12 3l2.700 5.700 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.800z'), page: Starboard, module: 'starboard' },
    { id: 'suggestions', label: tr('Suggestions'), icon: I('M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900V15h7v-1.100A6 6 0 0 0 12 3z'), page: Suggestions, module: 'suggestions' },
    { id: 'birthdays', label: tr('Birthdays'), icon: I('M4 20h16v-8H4zM4 16c2.700 2 5.300-2 8 0s5.300-2 8 0M12 12V8M12 5v.01'), page: Birthdays, module: 'birthdays' },
  ]],
  [tr('Security'), [
    { id: 'protection', label: tr('Protection'), icon: I('M12 3l8 4v5c0 5-3.500 8-8 9-4.500-1-8-4-8-9V7zM9 12l2 2 4-4'), page: Security, module: 'security' },
    { id: 'automod', label: tr('AutoMod'), icon: I('M12 3v3M6 8h12v10H6zM9.500 12v2M14.500 12v2M3 12v3M21 12v3'), page: AutoMod, module: 'automod' },
    { id: 'moderation', label: tr('Moderation'), icon: I('M13 4l7 7-3 3-7-7zM11.500 9.500 4 17l3 3 7.500-7.500M14 21h7'), page: Moderation },
    { id: 'log', label: tr('Log'), icon: I('M6 3h12v18H6zM9 8h6M9 12h6M9 16h4'), page: Logs, module: 'logs', broad: true },
  ]],
]
const PAGES = NAV.flatMap(x => x[1])

function Reloader({ run }: { run(): void }) { useLive(['channels', 'roles'], run); return null }
function App({ user, login }: { user: Any; login: boolean }) {
  const [guilds, setGuilds] = useState<Any[] | null>(null), [gid, setGid] = useState(new URLSearchParams(location.search).get('server') ?? localStorage.getItem('guild') ?? ''), [err, setErr] = useState('')
  const [live, setLive] = useState(version), [path, setPath] = useState(location.pathname.slice(1)), [menu, setMenu] = useState(false)
  const [roles, setRoles] = useState<Any[]>([]), [channels, setChannels] = useState<Any[]>([]), [mods, setMods] = useState<Record<string, boolean>>({})
  const [toastV, setToast] = useState<{ t: string; bad: boolean } | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [q, setQ] = useState<{ text: string; yes: string; done(v: boolean): void } | null>(null)
  const toast = useCallback((t: string, bad = false) => { setToast({ t, bad }); clearTimeout(timer.current); timer.current = setTimeout(setToast, bad ? 7000 : 2800, null) }, [])
  const ask = useCallback((text: string, yes = tr('Delete')) => new Promise<boolean>(done => setQ({ text, yes, done })), [])
  const [form, setForm] = useState<{ f: FormAt; done(v: Record<string, string> | null): void } | null>(null), [ctxMenu, setCtx] = useState<(MenuAt & { key: number }) | null>(null), [person, setPerson] = useState<string | null>(null), count = useRef(0), closed = useRef(0)
  const askForm = useCallback((f: FormAt) => new Promise<Record<string, string> | null>(done => setForm({ f, done })), []), openMenu = useCallback((m: MenuAt) => setCtx({ ...m, key: ++count.current }), [])
  useEffect(() => { call('GET', '/p/guilds').then(l => { setGuilds(l); if (!l.some((g: Any) => g.id === gid)) setGid(l[0]?.id ?? '') }, e => setErr(e.message)); const f = () => setPath(location.pathname.slice(1)), more = () => { call('GET', '/p/guilds').then(setGuilds, () => {}) }; addEventListener('popstate', f); addEventListener('focus', more); return () => { removeEventListener('popstate', f); removeEventListener('focus', more) } }, [])
  const reload = useCallback(() => { if (!gid) return; const b = `/p/g/${gid}`; Promise.all([call('GET', `${b}/roles`), call('GET', `${b}/channels`), call('GET', `${b}/overview`)]).then(([r, c, o]) => { setRoles(r); setChannels(c.channels); setMods(o.modules) }, e => toast(e.message, true)) }, [gid])
  useEffect(() => { if (gid) localStorage.setItem('guild', gid); reload() }, [reload])
  const ctx = useMemo(() => ({ id: gid, roles, channels, reload, ask, toast, form: askForm, menu: openMenu, person: setPerson }), [gid, roles, channels, reload])
  const page = PAGES.find(p => p.id === path && (!p.owner || user.owner)) ?? PAGES[0]!, Body = page.page
  const go = (e: React.MouseEvent, id: string) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); history.pushState(null, '', `/${id}`); setPath(id); setMenu(false) }
  if (err || (guilds && !guilds.length)) return <main><h1>{err ? tr('No connection') : tr('No server')}</h1><p className="dim">{err || tr('The bot is not on any server yet.')}</p></main>
  if (!guilds || !gid) return null
  const g = guilds.find(x => x.id === gid), face = <>{g?.icon ? <img src={g.icon} alt="" /> : <svg viewBox="0 0 32 32" fill="#58c08a" aria-hidden="true"><path d="M16 2 5 17h6l-6 8h9v5h4v-5h9l-6-8h6z" /></svg>}<span className="nm">{g?.name}</span></>
  // The press that closes the list must not open it again.
  const servers = (e: React.MouseEvent<HTMLElement>) => { if (performance.now() - closed.current < 250) return; const b = e.currentTarget.getBoundingClientRect(); openMenu({ x: b.left, y: b.bottom + 2, width: b.width, items: guilds.map(x => ({ label: x.name, img: x.icon, chosen: x.id === gid, run: () => { setGid(x.id); setMenu(false) } })) }) }
  return <Guild.Provider value={ctx}><Reloader run={() => { reload(); call('GET', '/p/version').then(r => setLive(r.version), () => {}) }} /><div className="app" onClick={e => { if (menu && !(e.target as Element).closest('.side,.menu')) setMenu(false) }}>
    <nav className={`side ${menu ? 'open' : ''}`} aria-label={tr('Main menu')}>
      {guilds.length > 1 ? <button type="button" className="brand many" aria-haspopup="menu" title={tr('Choose another server')} onClick={servers}>{face}<svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 10l4 4 4-4" /></svg></button> : <div className="brand">{face}</div>}
      {NAV.map(([t, l]) => <div key={t}>{t && <h3>{t}</h3>}{l.filter(p => !p.owner || user.owner).map(p => <a key={p.id} href={`/${p.id}`} className={p === page ? 'on' : ''} aria-current={p === page ? 'page' : undefined} onClick={e => go(e, p.id)}><p.icon />{p.label}{p.module && <i className={mods[p.module] ? 'on' : ''}>{mods[p.module] ? '' : tr('off')}</i>}</a>)}</div>)}
      {login && <div className="me">{user.avatar && <img className="av" src={user.avatar} alt="" />}<span className="grow">{user.name}</span><Btn onClick={() => call('POST', '/auth/logout').finally(() => location.assign('/'))}>{tr('Log out')}</Btn></div>}
      <div className="foot">{live === version ? <span className="ver">v{version}</span> : <button type="button" className="ver new" onClick={() => location.reload()}>{tr('v{0} is ready, reload', live)}</button>}<Language /></div>
    </nav>
    <main className={page.broad ? '' : 'calm'} key={gid + page.id}><Btn kind="menu" onClick={() => setMenu(true)}>☰ {tr('Menu')}</Btn><Body /></main>
    {person && <Member key={person} id={person} close={() => setPerson(null)} />}{form && <Form f={form.f} done={v => { form.done(v); setForm(null) }} />}{ctxMenu && <Menu key={ctxMenu.key} m={ctxMenu} close={() => { closed.current = performance.now(); setCtx(o => o === ctxMenu ? null : o) }} />}
    {q && <Modal title={tr('Are you sure?')} close={() => { q.done(false); setQ(null) }}><p style={{ marginBottom: 18, whiteSpace: 'pre-line' }}>{q.text}</p><div className="row end"><Btn autoFocus onClick={() => { q.done(false); setQ(null) }}>{tr('Cancel')}</Btn><Btn kind="bad" onClick={() => { q.done(true); setQ(null) }}>{q.yes}</Btn></div></Modal>}
    {toastV && <div className={`toast ${toastV.bad ? 'bad' : ''}`} role="status" ref={e => { if (e && !e.matches(':popover-open')) { e.popover = 'manual'; e.showPopover() } }} style={{ border: 0, margin: 0, top: 'auto' }}>{toastV.t}</div>}
  </div></Guild.Provider>
}
/** Decides what there is to see: the setup, the login or the panel. */
function Start() {
  const [s, setS] = useState<Any>(null)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const ask = () => call('GET', '/p/session').then(r => { if (r.zone) time.zone = r.zone; setS(r); if (r.state === 'starting') t = setTimeout(ask, 1500) }, e => { setS({ state: 'error', text: e.message }); t = setTimeout(ask, 3000) })
    void ask(); return () => clearTimeout(t)
  }, [])
  if (!s) return null
  if (s.state === 'ok') return <App user={s.user} login={s.login} />
  if (s.state === 'setup') return <Setup redo={s.redo} />
  if (s.state === 'login') return <Login />
  return <main className="start"><h1>{s.state === 'starting' ? tr('The bot is connecting to Discord') : tr('No connection')}</h1><p className="dim">{s.text ?? tr('This page continues by itself.')}</p></main>
}
createRoot(document.getElementById('root')!).render(<Start />)
