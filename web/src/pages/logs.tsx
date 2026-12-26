import { useEffect, useRef, useState } from 'react'
import { EVENTS, type EventType, KINDS } from '../../../src/lib/events.ts'
import { type Any, Btn, call, Card, ChannelChips, ChannelPick, F, Head, hex, Num, Pick, Power, RoleChips, SaveBar, Sheet, Tabs, Text, Toggle, useG, useLive, useLoad, useSettings, when } from '../lib.tsx'
import { Mentions } from './overview.tsx'
import { Face, useMenu } from '../menu.tsx'
import { useMember } from './members.tsx'
import { tr } from '../i18n.ts'

const TYPES = Object.entries(EVENTS) as [EventType, readonly [string, string, number]][]
export function Logs() {
  const f = useSettings('logs'), v = f.v, [t, setT] = useState('history')
  if (!v) return <Head title={tr('Log')} />
  return <><Head title={tr('Log')} text={tr('What happened on the server. The panel always records it, and it can be written to Discord as well.')} />
    <Tabs v={t} set={setT} items={[['history', tr('History')], ['discord', tr('Channels')], ['events', tr('Events')], ['ignore', tr('Exceptions')], ['store', tr('Storage')], ['invites', tr('Invites')]]} />
    {t === 'history' && <History />}
    {t === 'discord' && <><Power f={f} name={tr('Log channels')} on={tr('Events are also written to the channels below.')} off={tr('Events are only recorded here in the panel.')} /><Sheet title={tr('Channels')} text={tr('Choose where each group of events goes. Without a channel it stays in the panel. Choose channels only the team can see.')}>{KINDS.map(([k, l]) => <F key={k} label={tr(l)}><ChannelPick v={v[k]} set={c => f.set({ [k]: c })} /></F>)}</Sheet></>}
    {t === 'events' && <Events f={f} />}
    {t === 'ignore' && <Sheet title={tr('Do not log')} text={tr('Applies to messages, members and voice channels. Moderation, server and protection are always recorded.')}><F group label={tr('Channels')} hint={tr('A category stands for all its channels.')}><ChannelChips categories v={v.ignoreChannels} set={ignoreChannels => f.set({ ignoreChannels })} /></F><F group label={tr('Roles')}><RoleChips v={v.ignoreRoles} set={ignoreRoles => f.set({ ignoreRoles })} /></F><F group label={tr('People')}><People v={v.ignoreUsers} set={ignoreUsers => f.set({ ignoreUsers })} /></F><Toggle label={tr('Leave out messages from bots')} v={v.ignoreBots} set={ignoreBots => f.set({ ignoreBots })} /></Sheet>}
    {t === 'store' && <><Sheet title={tr('Copies of messages')} text={tr('Discord does not tell what was in a deleted message. The bot remembers recent ones until it restarts. For older ones it has to keep a copy. Tell your members about it.')}><F label={tr('Keep a copy for')} hint={tr('0 = no copies')}><Num unit={tr('days')} v={v.keepDays} set={keepDays => f.set({ keepDays })} max={30} /></F>{v.keepDays > 0 && <Toggle label={tr('Keep pictures and files too')} hint={tr('Up to 8 MB per file and 300 MB in total.')} v={v.keepFiles} set={keepFiles => f.set({ keepFiles })} />}</Sheet><Sheet title={tr('History')}><F label={tr('Delete entries after')}><Num unit={tr('days')} v={v.historyDays} set={historyDays => f.set({ historyDays })} min={1} max={365} /></F></Sheet></>}
    {t === 'invites' && <Invites />}<SaveBar f={f} /></>
}
function Events({ f }: { f: ReturnType<typeof useSettings> }) {
  const v = f.v, up = (k: string, p: Any) => { const { [k]: old, ...rest } = v.events, n = { off: false, channel: null, ...old, ...p }; f.set({ events: n.off || n.channel ? { ...rest, [k]: n } : rest }) }
  return <>{!v.enabled && <div className="note">{tr('Log channels are off. The switches still decide what is recorded here in the panel.')}</div>}{KINDS.map(([kind, label]) => { const l = TYPES.filter(([, e]) => e[0] === kind); return l.length > 0 && <Sheet key={kind} title={tr(label)}>{l.map(([k, e]) => { const o = v.events[k]; return <div className="evt" key={k}><Toggle label={tr(e[1])} v={!o?.off} set={on => up(k, { off: !on })} />{!o?.off && <ChannelPick label={tr('Channel for {0}', tr(e[1]))} none={tr('As set for {0}', tr(label))} v={o?.channel ?? null} set={channel => up(k, { channel })} />}</div> })}</Sheet> })}</>
}
function History() {
  const menu = useMenu(), member = useMember()
  const g = useG(), [q, setQ] = useState({ kind: '', type: '', channel: null as string | null, q: '' }), [typed, setTyped] = useState(''), [rows, setRows] = useState<Any[] | null>(null), [more, setMore] = useState(false), seq = useRef(0)
  const query = (x = {}) => new URLSearchParams(Object.entries({ ...q, ...x }).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString()
  const load = (before?: number) => { const n = ++seq.current; return call('GET', `/p/g/${g.id}/events?${query({ before })}`).then(r => { if (n !== seq.current) return; setRows(o => before ? [...(o ?? []), ...r] : r); setMore(r.length === 100) }, e => g.toast(e.message, true)) }
  useEffect(() => { void load() }, [q])
  useEffect(() => { const t = setTimeout(() => setQ(o => o.q === typed ? o : { ...o, q: typed }), 300); return () => clearTimeout(t) }, [typed])
  // Someone who has scrolled back does not want the list to jump.
  useLive(['log'], () => { if ((rows?.length ?? 0) <= 100) void load() })
  return <Card><div className="filters"><Text type="search" v={typed} set={setTyped} placeholder={tr('Search text or person')} /><Pick v={q.kind} set={kind => setQ({ ...q, kind, type: '' })} options={[['', tr('Everything')], ...KINDS.map(([k, l]) => [k, tr(l)] as [string, string])]} /><Pick v={q.type} set={type => setQ({ ...q, type })} options={[['', tr('All events')], ...TYPES.filter(([, e]) => !q.kind || e[0] === q.kind).map(([k, e]) => [k, tr(e[1])] as [string, string])]} /><ChannelPick label={tr('Channel')} types={[0, 2, 5, 13, 15]} none={tr('All channels')} v={q.channel} set={channel => setQ({ ...q, channel })} /><a className="btn" href={`/p/g/${g.id}/events.csv?${query()}`} download>{tr('Download')}</a></div>
    {rows?.map(r => <div className="log" key={r.id} {...(r.user && menu(() => member.by(r.user, [{ label: tr('Show only this person'), icon: 'list', run: () => setTyped(r.user) }]), <Face img={r.avatar} name={r.name ?? r.user} />))} style={{ borderLeftColor: hex(EVENTS[r.type as EventType]?.[2] ?? 0x7d8590) }}><div className="row no">{r.avatar && <img className="av" src={r.avatar} alt="" />}<div className="grow"><Mentions t={r.text} people={r.names} /></div><time className="small dim">{when(r.at)}</time></div>
      {!!r.data?.fields.length && <dl>{r.data.fields.map(([k, x]: [string, string], n: number) => <div key={n}><dt>{k}</dt><dd><Mentions t={x} people={r.names} /></dd></div>)}</dl>}
      {!!r.data?.files.length && <div className="row">{r.data.files.map((x: Any) => <a key={x.id} href={`/p/g/${g.id}/files/${x.id}`} target="_blank" rel="noreferrer">{/\.(png|jpe?g|gif|webp)$/i.test(x.name) ? <img className="shot" loading="lazy" src={`/p/g/${g.id}/files/${x.id}`} alt={x.name} /> : `📎 ${x.name}`}</a>)}</div>}</div>)}
    {rows && !rows.length && <p className="empty">{q.kind || q.type || q.channel || q.q ? tr('Nothing found.') : tr('No entries yet.')}</p>}{more && <Btn onClick={() => void load(rows!.at(-1)!.id)}>{tr('Load older')}</Btn>}</Card>
}
/** Chosen by name, because nobody knows an ID by heart. */
export function People({ v, set }: { v: string[]; set(v: string[]): void }) {
  const g = useG(), [q, setQ] = useState(''), [found, setFound] = useState<Any[]>([]), [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => { for (const id of v) if (!names[id]) call('GET', `/p/g/${g.id}/members/${id}`).then(m => setNames(o => ({ ...o, [id]: m.name })), () => {}) }, [v])
  useEffect(() => { if (!q.trim()) { setFound([]); return } const t = setTimeout(() => call('GET', `/p/g/${g.id}/members?q=${encodeURIComponent(q.trim())}`).then(r => setFound(r.members.slice(0, 6)), () => {}), 250); return () => clearTimeout(t) }, [q])
  return <div className="stack" style={{ gap: 6 }}>{v.length > 0 && <div className="chips">{v.map(id => <span className="chip" key={id}>{names[id] ?? id}<button type="button" aria-label={tr('Remove {0}', names[id] ?? id)} onClick={() => set(v.filter(x => x !== id))}>✕</button></span>)}</div>}<Text v={q} set={setQ} placeholder={tr('Search a member')} />{found.filter(m => !v.includes(m.id)).map(m => <Btn key={m.id} kind="sm" onClick={() => { setNames(o => ({ ...o, [m.id]: m.name })); set([...v, m.id]); setQ('') }}><img className="av" style={{ width: 20, height: 20 }} src={m.avatar} alt="" />{m.name}</Btn>)}</div>
}
function Invites() {
  const menu = useMenu(), member = useMember()
  const [d] = useLoad<Any[]>('/invites', ['log'])
  return <Card title={tr('Who invited whom')} text={tr('Counted since the bot has been watching. When two people join at the same moment it may stay unknown who invited them. Also in Discord with /invites.')}>{d?.length ? <table><thead><tr><th>{tr('Person')}</th><th>{tr('Still here')}</th><th>{tr('Invited')}</th><th>{tr('Left again')}</th></tr></thead><tbody>{d.map(r => <tr key={r.user} {...menu(() => member.by(r.user), <Face img={r.avatar} name={r.name} />)}><td><div className="row no">{r.avatar && <img className="av" src={r.avatar} alt="" />}{r.name}</div></td><td><b>{r.stayed}</b></td><td>{r.joined}</td><td>{r.left}</td></tr>)}</tbody></table> : <p className="empty">{tr('Nobody has been invited yet.')}</p>}</Card>
}
