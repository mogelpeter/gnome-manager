import { type Any, ago, Card, Head, span, useG, useLoad, when, time } from '../lib.tsx'
import { lang, tr } from '../i18n.ts'
const days = () => Array.from({ length: 30 }, (_, n) => new Intl.DateTimeFormat('sv-SE', { timeZone: time.zone }).format(Date.now() - (29 - n) * 864e5))
function Chart({ stats, k, color, unit }: { stats: Any[]; k: string; color: string; unit: string }) {
  const d = days(), v = d.map(x => stats.find(s => s.day === x && s.key === k)?.value ?? 0), max = Math.max(1, ...v)
  return <><svg className="chart" viewBox="0 0 600 150" preserveAspectRatio="none" role="img" aria-label={tr('{0} in the last 30 days, highest value {1}', unit, max)}>{v.map((x, n) => <rect key={n} x={n * 20 + 2} width={16} y={148 - (x / max) * 140} height={Math.max(2, (x / max) * 140)} rx={3} fill={x ? color : '#2a352f'}><title>{`${new Date(d[n]!).toLocaleDateString(lang.locale)}: ${x} ${unit}`}</title></rect>)}</svg><div className="row small dim"><span className="grow">{new Date(d[0]!).toLocaleDateString(lang.locale)}</span><span>{tr('Peak: {0}', max.toLocaleString(lang.locale))}</span></div></>
}
export function Overview() {
  const [o] = useLoad('/overview', ['voice', 'members', 'tickets', 'security'])
  if (!o) return <Head title={tr('Overview')} />
  const sum = (k: string) => o.stats.filter((s: Any) => s.key === k).reduce((a: number, s: Any) => a + s.value, 0)
  return <><Head title={o.name} text={typeof o.ping === 'number' && o.ping >= 0 ? tr('Bot online for {0}, connection {1} ms.', span(o.uptime), o.ping) : tr('Bot online for {0}.', span(o.uptime))} />
    {!o.admin && <div className="note">{tr('The bot has no administrator permission. Some features may fail because of that.')}</div>}
    <div className="nums">{([[o.members, tr('Members')], [o.online, tr('Online')], [o.voice, tr('In voice chat')], [o.tickets, tr('Open tickets')], [o.channels, tr('Channels')], [o.roles, tr('Roles')], [o.boosts, tr('Boosts')]] as const).map(([n, l]) => <div key={l}><b>{n.toLocaleString(lang.locale)}</b><span>{l}</span></div>)}</div>
    <div className="cols"><Card title={tr('1 message in 30 days||{0} messages in 30 days', sum('messages'))}><Chart stats={o.stats} k="messages" color="#58c08a" unit={tr('Messages')} /></Card><Card title={tr('1 hour of voice chat||{0} hours of voice chat', Math.round(sum('voice') / 60))}><Chart stats={o.stats} k="voice" color="#ab8cf0" unit={tr('minutes')} /></Card>
      <Card title={tr('Joined: {0}, left: {1}', sum('joins'), sum('leaves'))}><Chart stats={o.stats} k="joins" color="#7aa7f0" unit={tr('Joins')} /></Card></div>
    <div style={{ marginTop: 16 }}><Card title={tr('Recent activity')}>{o.events.length ? o.events.slice(0, 12).map((e: Any, n: number) => <div className="msg small" key={n}><span className="dim">{ago(e.at)} · </span><Mentions t={e.text} people={e.names} /></div>) : <p className="empty">{tr('Nothing yet. The bot is recording from now on.')}</p>}</Card></div></>
}
/** Turns <#id>, <@id> and <@&id> into names and times into dates. */
export function Mentions({ t, people }: { t: string; people?: Record<string, string> }) { const g = useG(); return <>{t.replace(/<#(\d+)>/g, (_, i) => `#${g.channels.find(c => c.id === i)?.name ?? tr('deleted')}`).replace(/<@&(\d+)>/g, (_, i) => `@${g.roles.find(r => r.id === i)?.name ?? tr('Role')}`).replace(/<@(\d+)>/g, (m, i) => people?.[i] ? `@${people[i]}` : m).replace(/<t:(\d+)(?::\w)?>/g, (_, s) => when(Number(s) * 1000)).replace(/ · \[(?:Open|Picture)\]\(\S+\)/g, '')}</> }
