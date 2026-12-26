import { useEffect, useState } from 'react'
import { type Any, ago, Btn, call, Card, Do, F, Head, hex, Modal, Num, Pick, RoleChips, Text, useApi, useG, useLoad, when } from '../lib.tsx'
import { type Entries, Face, More, useCopyId, useMenu } from '../menu.tsx'
import { lang, tr } from '../i18n.ts'
export const CASE: Record<string, string> = { warn: tr('Warning'), timeout: tr('Timeout'), untimeout: tr('Timeout removed'), kick: tr('Kick'), ban: tr('Ban'), unban: tr('Unbanned') }
export function Members() {
  const [q, setQ] = useState(''), [s, setS] = useState(''), [role, setRole] = useState(''), [page, setPage] = useState(0), g = useG(), menu = useMenu(), member = useMember()
  useEffect(() => { const t = setTimeout(() => { setS(q); setPage(0) }, 250); return () => clearTimeout(t) }, [q])
  const [d] = useLoad(`/members?q=${encodeURIComponent(s)}&role=${role}&page=${page}`, ['members'])
  return <><Head title={tr('Members')} text={d ? tr('1 found||{0} found', d.total) : undefined} /><div className="grid2" style={{ marginBottom: 16 }}><Text v={q} set={setQ} placeholder={tr('Search by name or ID')} /><Pick v={role} set={r => { setRole(r); setPage(0) }} options={[['', tr('All roles')], ...g.roles.filter(r => !r.everyone).map(r => [r.id, r.name] as [string, string])]} /></div>
    <Card><div className="scroll"><table><thead><tr><th>{tr('Name')}</th><th>{tr('Roles')}</th><th>{tr('Joined')}</th><th /></tr></thead><tbody>{d?.members.map((m: Any) => <tr key={m.id} className="hit" tabIndex={0} onClick={() => g.person(m.id)} onKeyDown={e => { if (e.key === 'Enter') g.person(m.id) }} {...menu(() => member.of(m), <Face img={m.avatar} name={m.name} text={m.username} />)}><td><div className="row no"><img className="av" src={m.avatar} alt="" /><div><b>{m.name}</b> {m.owner && '👑'}{m.bot && <span className="small dim"> {tr('Bot')}</span>}{m.timeout && ' 🔇'}<div className="small dim">{m.username}</div></div></div></td><td><div className="chips">{m.roles.slice(0, 4).map((r: string) => { const x = g.roles.find(y => y.id === r); return x && <span className="chip" key={r}><span className="dot" style={{ background: hex(x.color) }} />{x.name}</span> })}{m.roles.length > 4 && <span className="chip">+{m.roles.length - 4}</span>}</div></td><td className="dim small">{m.joined && ago(m.joined)}</td><td><More label={m.name} items={() => member.of(m)} /></td></tr>)}</tbody></table></div>{d && !d.total && <p className="empty">{tr('Nobody found.')}</p>}
      {d && d.total > 50 && <div className="row end" style={{ marginTop: 12 }}><Btn disabled={!page} onClick={() => setPage(page - 1)}>{tr('Back')}</Btn><span className="dim">{page + 1} / {Math.ceil(d.total / 50)}</span><Btn disabled={(page + 1) * 50 >= d.total} onClick={() => setPage(page + 1)}>{tr('Next')}</Btn></div>}</Card></>
}
const TIMES: [number, string][] = [[5, tr('5 minutes')], [10, tr('10 minutes')], [60, tr('1 hour')], [1440, tr('1 day')], [10080, tr('1 week')], [40320, tr('28 days')]]
/** Everything that can be done with a person, for right-clicks on them anywhere in the panel. */
export function useMember() {
  const g = useG(), api = useApi(), id = useCopyId()
  const of = (m: Any, more: Entries = []): Entries => {
    const low = m.owner ? tr('Owner of the server') : m.manageable ? false : tr('Above the bot'), punish = (type: string, minutes: number | null = null, reason = '', deleteDays = 0) => api('POST', '/punish', { user: m.id, type, reason, minutes, deleteDays }, tr('Done')), why = { key: 'reason', label: tr('Reason'), max: 400 }
    return [
      { label: tr('Profile'), icon: 'person', run: () => g.person(m.id) },
      { label: tr('Change nickname'), icon: 'edit', off: low, run: async () => { const v = await g.form({ title: tr('Change the nickname of {0}', m.name), yes: tr('Save'), fields: [{ key: 'nick', label: tr('Nickname'), hint: tr('Empty: the name from Discord.'), placeholder: m.username, max: 32, value: m.name === m.username ? '' : m.name }] }); if (v) await api('PATCH', `/members/${m.id}`, { nick: v.nick!.trim() || null }, tr('Saved')) } },
      { label: tr('Roles'), icon: 'shield', sub: g.roles.filter(r => !r.everyone && !r.managed && (r.editable || m.roles.includes(r.id))).map(r => ({ label: r.name, dot: hex(r.color), check: m.roles.includes(r.id), off: !r.editable && tr('Above the bot'), toggle: on => api(on ? 'PUT' : 'DELETE', `/members/${m.id}/roles/${r.id}`) })) },
      '-', ...more, '-',
      { label: tr('Warn'), icon: 'warn', off: m.owner && low, run: async () => { const v = await g.form({ title: tr('Warn {0}', m.name), yes: tr('Warn'), bad: true, fields: [why] }); if (v) await punish('warn', null, v.reason) } },
      m.timeout ? { label: tr('Remove the timeout'), icon: 'clock', off: low, run: () => punish('untimeout') } : { label: tr('Timeout'), icon: 'clock', off: low, sub: TIMES.map(([n, l]) => ({ label: l, run: () => punish('timeout', n) })) },
      { label: tr('Quarantine'), icon: 'lock', bad: true, off: low, run: async () => { if (await g.ask(tr('Remove all roles from {0} and put them in quarantine?', m.name), tr('Yes'))) await api('POST', `/security/quarantine/${m.id}`, {}, tr('In quarantine')) } },
      { label: tr('Kick'), icon: 'kick', bad: true, off: low, run: async () => { const v = await g.form({ title: tr('Kick {0}?', m.name), text: tr('They can come back with a new invite.'), yes: tr('Kick'), bad: true, fields: [why] }); if (v) await punish('kick', null, v.reason) } },
      { label: tr('Ban'), icon: 'ban', bad: true, off: low, run: async () => { const v = await g.form({ title: tr('Ban {0}?', m.name), yes: tr('Ban'), bad: true, fields: [why, { key: 'time', label: tr('Duration'), options: [['', tr('For good')], ['1440', tr('1 day')], ['10080', tr('1 week')], ['43200', tr('30 days')]] }, { key: 'del', label: tr('Delete messages'), options: [['0', tr('Keep all')], ['1', tr('Of the last day')], ['7', tr('Of the last 7 days')]] }] }); if (v) await punish('ban', Number(v.time) || null, v.reason, Number(v.del)) } },
      '-', { label: tr('Open in Discord'), icon: 'out', href: `https://discord.com/users/${m.id}` }, id(m.id),
    ]
  }
  /** For lists that know only the ID. Someone who left can still be looked up and copied. */
  const by = async (user: string, more: Entries = []): Promise<Entries> => { const m = await call('GET', `/p/g/${g.id}/members/${user}`).catch(() => null); return m ? of(m, more) : [{ label: tr('No longer on the server'), icon: 'person', off: ' ' }, '-', ...more, '-', { label: tr('Open in Discord'), icon: 'out', href: `https://discord.com/users/${user}` }, id(user)] }
  return { of, by }
}
export function Member({ id, close }: { id: string; close(): void }) {
  const [m, load] = useLoad(`/members/${id}`), api = useApi(), g = useG(), [nick, setNick] = useState(''), [roles, setRoles] = useState<string[]>([]), [act, setAct] = useState('warn'), [reason, setReason] = useState(''), [min, setMin] = useState(60)
  useEffect(() => { if (m) { setNick(m.name === m.username ? '' : m.name); setRoles(m.roles) } }, [m])
  if (!m) return null
  const fixed = m.roles.filter((r: string) => g.roles.find(x => x.id === r)?.managed)
  return <Modal wide title={m.name} close={close}><div className="stack"><p className="dim small">{m.username} · {m.id} · {tr('Account since {0}', new Date(m.created).toLocaleDateString(lang.locale))}{m.joined && ` · ${tr('joined on {0}', new Date(m.joined).toLocaleDateString(lang.locale))}`}</p>
    <F label={tr('Nickname')}><Text v={nick} set={setNick} maxLength={32} placeholder={m.username} /></F><div className="f"><span>{tr('Roles')}</span><RoleChips all={false} v={roles} set={l => setRoles([...new Set([...fixed, ...l])])} /></div>
    <div className="row"><Do kind="pri" run={async () => { const diff: Any = {}; if (nick !== (m.name === m.username ? '' : m.name)) diff.nick = nick || null; if (JSON.stringify([...roles].sort()) !== JSON.stringify([...m.roles].sort())) diff.roles = roles; if (await api('PATCH', `/members/${id}`, diff, tr('Saved'))) load() }}>{tr('Save')}</Do></div>
    <h3>{tr('Action')}</h3><div className="grid2"><Pick v={act} set={setAct} options={[['warn', tr('Warn')], ['timeout', tr('Timeout')], ['untimeout', tr('Remove a timeout')], ['kick', tr('Kick')], ['ban', tr('Ban')], ['quarantine', tr('Quarantine')]]} /><Text v={reason} set={setReason} placeholder={tr('Reason')} maxLength={400} />{['timeout', 'ban'].includes(act) && <F label={tr('Duration in minutes')} hint={act === 'ban' ? tr('0 = permanent') : tr('at most 40320 (28 days)')}><Num v={min} set={setMin} min={act === 'ban' ? 0 : 1} max={act === 'ban' ? 5256000 : 40320} /></F>}</div>
    <div className="row end"><Btn onClick={close}>{tr('Close')}</Btn><Do kind="bad" run={async () => { if (['kick', 'ban', 'quarantine'].includes(act) && !await g.ask(act === 'kick' ? tr('Kick {0}?', m.name) : act === 'ban' ? tr('Ban {0}?', m.name) : tr('Remove all roles from {0} and put them in quarantine?', m.name), tr('Yes'))) return; const r = act === 'quarantine' ? await api('POST', `/security/quarantine/${id}`, {}, tr('In quarantine')) : await api('POST', '/punish', { user: id, type: act, reason, minutes: ['timeout', 'ban'].includes(act) ? min || null : null }, tr('Done')); if (r) { if (['kick', 'ban'].includes(act)) close(); else load() } }}>{tr('Run')}</Do></div>
    {m.cases.length > 0 && <><h3>{tr('Previous cases')}</h3>{m.cases.map((c: Any) => <div className="msg small" key={c.id}><b>#{c.id} {CASE[c.type]}</b> · {when(c.created)} · {c.reason}{!c.active && ` (${tr('Lifted')})`}</div>)}</>}</div></Modal>
}
