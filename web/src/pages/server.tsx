import { useEffect, useState } from 'react'
import { type Any, Btn, Card, ChannelPick, Do, F, FilePick, Head, Pick, readFile, Sheet, Text, useApi, useG, useLoad } from '../lib.tsx'
import { readZip } from '../zip.ts'
import { Face, useCopy, useCopyId, useMenu } from '../menu.tsx'
import { tr } from '../i18n.ts'
export function Server() {
  const [d, load] = useLoad('/server'), api = useApi(), [v, setV] = useState<Any>(null), set = (p: Any) => setV((x: Any) => ({ ...x, ...p }))
  useEffect(() => { if (d) setV(d) }, [d])
  if (!v || !d) return <Head title={tr('Settings')} />
  const diff = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== d[k])), n = (k: string) => (x: string) => set({ [k]: Number(x) }), icon = v.icon ?? d.iconUrl
  return <><Head title={tr('Settings')} text={tr('Basic settings of your Discord server.')} />
    <Sheet title={tr('General')}><F label={tr('Server name')}><Text v={v.name} set={name => set({ name })} maxLength={100} /></F><F group label={tr('Server icon')}><FilePick title={v.icon ? tr('New icon chosen') : tr('Choose a picture')} hint={tr('Click or drop it here')} onFiles={async ([f]) => set({ icon: await readFile(f!) })}>{icon && <img src={icon} alt="" />}</FilePick></F><F label={tr('System messages')} hint={tr('Joins and boosts are announced here.')}><ChannelPick types={[0]} v={v.systemChannel} set={systemChannel => set({ systemChannel })} /></F><F label={tr('Notifications')} hint={tr('Default for new members.')}><Pick v={v.notifications} set={n('notifications')} options={[[0, tr('All messages')], [1, tr('Only mentions')]]} /></F></Sheet>
    <Sheet title={tr('Safety')}><F label={tr('Verification level')} hint={tr('What Discord asks for before someone may write.')}><Pick v={v.verification} set={n('verification')} options={[[0, tr('None')], [1, tr('Verified email')], [2, tr('Account older than 5 minutes')], [3, tr('Member for 10 minutes')], [4, tr('Verified phone number')]]} /></F><F label={tr('Scan images')}><Pick v={v.filter} set={n('filter')} options={[[0, tr('Never')], [1, tr('Members without a role')], [2, tr('Everyone')]]} /></F></Sheet>
    <Sheet title={tr('Inactive in voice chat')}><F label={tr('AFK channel')}><ChannelPick types={[2]} v={v.afkChannel} set={afkChannel => set({ afkChannel })} /></F><F label={tr('Move after')}><Pick v={v.afkTimeout} set={n('afkTimeout')} options={[[60, 1], [300, 5], [900, 15], [1800, 30], [3600, 60]].map(([k, n]) => [k!, tr('1 minute||{0} minutes', n!)] as [number, string])} /></F></Sheet>
    {Object.keys(diff).length > 0 && <div className="bar"><span className="grow">{tr('You have unsaved changes.')}</span><Btn onClick={() => setV(d)}>{tr('Discard')}</Btn><Do kind="pri" run={async () => { if (await api('PATCH', '/server', diff, tr('Saved'))) load() }}>{tr('Save')}</Do></div>}</>
}
type Item = { key: number; name: string; image: string; error?: string }
const LIMIT = 256 * 1024
let count = 0
/** Discord takes 256 KB at most. Still pictures are scaled down to the size it shows them in. */
async function prepare(f: File): Promise<Item> {
  const name = f.name.replace(/\.\w+$/, '').replace(/\W/g, '_').slice(0, 32).padEnd(2, '_'), item = { key: ++count, name }
  if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return { ...item, image: '', error: tr('Not a PNG, JPG, GIF or WebP') }
  if (f.size <= LIMIT) return { ...item, image: await readFile(f) }
  if (f.type === 'image/gif') return { ...item, image: '', error: tr('Animated, but larger than 256 KB') }
  try {
    const b = await createImageBitmap(f), k = Math.min(1, 128 / Math.max(b.width, b.height)), c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k)); c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
    return { ...item, image: c.toDataURL('image/png') }
  } catch { return { ...item, image: '', error: tr('The picture cannot be read') } }
}
export function Emojis() {
  const [d, load] = useLoad<Any[]>('/emojis'), api = useApi(), g = useG(), [q, setQ] = useState<Item[]>([]), [at, setAt] = useState('')
  const add = async (files: File[]) => {
    try {
      const flat = (await Promise.all(files.map(f => /\.zip$/i.test(f.name) ? readZip(f) : [f]))).flat()
      if (!flat.length) return g.toast(tr('There are no pictures in it.'), true)
      const l = await Promise.all(flat.map(prepare)); setQ(o => [...o, ...l])
    } catch (e) { g.toast((e as Error).message, true) }
  }
  const ready = q.filter(x => x.image), up = (key: number, p: Partial<Item>) => setQ(o => o.map(x => x.key === key ? { ...x, ...p } : x))
  const send = async () => {
    let ok = 0
    for (const [n, x] of ready.entries()) {
      setAt(tr('Uploading {0} of {1} …', n + 1, ready.length))
      if (await api('POST', '/emojis', { name: x.name, image: x.image })) { ok++; setQ(o => o.filter(y => y.key !== x.key)) } else { up(x.key, { error: tr('Not uploaded') }); break }
    }
    setAt(''); if (ok) { if (ok === ready.length) g.toast(tr('Emoji uploaded||{0} emojis uploaded', ok)); load() }
  }
  return <><Head title={tr('Emojis')} text={d ? tr('1 custom emoji on this server.||{0} custom emojis on this server.', d.length) : undefined}>{!!d?.length && <a className="btn" href={`/p/g/${g.id}/emojis.zip`} download>{tr('Download all')}</a>}</Head>
    <Card title={tr('Upload')}><FilePick multiple accept="image/png,image/jpeg,image/gif,image/webp,.zip" title={tr('Choose pictures or a zip')} hint={tr('Or drop them here. PNG, JPG, GIF or WebP. Large pictures are scaled down.')} onFiles={add} />
      {q.length > 0 && <><div className="emos" style={{ marginTop: 14 }}>{q.map(x => <div className="emo" key={x.key}>{x.image ? <img src={x.image} alt="" /> : <span className="none">?</span>}<div className="grow"><Text v={x.name} set={n => up(x.key, { name: n.replace(/\W/g, '_') })} maxLength={32} />{x.error && <small className="err">{x.error}</small>}</div><Btn kind="sm" aria-label={tr('Remove {0}', x.name)} disabled={!!at} onClick={() => setQ(o => o.filter(y => y.key !== x.key))}>✕</Btn></div>)}</div>
        <div className="row end" style={{ marginTop: 14 }}><span className="grow dim" role="status">{at}</span><Btn disabled={!!at} onClick={() => setQ([])}>{tr('Clear')}</Btn><Do kind="pri" disabled={!ready.length || ready.some(x => x.name.length < 2)} run={send}>{tr('Upload 1 emoji||Upload {0} emojis', ready.length)}</Do></div></>}</Card>
    <Card title={tr('On this server')}>{d?.length ? <div className="emos">{d.map(e => <Row key={e.id} e={e} file={`/p/g/${g.id}/emojis/${e.id}/file`} save={async name => { if (await api('PATCH', `/emojis/${e.id}`, { name }, tr('Renamed'))) load() }} del={async () => { if (await g.ask(tr('Delete the emoji :{0}:?', e.name)) && await api('DELETE', `/emojis/${e.id}`, undefined, tr('Deleted'))) load() }} />)}</div> : <p className="empty">{tr('No custom emojis yet. Upload the first one above.')}</p>}</Card></>
}
function Row({ e, file, save, del }: { e: Any; file: string; save(n: string): Promise<void>; del(): Promise<void> }) {
  const [n, setN] = useState(e.name), g = useG(), menu = useMenu(), copy = useCopy(), id = useCopyId()
  return <div className="emo" {...menu(() => [
    { label: tr('Rename'), icon: 'edit', run: async () => { const v = await g.form({ title: tr('Rename “{0}”', e.name), yes: tr('Rename'), fields: [{ key: 'name', label: tr('Name'), hint: tr('Letters, numbers and _'), value: e.name, max: 32, needed: true }] }), x = v?.name!.replace(/\W/g, '_'); if (x && x !== e.name) { await save(x); setN(x) } } },
    { label: tr('Download'), icon: 'down', href: file, download: true }, '-', { label: tr('Copy for messages'), icon: 'copy', run: () => copy(`<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`) }, id(e.id), '-', { label: tr('Delete'), icon: 'trash', bad: true, run: del }], <Face img={e.url} name={e.name} />)}><img src={e.url} alt="" /><div className="grow"><Text v={n} set={x => setN(x.replace(/\W/g, '_'))} maxLength={32} /></div>{n !== e.name ? <Do kind="sm pri" disabled={n.length < 2} run={() => save(n)}>{tr('Rename')}</Do> : <><a className="btn sm" href={file} download title={tr('Download')} aria-label={tr('Download {0}', e.name)}>↓</a><Btn kind="sm bad" title={tr('Delete')} aria-label={tr('Delete {0}', e.name)} onClick={del}>✕</Btn></>}</div>
}
