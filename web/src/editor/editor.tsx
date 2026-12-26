import { useCallback, useEffect, useRef, useState } from 'react'
import { type Any, Btn, Card, ChannelPick, Do, EmojiField, F, FilePick, Num, Pick, readFile, RoleChips, Text, Toggle, useApi, useG } from '../lib.tsx'
import { type Entries, useCopy } from '../menu.tsx'
import { tr } from '../i18n.ts'
import type { Stored } from './actions.tsx'
import { Fields } from './fields.tsx'
import { blank, type Data, embedded, emojiOf, emojiText, finish, isBlocks, type Kept, messageLink, NO_LINKS, normal, problems, setFlag, shown, SILENT, toBlocks, toClassic, type Upload, webhookLink } from './model.ts'
import { Picture } from './parts.tsx'
import { Preview } from './preview.tsx'
import { TEMPLATES } from './templates.ts'

interface Source { saved?: { id: string; name: string } | null; /** The message in Discord that is being changed. */ sent?: { channel: string; message: string; webhook?: { id: string; token: string; thread: string | null }; /** How many files it had. */ files: number } | null }
interface State { d: Data; source: Source; kept: Kept[] }
/** Opening another message also changes what it belongs to, so undoing that has to bring both back. */
interface Step { d: Data; link?: { source: Source; kept: Kept[]; files: Upload[] } }
/** What is being written. A draft per server survives closing the page, only files have to be chosen again. */
export function useDraft(gid: string) {
  const store = `draft:${gid}`
  const [s, setS] = useState<State>(() => { try { const x = JSON.parse(localStorage.getItem(store) ?? ''); return { d: normal(x.d), source: x.source ?? {}, kept: x.kept ?? [] } } catch { return { d: blank(), source: {}, kept: [] } } })
  const [files, setFiles] = useState<Upload[]>([]), past = useRef<Step[]>([]), next = useRef<Step[]>([]), last = useRef(0), [, draw] = useState(0)
  const keep = useRef(() => {}); keep.current = () => { try { localStorage.setItem(store, JSON.stringify(s.source.sent?.webhook ? { ...s, source: { ...s.source, sent: null }, kept: [] } : s)) } catch {} }
  useEffect(() => { const t = setTimeout(() => keep.current(), 400); return () => clearTimeout(t) }, [s])
  useEffect(() => { const now = () => keep.current(); addEventListener('pagehide', now); return () => { removeEventListener('pagehide', now); now() } }, [])
  /** Fast typing counts as one step. */
  const set = useCallback((f: Partial<Data> | ((d: Data) => Data)) => setS(o => { const d = typeof f === 'function' ? f(o.d) : { ...o.d, ...f }; if (Date.now() - last.current > 700) { past.current = [...past.current.slice(-60), { d: o.d }] } last.current = Date.now(); next.current = []; return { ...o, d } }), [])
  const step = (from: { current: Step[] }, to: { current: Step[] }) => () => {
    const x = from.current.at(-1); if (!x) return
    from.current = from.current.slice(0, -1); to.current = [...to.current, { d: s.d, ...(x.link && { link: { source: s.source, kept: s.kept, files } }) }]; last.current = 0
    setS(o => ({ ...o, d: x.d, ...(x.link && { source: x.link.source, kept: x.link.kept }) })); if (x.link) setFiles(x.link.files); draw(n => n + 1)
  }
  const open = (d: Data, source: Source = {}, k: Kept[] = []) => { past.current = [...past.current, { d: s.d, link: { source: s.source, kept: s.kept, files } }]; next.current = []; last.current = 0; setS({ d: normal(d), source, kept: k }); setFiles([]) }
  return { ...s, set, open, files, setFiles, setKept: (kept: Kept[]) => setS(o => ({ ...o, kept })), undo: step(past, next), redo: step(next, past), canUndo: past.current.length > 0, canRedo: next.current.length > 0, from: (p: Source) => setS(o => ({ ...o, source: { ...o.source, ...p } })), dirty: JSON.stringify(finish(s.d)) !== JSON.stringify(finish(blank())) }
}
export type Draft = ReturnType<typeof useDraft>

