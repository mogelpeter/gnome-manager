import { Fragment, type ReactNode, useEffect, useState } from 'react'
import { parts, say, tr } from '../i18n.ts'
import { type Any, Btn, call, Card, Do, F, Language, Pick, Text } from '../lib.tsx'

const ERRORS: Record<string, string> = {
  denied: tr('You are logged in to Discord, but this account may not use the panel. The owner of the bot can give you access.'), cancelled: tr('The login was cancelled.'), expired: tr('The login took too long or was started in another browser. Please try again.'), failed: tr('Discord did not accept the login. Please try again.'),
  host: tr('The web server does not pass on the name of the address. Add “ProxyPreserveHost On” (Apache) or “proxy_set_header Host $host;” (nginx), or use the settings shown in the second step.'),
  secret: tr('Discord does not accept the client secret. Copy it again from the “OAuth2” page of the Developer Portal.'),
}
const problem = () => ERRORS[new URLSearchParams(location.search).get('login') ?? '']
const Tree = () => <svg viewBox="0 0 32 32" width="46" fill="#58c08a" aria-hidden="true"><path d="M16 2 5 17h6l-6 8h9v5h4v-5h9l-6-8h6z" /></svg>
export function Login() {
  const bad = problem()
  return <main className="start"><Tree /><h1>{tr('Log in')}</h1><p>{tr('The panel is only for people the owner has chosen.')}</p>{bad && <div className="note bad" role="alert">{bad}</div>}<a className="btn pri wide" href="/auth/login">{tr('Log in with Discord')}</a><Language /></main>
}

