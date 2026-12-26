import { useEffect, useState } from 'react'
import { ago, type Any, Btn, call, Card, Do, Head, useG } from '../lib.tsx'
import { People } from './logs.tsx'
import { tr } from '../i18n.ts'

export function Access() {
  const g = useG(), [d, setD] = useState<Any>(null), [pick, setPick] = useState<string[]>([])
  const load = () => call('GET', '/p/access').then(setD, e => g.toast(e.message, true))
  useEffect(() => { void load() }, [])
  const run = async (method: string, path: string, body?: unknown, done?: string) => { try { await call(method, path, body); if (done) g.toast(done); await load(); return true } catch (e) { g.toast((e as Error).message, true); return false } }
  if (!d) return <Head title={tr('Access')} />
  const redo = async () => { if (await g.ask(tr('The setup opens in place of the panel and asks for a code from the log of the bot. The bot keeps running, and until the end you can go back.'), tr('Open the setup')) && await run('POST', '/p/access/setup')) location.assign('/') }
  if (d.mode !== 'public') return <><Head title={tr('Access')} text={tr('Who can open this panel.')} />
    <Card title={tr('Only in your network')} text={tr('Everyone in your network can open the panel at {0}, without a login. Do not pass it on to the internet with port forwarding or a web server.', d.url)}><p>{d.publicMode ? tr('If you want to use it from outside, make it public. Then it has its own domain, and people log in with Discord.') : tr('Reaching it from outside, with your own domain and a login with Discord, will come in a later version.')}</p><div style={{ marginTop: 12 }}><Btn disabled={!d.publicMode} onClick={redo}>{tr('Make it public')}</Btn></div></Card></>
  return <><Head title={tr('Access')} text={tr('Who may log in to this panel with Discord. Everybody listed here can change everything except this page.')} />
    <Card title={tr('People')}>{d.users.map((u: Any) => <div className="msg row" key={u.id}><div className="grow"><b>{u.name}</b> <span className="dim small">{u.id}</span><div className="small dim">{u.owner && `${tr('Owner')} · `}{u.seen ? tr('last here {0}', ago(u.seen)) : tr('not logged in')}</div></div>{!u.owner && <Do kind="bad" run={async () => { if (await g.ask(tr('{0} will be logged out at once and can no longer open the panel.', u.name), tr('Remove'))) await run('DELETE', `/p/access/${u.id}`, undefined, tr('Removed')) }}>{tr('Remove')}</Do>}</div>)}</Card>
    <Card title={tr('Give someone access')} text={tr('Only people you trust completely. They can delete channels and ban members.')}><People v={pick} set={l => setPick(l.slice(-1))} /><div className="row end" style={{ marginTop: 12 }}><Do kind="pri" disabled={!pick.length} run={async () => { await run('POST', '/p/access', { id: pick[0] }, tr('Access given')); setPick([]) }}>{tr('Give access')}</Do></div></Card>
    <Card title={tr('Log out everywhere')} text={tr('Ends every login on every device, yours too.')}><Btn onClick={async () => { if (await g.ask(tr('Everybody has to log in again, you too.'), tr('Log out'))) { await call('POST', '/p/access/logout').catch(() => {}); location.assign('/') } }}>{tr('Log out everybody')}</Btn></Card>
    <Card title={tr('Public')} text={tr('The panel can be reached from everywhere at {0}.', d.url)}><Btn onClick={redo}>{tr('Run the setup again')}</Btn></Card></>
}