export function Editor({ e, saved, reload, vars }: { e: Draft; saved: Stored[]; reload(): void; vars: Any }) {
  const { d, set, source } = e, g = useG(), api = useApi(), copy = useCopy(), blocks = isBlocks(d)
  const [to, setTo] = useState('channel'), [channel, setChannel] = useState<string | null>(null), [thread, setThread] = useState(''), [publish, setPublish] = useState(false), news = g.channels.find(c => c.id === channel)?.type === 5, [hook, setHook] = useState(''), forum = [15, 16].includes(g.channels.find(c => c.id === channel)?.type)
  const bad = problems(d, [...e.files, ...e.kept].map(f => f.name)), ch = g.channels.find(c => c.id === (source.sent?.channel ?? channel))?.name

  // ----- saving, loading, sending -----
  const fresh = async () => !e.dirty || await g.ask(tr('Replace what is in the editor now? You can undo it.'), tr('Replace'))
  const save = async (as: boolean) => {
    const s = !as && source.saved, name = s ? s.name : (await g.form({ title: tr('Save message'), yes: tr('Save'), fields: [{ key: 'name', label: tr('Name'), value: source.saved?.name, max: 100, needed: true }] }))?.name
    if (!name) return
    const r = await api(s ? 'PUT' : 'POST', `/messages${s ? `/${s.id}` : ''}`, { name, data: finish(d) }, e.files.length ? tr('Saved, but without the files') : tr('Saved')); if (r) { e.from({ saved: { id: r.id, name } }); reload() }
  }
  const load = async () => {
    const x = await g.form({ title: tr('Load a message from Discord'), text: tr('Right-click the message in Discord and choose “Copy Message Link”.'), yes: tr('Load'), fields: [{ key: 'link', label: tr('Link of the message'), needed: true, placeholder: 'https://discord.com/channels/…' }, { key: 'hook', label: tr('Address of the webhook'), hint: tr('Only when it was sent through a webhook of your own.') }] })
    if (!x) return
    const l = messageLink(x.link!), w = x.hook!.trim() ? webhookLink(x.hook!) : null
    if (!l || l.guild !== g.id) return g.toast(tr('This is not a link to a message on this server.'), true)
    if (x.hook!.trim() && !w) return g.toast(tr('This is not the address of a webhook.'), true)
    if (!await fresh()) return
    const r = await api('POST', '/messages/load', { channel: l.channel, message: l.message, webhook: w }); if (!r) return
    e.open(r.data, r.own ? { sent: { channel: l.channel, message: l.message, files: r.files.length, ...(w && { webhook: w }) } } : {}, r.own ? r.files : []); g.toast(r.own ? tr('Loaded. You can change this message now.') : tr('Loaded as a template. Only messages sent from here can be changed.'))
  }
  const code = async () => {
    const x = await g.form({ title: tr('Message as code'), text: tr('Copy it for another tool, or paste a message here.'), yes: tr('Apply'), fields: [{ key: 'json', label: 'JSON', area: true, value: JSON.stringify(finish(d), null, 2) }] }); if (!x) return
    try { const v = JSON.parse(x.json!), m = v.messages?.[0]?.data ?? v; if (!m || typeof m !== 'object' || Array.isArray(m)) throw 0; const n = normal(m); if ([...n.embeds, ...n.components].some(y => !y || typeof y !== 'object')) throw 0; set(() => n) } catch { g.toast(tr('This is not a message that can be read.'), true) }
  }
  const turn = async () => { if (await g.ask(blocks ? tr('Change to a normal message? The order of texts, pictures and boxes can be lost. You can undo it.') : tr('Change to a message made of blocks? Texts, pictures and buttons can then stand in any order. You can undo it.'), tr('Change'))) set(blocks ? toClassic : toBlocks) }
  const start = async (make: () => Data) => { if (await fresh()) e.open(make()) }
  const share = async () => { const r = await api('POST', '/messages/share', { data: finish(d) }); if (r) copy(`${location.origin}/messages?server=${g.id}&message=${r.id}`, tr('Link copied. Everyone who may use this panel can open it for 7 days.')) }
  const more = (): Entries => [{ label: tr('Start from a template'), icon: 'folder', sub: TEMPLATES.map(x => ({ label: x.name, run: () => start(x.make) })) }, { label: tr('Save as a new message'), icon: 'copy', run: () => save(true) }, { label: tr('Load from Discord'), icon: 'down', run: load }, { label: tr('Message as code'), icon: 'edit', run: code }, { label: tr('Copy a link to this message'), icon: 'out', run: share }, { label: tr('Copy code'), icon: 'copy', run: () => copy(JSON.stringify(finish(d), null, 2)) }, '-', { label: blocks ? tr('Change to a normal message') : tr('Change to blocks'), icon: 'redo', run: turn }]
  const send = async (again: boolean) => {
    const s = again ? source.sent : null, w = s ? s.webhook : to === 'hook' ? webhookLink(hook) : undefined
    if (!s && to === 'hook' && !w) return g.toast(tr('This is not the address of a webhook.'), true)
    // Discord leaves the files alone as long as nothing is said about them.
    const files = s && (e.files.length || e.kept.length !== s.files) ? [...new Set([...e.kept.map(k => k.id), ...embedded(d, s.channel)])].slice(0, 10) : null
    const r = await api('POST', '/messages/send', { data: finish(d), files: e.files, ...(s ? { channel: s.channel, message: s.message, keep: files } : { channel, thread: forum ? thread : null, publish: to === 'channel' && news && publish }), webhook: w ?? null }, s ? tr('Message updated') : tr('Message sent'))
    if (r?.published === false) g.toast(tr('Sent, but Discord did not publish it to the other servers.'), true)
    if (r) { const have = (r.files as Kept[]).map(k => k.name), used = shown(d) // What an embed shows is missing in the answer and has to go along again next time.
      e.setFiles(e.files.filter(f => used.has(f.name) && !have.includes(f.name))); e.setKept(r.files); e.from({ sent: { channel: r.channel, message: r.message, files: r.files.length, ...(w && { webhook: w }) } }) }
  }
  const pick = async (l: File[]) => { const free = 10 - e.files.length - e.kept.length, big = l.filter(f => f.size > 10 * 1024 * 1024); if (big.length) g.toast(tr('Larger than 10 MB: {0}', big.map(f => f.name).join(', ')), true); const o = await Promise.all(l.filter(f => !big.includes(f)).slice(0, free).map(async f => ({ name: f.name.replace(/[^\w.-]/g, '_'), description: null, data_url: await readFile(f), size: f.size }))); e.setFiles([...e.files.filter(x => !o.some(y => y.name === x.name)), ...o]) }
  const poll = d.poll, allow = d.allowed_mentions?.parse ?? ['users', 'roles', 'everyone'], may = (k: string) => (on: boolean) => set({ allowed_mentions: { ...d.allowed_mentions, parse: on ? [...allow, k] : allow.filter((x: string) => x !== k), ...(k === 'roles' && { roles: undefined }) } })
  const inUse = shown(d), file = (x: Upload, p: Partial<Upload>) => e.setFiles(e.files.map(y => y === x ? { ...y, ...p } : y))
  /** Pictures from the clipboard. Tables and the like bring their text along, which is what is wanted then. */
  const paste = (ev: React.ClipboardEvent) => { if ((ev.target as Element).closest('dialog')) return; const l = [...ev.clipboardData.files]; if (l.length && !ev.clipboardData.types.includes('text/plain')) { ev.preventDefault(); void pick(l) } }
  return <><div className="row edbar"><div className="grow"><b>{source.saved?.name ?? tr('New message')}</b>{source.sent && <span className="small dim"> · <a href={`https://discord.com/channels/${g.id}/${source.sent.channel}/${source.sent.message}`} target="_blank" rel="noreferrer">{tr('from #{0}', ch ?? '?')}</a></span>}</div>
    <Btn disabled={!e.canUndo} title={tr('Undo')} aria-label={tr('Undo')} onClick={e.undo}>↶</Btn><Btn disabled={!e.canRedo} title={tr('Redo')} aria-label={tr('Redo')} onClick={e.redo}>↷</Btn><Btn onClick={async () => { if (await fresh()) e.open(blank()) }}>{tr('New')}</Btn><Do run={() => save(false)}>{tr('Save')}</Do><Btn aria-haspopup="menu" onClick={ev => { const b = ev.currentTarget.getBoundingClientRect(); g.menu({ x: b.right - 260, y: b.bottom + 4, width: 260, items: more() }) }}>{tr('More')} ▾</Btn></div>
    <div className="ed" onPaste={paste}><div>
      <Fields d={d} set={set} files={e.files} kept={e.kept} saved={saved} vars={vars} />
      <Card title={tr('Files')} text={tr('Up to 10 files. They are not saved with the message.')}><FilePick multiple accept="*/*" title={tr('Choose files')} hint={tr('Or drop them here, or paste a picture.')} onFiles={l => void pick(l)} />{e.files.map(x => <div className="msg stack" key={x.name}><div className="row no"><div className="grow"><b>{x.name}</b> <span className="dim small">{Math.ceil(x.size / 1024)} KB</span></div><Btn kind="sm bad" aria-label={tr('Remove {0}', x.name)} onClick={() => e.setFiles(e.files.filter(y => y !== x))}>✕</Btn></div>
        <Text v={x.description ?? ''} set={description => file(x, { description })} maxLength={1024} placeholder={tr('Description for people who cannot see it')} />{!inUse.has(x.name) && !blocks && <Toggle label={tr('Hide it until someone clicks')} v={/^SPOILER_/.test(x.name)} set={on => file(x, { name: on ? `SPOILER_${x.name}` : x.name.replace(/^SPOILER_/, '') })} />}</div>)}{e.kept.length > 0 && <div className="chips" style={{ marginTop: 10 }}>{e.kept.map(x => <span className="chip" key={x.id}>{x.name}<button type="button" aria-label={tr('Remove {0}', x.name)} onClick={() => e.setKept(e.kept.filter(y => y !== x))}>✕</button></span>)}</div>}</Card>
      <Card title={tr('More options')}><div className="stack"><div className="grid2"><F label={tr('Name of the sender')} hint={tr('Empty: the name of the bot.')}><Text v={d.username ?? ''} set={username => set({ username })} maxLength={80} /></F><Picture label={tr('Picture of the sender')} v={d.avatar_url ?? ''} set={avatar_url => set({ avatar_url })} files={[]} /></div>
        <div><Toggle label={tr('Mentioned people are notified')} v={allow.includes('users')} set={may('users')} /><Toggle label={tr('Mentioned roles are notified')} v={allow.includes('roles')} set={may('roles')} />{!allow.includes('roles') && <F group label={tr('Except these roles')}><RoleChips v={d.allowed_mentions?.roles ?? []} set={roles => set({ allowed_mentions: { ...d.allowed_mentions, parse: allow, roles } })} /></F>}<Toggle label={tr('@everyone and @here notify everyone')} v={allow.includes('everyone')} set={may('everyone')} /><Toggle label={tr('Send silently')} hint={tr('Nobody gets a sound or a push message.')} v={!!(d.flags & SILENT)} set={on => set(o => setFlag(o, SILENT, on))} />{!blocks && <Toggle label={tr('Do not show previews of links')} v={!!(d.flags & NO_LINKS)} set={on => set(o => setFlag(o, NO_LINKS, on))} />}{!blocks && <Toggle label={tr('Read aloud')} hint={tr('Discord speaks the text to everyone who has the channel open.')} v={!!d.tts} set={tts => set({ tts })} />}{!blocks && <Toggle label={tr('With a poll')} v={!!poll} set={on => set({ poll: on ? { question: { text: '' }, answers: [{ poll_media: { text: '' } }, { poll_media: { text: '' } }], duration: 24, allow_multiselect: false } : undefined })} />}</div>
        {!blocks && poll && <div className="stack cond"><F label={tr('Question')}><Text v={poll.question?.text ?? ''} set={text => set({ poll: { ...poll, question: { text } } })} maxLength={300} /></F>{poll.answers.map((a: Data, n: number) => <div className="row no" key={n}><EmojiField v={emojiText(a.poll_media?.emoji)} set={x => set({ poll: { ...poll, answers: poll.answers.map((y: Data, k: number) => k === n ? { ...y, poll_media: { ...y.poll_media, emoji: emojiOf(x) } } : y) } })} /><div className="grow"><Text v={a.poll_media?.text ?? ''} set={text => set({ poll: { ...poll, answers: poll.answers.map((x: Data, k: number) => k === n ? { ...x, poll_media: { ...x.poll_media, text } } : x) } })} maxLength={55} placeholder={tr('Answer {0}', n + 1)} /></div><Btn kind="sm bad" aria-label={tr('Remove')} onClick={() => set({ poll: { ...poll, answers: poll.answers.filter((_: Data, k: number) => k !== n) } })}>✕</Btn></div>)}<div className="row"><Btn kind="sm" disabled={poll.answers.length >= 10} onClick={() => set({ poll: { ...poll, answers: [...poll.answers, { poll_media: { text: '' } }] } })}>{tr('Add answer')}</Btn></div><F label={tr('Open for')}><Num unit={tr('hours')} v={poll.duration ?? 24} set={duration => set({ poll: { ...poll, duration } })} min={1} max={768} /></F><Toggle label={tr('Several answers are allowed')} v={!!poll.allow_multiselect} set={allow_multiselect => set({ poll: { ...poll, allow_multiselect } })} /></div>}</div></Card></div>
    <div className="edside"><Card title={tr('Preview')}><Preview d={d} vars={vars} files={e.files} kept={e.kept} channel={ch} /></Card>
      <Card title={tr('Send')}><div className="stack">{bad.length > 0 && (e.dirty || e.files.length > 0) && <div className="note" style={{ margin: 0 }}>{bad.slice(0, 6).map(x => <div key={x}>{x}</div>)}</div>}
        {source.sent && <div className="row"><Do kind="pri" disabled={bad.length > 0} run={() => send(true)}>{tr('Update message')}</Do><Btn onClick={() => { e.from({ sent: null }); e.setKept([]) }}>{tr('Send as a new one instead')}</Btn></div>}
        {!source.sent && <><div className="grid2"><F label={tr('Send with')}><Pick v={to} set={setTo} options={[['channel', tr('The bot')], ['hook', tr('A webhook of your own')]]} /></F>{to === 'channel' ? <F label={tr('Channel')}><ChannelPick none={tr('Please choose')} types={[0, 5, 2, 13, 15, 16]} v={channel} set={setChannel} /></F> : <F label={tr('Address of the webhook')} hint={tr('Is not stored.')}><Text type="password" v={hook} set={setHook} placeholder="https://discord.com/api/webhooks/…" /></F>}{to === 'channel' && forum && <F label={tr('Title of the post')}><Text v={thread} set={setThread} maxLength={100} /></F>}</div>{to === 'channel' && news && <Toggle label={tr('Publish it to servers that follow the channel')} v={publish} set={setPublish} />}<div className="row end"><Do kind="pri" disabled={bad.length > 0 || (to === 'channel' ? !channel || (forum && !thread.trim()) : !hook)} run={() => send(false)}>{tr('Send message')}</Do></div></>}</div></Card>{!e.dirty && !source.saved && !source.sent && !e.files.length && <Card title={tr('Start from a template')}><div className="chips">{TEMPLATES.map(x => <Btn key={x.name} title={x.hint} onClick={() => start(x.make)}>{x.name}</Btn>)}</div></Card>}</div></div></>
}