function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false)
  // Browsers allow the clipboard only with https or on this computer. The text can always be selected.
  return <div className="copy"><pre tabIndex={0}>{text}</pre>{navigator.clipboard && <Btn onClick={() => void navigator.clipboard.writeText(text).then(() => setOk(true))}>{ok ? tr('Copied') : tr('Copy')}</Btn>}</div>
}
const list = (l: ReactNode[]) => l.map((x, n) => <Fragment key={n}>{x}</Fragment>)
const Out = ({ to, children }: { to: string; children: string }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>
const STEPS = ['Bot', tr('Reachability'), tr('Login')]
export function Setup({ redo }: { redo?: boolean }) {
  const [d, setD] = useState<Any>(null), [locked, setLocked] = useState(false), [step, setStep] = useState(0), [err, setErr] = useState(problem() ?? ''), [code, setCode] = useState(''), [redirect, setRedirect] = useState(''), [pub, setPub] = useState(false)
  const load = () => call('GET', '/p/setup').then(r => { setD(r); setLocked(false); return r }, () => { setLocked(true); return null })
  useEffect(() => { void load().then(r => { if (!r?.bot || r.ready || r.bot.error || r.bot.missing.length) return; if (r.mode === 'public' && r.url && problem()) { setRedirect(`${r.url}/auth/callback`); setStep(2) } else setStep(1) }) }, [])
  const run = (fn: () => Promise<unknown>) => async () => { setErr(''); try { await fn() } catch (e) { setErr((e as Error).message) } }
  const bad = err && <div className="note bad" role="alert">{err}</div>
  const leave = redo && <Btn onClick={() => void call('POST', '/p/setup/cancel').finally(() => location.assign('/'))}>{tr('Back to the panel')}</Btn>
  if (locked) return <main className="start"><Tree /><h1>{tr('Set up the bot')}</h1><p>{tr('The bot wrote a setup code to its log. It makes sure that nobody else can take over the bot.')}</p>{bad}
    <form className="card" onSubmit={e => { e.preventDefault(); void run(async () => { await call('POST', '/p/setup/code', { code }); const r = await load(); if (r?.bot && !r.ready && !r.bot.error && !r.bot.missing.length) setStep(1) })() }}><F label={tr('Setup code')} hint={tr('For example with “docker compose logs” or “journalctl”, or in the window where the bot runs.')}><Text v={code} set={setCode} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" /></F><div className="row end" style={{ marginTop: 14 }}>{leave}<button type="submit" className="btn pri" disabled={!code}>{tr('Continue')}</button></div></form><Language /></main>
  if (!d) return null
  return <main className="start"><h1>{tr('Set up the bot')}</h1><p>{d.reason ? say(d.reason) : tr('A few short steps. Nothing is saved before the last one worked.')}</p>
    <ol className="steps">{STEPS.slice(0, pub ? 3 : 2).map((s, n) => <li key={s} className={n === step ? 'on' : n < step ? 'ok' : ''} aria-current={n === step ? 'step' : undefined}>{s}</li>)}</ol>{bad}
    {step === 0 && <BotStep d={d} run={run} load={load} next={() => { setErr(''); setStep(1) }} />}
    {step === 1 && <Hosting d={d} run={run} load={load} back={() => { setErr(''); setStep(0) }} next={(r: string) => { setRedirect(r); setStep(2) }} onPublic={setPub} />}
    {step === 2 && <LoginStep app={d.bot?.app} redirect={redirect} run={run} back={() => { setErr(''); setStep(1) }} />}{leave && <div className="row end">{leave}</div>}<Language /></main>
}
type Run = (fn: () => Promise<unknown>) => () => Promise<void>
function BotStep({ d, run, load, next }: { d: Any; run: Run; load(): Promise<Any>; next(): void }) {
  const [token, setToken] = useState(''), [fresh, setFresh] = useState<Any>(null), b = fresh ?? (d.bot?.error ? null : d.bot), portal = b ? `https://discord.com/developers/applications/${b.app}` : 'https://discord.com/developers/applications'
  const send = run(async () => { const r = await call('POST', '/p/setup/token', { token }); setFresh(r.bot); if (r.done) { location.assign('/'); return } await load() })
  return <>{!b && <Card title={tr('Token of the bot')}><ol className="how"><li>{list(parts<ReactNode>(tr('Open the {0} and choose your application, or create one with “New Application”.'), <Out to={portal}>{tr('Developer Portal')}</Out>))}</li><li>{tr('Open “Bot” and turn on all three switches under “Privileged Gateway Intents”.')}</li><li>{tr('Press “Reset Token” and copy the token.')}</li></ol>{d.bot?.error && <div className="note bad">{say(d.bot.error)}</div>}
      <F label={tr('Token')} hint={tr('It is stored only on this computer and never shown again.')}><Text type="password" v={token} set={setToken} /></F><div className="row end" style={{ marginTop: 14 }}><Do kind="pri" disabled={!token} run={send}>{tr('Check')}</Do></div></Card>}
    {b && <Card><div className="row">{b.avatar && <img className="av" style={{ width: 46, height: 46 }} src={b.avatar} alt="" />}<div className="grow"><h2>{b.name}</h2><span className="dim small">{b.servers ? tr('On 1 server||On {0} servers', b.servers) : tr('Not on any server yet')}</span></div>{!b.servers && <a className="btn" target="_blank" rel="noreferrer" href={`https://discord.com/oauth2/authorize?client_id=${b.app}&scope=bot+applications.commands&permissions=8`}>{tr('Invite to a server')}</a>}</div>
      {b.missing.length > 0 ? <div className="note" style={{ margin: '14px 0 0' }}>{list(parts<ReactNode>(tr('Still switched off on the {0}: {1}. Turn it on, save, and check again.'), <Out to={`${portal}/bot`}>{tr('“Bot” page')}</Out>, b.missing.join(', ')))}</div> : <p className="dim small" style={{ marginTop: 12 }}>{tr('Slash commands that another program registered for this bot are replaced when it starts.')}</p>}
      <div className="row end" style={{ marginTop: 14 }}>{b.missing.length > 0 ? <Do kind="pri" run={token ? send : run(async () => setFresh((await load())?.bot))}>{tr('Check again')}</Do> : d.ready ? <Do kind="pri" run={send}>{tr('Start the bot')}</Do> : <Btn kind="pri" onClick={next}>{tr('Continue')}</Btn>}</div></Card>}</>
}
const SERVER: [string, string][] = [['apache', tr('Apache on Debian or Ubuntu')], ['httpd', tr('Apache on Red Hat or Fedora')], ['nginx', 'nginx'], ['caddy', 'Caddy'], ['other', tr('Another one')]]
function Hosting({ d, run, load, back, next, onPublic }: { d: Any; run: Run; load(): Promise<Any>; back(): void; next(redirect: string): void; onPublic(v: boolean): void }) {
  const f = d.found, here = location.origin
  const [mode, setMode] = useState<string>(!d.publicMode ? 'local' : d.mode ?? (f.forwarded && location.protocol === 'https:' ? 'public' : 'local')), [local, setLocal] = useState(d.mode === 'local' ? d.url : here), [pub, setPub] = useState(d.mode === 'public' ? d.url : location.protocol === 'https:' ? here : ''), [zone, setZone] = useState(d.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [proxy, setProxy] = useState<string>(f.proxy ?? 'caddy'), [far, setFar] = useState(false), [cfg, setCfg] = useState<Any>(null), [ok, setOk] = useState<{ ok: boolean; host: boolean } | null>(null)
  const url = mode === 'public' ? (pub && !/^https?:\/\//.test(pub) ? `https://${pub}` : pub).replace(/\/+$/, '') : local.replace(/\/+$/, ''), [own, setOwn] = useState(''), target = own || (far && !f.docker ? `${f.addresses[0] ?? '127.0.0.1'}:${d.port}` : `127.0.0.1:${f.docker ? 8080 : d.port}`), name = SERVER.find(([k]) => k === f.proxy)?.[1]
  useEffect(() => onPublic(mode === 'public'), [mode])
  useEffect(() => { setOk(null); setCfg(null) }, [url, proxy, target, far])
  return <><Card title={tr('Who should reach the panel?')}><div className="choice"><button type="button" aria-pressed={mode === 'local'} onClick={() => setMode('local')}><b>{tr('Only my network')}</b><small>{tr('From devices at home, without a login. Nothing to set up.')}</small></button><button type="button" disabled={!d.publicMode} aria-pressed={mode === 'public'} onClick={() => setMode('public')}><b>{tr('Public')}</b><small>{d.publicMode ? tr('From anywhere, with your own domain, https and a login with Discord.') : tr('Not available yet. It will come in a later version.')}</small></button></div>
      <div className="stack" style={{ marginTop: 16 }}>{mode === 'local' ? <F label={tr('Address of the panel')} hint={f.addresses.length ? tr('Addresses of this computer: {0}', f.addresses.join(', ')) : undefined}><Text v={local} set={setLocal} /></F> : <F label={tr('Domain')} hint={tr('It must already point to your server.')}><Text v={pub} set={setPub} placeholder="bot.example.com" /></F>}
        <F label={tr('Time zone')} hint={tr('For opening hours, birthdays and statistics.')}><Pick v={zone} set={setZone} options={[...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')])].map(z => [z, z.replaceAll('_', ' ')])} /></F></div>{mode === 'local' && <div className="note" style={{ margin: '14px 0 0' }}>{d.publicMode ? tr('Everyone in your network can use the panel. Do not pass it on to the internet with port forwarding or a web server. For that, choose “Public”.') : tr('Everyone in your network can use the panel. Do not pass it on to the internet with port forwarding or a web server.')}</div>}</Card>
    {mode === 'public' && <Card title={tr('Web server')} text={f.forwarded ? tr('You already opened this page through a web server.') : name ? f.running ? tr('{0} was found on this computer and is running.', name) : tr('{0} was found on this computer, but does not seem to run.', name) : f.answer ? tr('A web server answers on this computer ({0}).', f.answer) : f.docker ? tr('The bot runs in a container and cannot see the web server of the computer around it. Please choose.') : tr('No web server was found on this computer. Caddy is the easiest one, it takes care of https by itself.')}>
      <p className="dim small" style={{ marginBottom: 12 }}>{tr('It receives the visitors, takes care of https and passes everything on to the bot. The bot does not change its settings, you only have to copy them.')}</p>
      <div className="grid2 wide"><F label={tr('Web server')}><Pick v={proxy} set={setProxy} options={SERVER} /></F>{<F label={tr('It runs')}><Pick v={far ? 'far' : 'here'} set={v => setFar(v === 'far')} options={[['here', tr('On this computer')], ['far', tr('On another computer')]]} /></F>}<F label={tr('It reaches the bot at')} hint={f.docker ? tr('Address and port as published by Docker.') : undefined}><Text v={target} set={setOwn} /></F></div>
      <div className="row" style={{ marginTop: 12 }}><Do disabled={!pub} run={run(async () => setCfg(await call('POST', '/p/setup/proxy', { url, proxy, target, far })))}>{tr('Show settings')}</Do><Do disabled={!pub} run={run(async () => setOk(await call('POST', '/p/setup/check', { mode, url })))}>{tr('Test the address')}</Do></div>
      {ok !== null && <div className={`note ${ok.ok && ok.host ? 'good' : ''}`} style={{ margin: '12px 0 0' }}>{ok.ok ? (ok.host ? tr('The address leads to this bot.') : tr('The address leads to this bot, but the web server does not pass on its name (Host). Use the settings shown here, or the login will not work.')) : tr('The bot could not reach itself through this address. Some routers do not allow that from inside. Open the address on your phone to be sure.')}</div>}
      {cfg && <div style={{ marginTop: 14 }}>{cfg.file && <b className="small">{cfg.file}</b>}<Copy text={cfg.text.trimEnd()} />{cfg.commands.length > 0 && <><b className="small">{tr('Then run')}</b><Copy text={cfg.commands.join('\n')} /></>}</div>}</Card>}
    <div className="row end"><Btn onClick={back}>{tr('Back')}</Btn><Do kind="pri" disabled={!url} run={run(async () => { const r = await call('POST', '/p/setup/hosting', { mode, url, zone }); if (r.done) { location.assign('/'); return } await load(); next(r.redirect) })}>{mode === 'local' ? tr('Finish') : tr('Continue')}</Do></div></>
}
function LoginStep({ app, redirect, run, back }: { app: string; redirect: string; run: Run; back(): void }) {
  const [secret, setSecret] = useState('')
  return <><Card title={tr('Login with Discord')}><ol className="how"><li>{list(parts<ReactNode>(tr('Open the {0} of your application.'), <Out to={`https://discord.com/developers/applications/${app}/oauth2`}>{tr('“OAuth2” page')}</Out>))}</li><li>{tr('Add this address under “Redirects” and press “Save Changes”:')}<Copy text={redirect} /></li><li>{tr('Press “Reset Secret” and copy the client secret.')}</li></ol>
      <F label={tr('Client secret')} hint={tr('It is stored only on this computer and never shown again.')}><Text type="password" v={secret} set={setSecret} /></F></Card>
    <Card title={tr('You become the owner')} text={tr('Log in with your own Discord account now. Only this account can use the panel at first. You can add more people later under “Access”.')}><div className="row end" style={{ marginTop: 14 }}><Btn onClick={back}>{tr('Back')}</Btn><Do kind="pri" disabled={!secret} run={run(async () => { location.assign((await call('POST', '/p/setup/login', { secret })).go) })}>{tr('Log in with Discord')}</Do></div></Card></>
}
