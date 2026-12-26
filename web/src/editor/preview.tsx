import { Fragment, type ReactNode } from 'react'
import { type Any, Emoji, hex, useG } from '../lib.tsx'
import { lang, tr } from '../i18n.ts'
import { type Data, emojiText, fromAnsi, type Ink, isBlocks, type Kept, onlyEmojis, T, type Upload } from './model.ts'

// ---------- the formatting of Discord ----------
interface Names { channel(id: string): string; role(id: string): { name: string; color: number } | null }
const INLINE = /\\([^\w\s])|(`{1,2})([^`]+?)\2|\*\*\*([^]+?)\*\*\*|\*\*([^]+?)\*\*|__([^]+?)__|\*(?!\s)([^*]+?)\*|(?<!\w)_([^_]+?)_(?!\w)|~~([^]+?)~~|\|\|([^]+?)\|\||\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|<(https?:\/\/[^\s>]+)>|(https?:\/\/[^\s<)]+)|<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|<t:(-?\d+)(?::([tTdDfFR]))?>|<(a?):(\w+):(\d+)>|(@everyone|@here)|\uE000([^\uE000]*)\uE000/g
const STYLE: Record<string, Intl.DateTimeFormatOptions> = { t: { timeStyle: 'short' }, T: { timeStyle: 'medium' }, d: { dateStyle: 'short' }, D: { dateStyle: 'long' }, f: { dateStyle: 'long', timeStyle: 'short' }, F: { dateStyle: 'full', timeStyle: 'short' } }
function stamp(s: number, style = 'f') {
  if (style === 'R') { const d = s - Date.now() / 1000, a = Math.abs(d), [n, u] = a < 60 ? [1, 'second'] : a < 3600 ? [60, 'minute'] : a < 86400 ? [3600, 'hour'] : a < 2.6e6 ? [86400, 'day'] : a < 3.15e7 ? [2.63e6, 'month'] : [3.156e7, 'year']; return new Intl.RelativeTimeFormat(lang.locale, { numeric: 'auto' }).format(Math.round(d / (n as number)), u as Intl.RelativeTimeFormatUnit) }
  const d = new Date(s * 1000); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat(lang.locale, STYLE[style]).format(d) : tr('Invalid date')
}
/** Names of people that came up in suggestions. */
export const PEOPLE = new Map<string, string>()
function inline(s: string, n: Names, depth = 0): ReactNode[] {
  if (depth > 8) return [s]
  const out: ReactNode[] = [], sub = (x: string) => inline(x, n, depth + 1), link = (u: string, t: ReactNode) => <a href={u} target="_blank" rel="noreferrer">{t}</a>; let at = 0
  for (const m of s.matchAll(INLINE)) {
    if (m.index > at) out.push(s.slice(at, m.index))
    at = m.index + m[0].length
    const [all, esc, , code, bi, b, u, i, i2, st, sp, lt, lu, au, url, user, role, ch, ts, tf, an, en, eid, every, who] = m
    out.push(esc ?? (code ? <code>{code}</code> : bi ? <b><i>{sub(bi)}</i></b> : b ? <b>{sub(b)}</b> : u ? <u>{sub(u)}</u> : (i ?? i2) ? <i>{sub((i ?? i2)!)}</i> : st ? <s>{sub(st)}</s> : sp ? <span className="sp" tabIndex={0}>{sub(sp)}</span> : lt ? link(lu!, sub(lt)) : (au ?? url) ? link((au ?? url)!, au ?? url)
      : user ? <span className="at">@{PEOPLE.get(user) ?? user}</span> : role ? (() => { const r = n.role(role); return <span className="at" style={r?.color ? { color: hex(r.color) } : undefined}>@{r?.name ?? tr('Deleted role')}</span> })() : ch ? <span className="at">#{n.channel(ch)}</span> : ts ? <span className="ts">{stamp(Number(ts), tf)}</span> : eid ? <Emoji v={`<${an}:${en}:${eid}>`} /> : every ? <span className="at">{every}</span> : who !== undefined ? <span className="at">{who}</span> : all))
  }
  if (at < s.length) out.push(s.slice(at))
  return out.map((x, k) => <Fragment key={k}>{x}</Fragment>)
}
const INK = ['#4f545c', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#ffffff'], PAPER = ['#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3']
function painted(s: string): ReactNode[] {
  const { text, ink } = fromAnsi(s), out: { t: string; i: Ink }[] = []
  for (let n = 0; n < text.length; n++) { const i = ink[n]!, l = out.at(-1); if (l && l.i === i) l.t += text[n]; else out.push({ t: text[n]!, i }) }
  return out.map((x, k) => <span key={k} style={{ color: x.i.f ? INK[x.i.f - 30] : undefined, background: x.i.b ? PAPER[x.i.b - 40] : undefined, fontWeight: x.i.bold ? 700 : undefined, textDecoration: x.i.line ? 'underline' : undefined }}>{x.t}</span>)
}
/** Text the way Discord shows it. Builds elements and never HTML, so nothing in it can become code. */
export function Marked({ t }: { t: string }) {
  const g = useG(), n: Names = { channel: id => g.channels.find(c => c.id === id)?.name ?? tr('deleted'), role: id => g.roles.find(r => r.id === id) ?? null }, out: ReactNode[] = []
  let plain: string[] = []; const flush = () => { if (plain.length) { out.push(<span>{inline(plain.join('\n'), n)}{'\n'}</span>); plain = [] } }
  for (const [k, part] of t.split(/```([^]*?)```/).entries()) {
    if (k % 2 && /^ansi\n/.test(part)) { flush(); out.push(<pre>{painted(part.slice(5).replace(/\n$/, ''))}</pre>); continue }
    if (k % 2) { flush(); out.push(<pre>{part.replace(/^[\w+-]+\n/, '').replace(/^\n|\n$/g, '')}</pre>); continue }
    const lines = (k ? part.replace(/^\n/, '') : part).split('\n')
    if (k && lines.at(-1) === '' && lines.length > 1) lines.pop()
    for (let x = 0; x < lines.length; x++) {
      const l = lines[x]!; let m: RegExpExecArray | null
      if (l.startsWith('>>> ')) { flush(); out.push(<blockquote>{inline([l.slice(4), ...lines.slice(x + 1)].join('\n'), n)}</blockquote>); break }
      if (l.startsWith('> ')) { flush(); const q = [l.slice(2)]; while (lines[x + 1]?.startsWith('> ')) q.push(lines[++x]!.slice(2)); out.push(<blockquote>{inline(q.join('\n'), n)}</blockquote>) }
      else if ((m = /^(#{1,3}) +(.+)$/.exec(l))) { flush(); out.push(<strong className={`h${m[1]!.length}`}>{inline(m[2]!, n)}</strong>) }
      else if ((m = /^-# +(.+)$/.exec(l))) { flush(); out.push(<small className="sub">{inline(m[1]!, n)}</small>) }
      else if ((m = /^( *)([-*]|\d+\.) +(.+)$/.exec(l))) { flush(); out.push(<span className="li" style={{ marginLeft: m[1]!.length * 8 }}><i>{/\d/.test(m[2]!) ? m[2] : '•'}</i><span>{inline(m[3]!, n)}</span></span>) }
      else plain.push(l)
    }
  }
  flush()
  return <div className="md">{out.map((x, k) => <Fragment key={k}>{x}</Fragment>)}</div>
}

// ---------- the message ----------
const COLOR: Record<number, string> = { 1: '#5865f2', 2: '#4e5058', 3: '#248046', 4: '#da373c', 5: '#4e5058' }
const LOOK = 'https://cdn.discordapp.com/embed/avatars/0.png'
/** Placeholders with their values. Whoever presses a button later is shown as a made-up member. */
const SAMPLE: Record<string, string> = { 'user.name': 'Anna', 'user.username': 'anna', 'user.mention': '\uE000@Anna\uE000', 'user.id': '123456789012345678', 'user.avatar_url': LOOK }
export function Preview({ d, vars, files, kept, channel }: { d: Data; vars: Record<string, Any>; files: Upload[]; kept: Kept[]; channel?: string }) {
  const f = (s: unknown) => String(s ?? '').replace(/\{([a-z_]+(?:\.[a-z_]+)*)\}/g, (m, k: string) => String(k === 'channel.name' || k === 'channel.mention' ? (channel ? (k === 'channel.name' ? channel : `\uE000#${channel}\uE000`) : m) : SAMPLE[k] ?? (/^server\./.test(k) ? vars[k] : undefined) ?? m))
  const plain = (s: unknown) => f(s).replaceAll('\uE000', ''), src = (u: unknown) => { const s = plain(u), at = /^attachment:\/\/(.+)$/.exec(s)?.[1]; return at ? (files.find(x => x.name === at)?.data_url ?? kept.find(x => x.name === at)?.url) : /^https?:\/\//.test(s) ? s : undefined }
  const Pic = ({ u, cls, alt = '' }: { u: unknown; cls?: string; alt?: string }) => { const s = src(u); return s ? <img key={s} className={cls} src={s} alt={alt} onError={e => { e.currentTarget.style.visibility = 'hidden' }} /> : null }
  const link = (c: Data, t: ReactNode) => <span className="db" style={{ background: COLOR[c.style] ?? COLOR[1], opacity: c.disabled ? 0.5 : 1 }}>{c.emoji && <Emoji v={emojiText(c.emoji)} />}{t}{c.style === 5 && ' ↗'}</span>
  const part = (c: Data, k: number): ReactNode => {
    const kids = (c.components ?? []).map(part)
    switch (c.type) {
      case T.row: return <div className="bs" key={k}>{kids}</div>
      case T.button: return <Fragment key={k}>{link(c, plain(c.label))}</Fragment>
      case T.select: case T.users: case T.roles: case T.both: case T.channels: return <div className="dsel" key={k} style={{ opacity: c.disabled ? 0.5 : 1 }}>{(c.options ?? []).filter((o: Data) => o.default).map((o: Data) => plain(o.label)).join(', ') || plain(c.placeholder) || 'Make a selection'} <span>▾</span></div>
      case T.more: return <details className="dots3" key={k}><summary className="db" style={{ background: COLOR[2] }}>⋯</summary><div>{(c.groups ?? []).map((x: Data, n: number) => <div key={n}>{x.label && <small>{plain(x.label)}</small>}{(x.components ?? []).map((y: Data, z: number) => <div key={z} style={{ color: y.style === 2 ? '#fa777c' : undefined, opacity: y.disabled ? 0.5 : 1 }}>{y.emoji && <Emoji v={emojiText(y.emoji)} />} {plain(y.label)}{y.style === 3 && ' ↗'}{y.description && <small>{plain(y.description)}</small>}</div>)}</div>)}</div></details>
      case T.folds: return <div className="dfold" key={k}>{(c.items ?? []).map((x: Data, n: number) => <details key={`${n}${!!x.expanded}`} open={!!x.expanded}><summary><b>{plain(x.label)}</b>{x.description && <small>{plain(x.description)}</small>}</summary><div>{(x.components ?? []).map(part)}</div></details>)}</div>
      case T.text: return <Marked key={k} t={f(c.content)} />
      case T.section: return <div className="dsec" key={k}><div>{kids}</div>{c.accessory && (c.accessory.type === T.thumbnail ? <Pic u={c.accessory.media?.url} alt={c.accessory.description ?? ''} cls={`dth s${c.accessory.size ?? 0}${c.accessory.spoiler ? ' blur' : ''}`} /> : part(c.accessory, 0))}</div>
      case T.gallery: return <div className={`dgal n${Math.min(3, c.items?.length ?? 0)}`} key={k}>{(c.items ?? []).map((x: Data, n: number) => <Pic key={n} u={x.media?.url} alt={x.description ?? ''} cls={x.spoiler ? 'blur' : ''} />)}</div>
      case T.file: return <div className={c.spoiler ? 'file blur' : 'file'} key={k}>📄 {/^attachment:\/\/(.+)$/.exec(c.file?.url ?? '')?.[1] ?? c.name ?? '…'}</div>
      case T.line: return <hr key={k} className={c.divider === false ? 'none' : ''} style={{ margin: c.spacing === 2 ? '16px 0' : '8px 0' }} />
      case T.container: return <div className={c.spoiler ? 'e box blur' : 'e box'} key={k} style={{ borderColor: c.accent_color ? hex(c.accent_color) : 'transparent' }}>{kids}</div>
      default: return <div className="dim small" key={k}>{tr('Part without a preview')}</div>
    }
  }
  const show = (e: Data, k: number) => <div className="e em" key={k} style={{ borderColor: e.color ? hex(e.color) : '#1e1f22' }}><div className="emb">
    {e.author?.name && <div className="au"><Pic u={e.author.icon_url} />{plain(e.author.name)}</div>}{e.title && <strong className={e.url ? 'lk' : ''}><Marked t={f(e.title)} /></strong>}{e.description && <Marked t={f(e.description)} />}
    {!!e.fields?.length && <div className="fs">{e.fields.map((x: Data, n: number) => <div key={n} className={x.inline ? '' : 'all'}><b><Marked t={f(x.name)} /></b><Marked t={f(x.value)} /></div>)}</div>}</div>
    <Pic u={e.thumbnail?.url} cls="dth" /><Pic u={e.image?.url} cls="im" />
    {(e.footer?.text || e.timestamp || e.timestamp_now) && <div className="fo">{e.footer?.text && <><Pic u={e.footer.icon_url} />{plain(e.footer.text)}</>}{(e.timestamp || e.timestamp_now) && `${e.footer?.text ? ' • ' : ''}${stamp((e.timestamp_now ? Date.now() : Date.parse(e.timestamp)) / 1000)}`}</div>}</div>
  const all = [...kept.map(x => ({ name: x.name, url: x.url })), ...files.map(x => ({ name: x.name, url: x.data_url }))], used = JSON.stringify([d.embeds, d.components])
  return <div className="preview dmsg"><img className="dav" src={src(d.avatar_url) ?? vars.avatar ?? LOOK} alt="" /><div className="dbody"><div className="who"><b>{plain(d.username) || vars.bot}</b><span className="dapp">APP</span><small>{new Date().toLocaleTimeString(lang.locale, { timeStyle: 'short' })}</small></div>
    {!isBlocks(d) && <>{d.content && <div className={onlyEmojis(f(d.content)) ? 'jumbo' : undefined}><Marked t={f(d.content)} /></div>}{all.filter(x => !used.includes(`attachment://${x.name}`)).map((x, n) => /\.(png|jpe?g|gif|webp)$/i.test(x.name) ? <img className={/^SPOILER_/.test(x.name) ? 'im blur' : 'im'} key={n} src={x.url} alt={x.name} /> : <div className="file" key={n}>📄 {x.name}</div>)}{d.embeds.map(show)}
      {d.poll?.question?.text && <div className="e em"><div className="emb"><strong>{plain(d.poll.question.text)}</strong>{d.poll.answers.map((a: Data, n: number) => a.poll_media?.text && <div className="opt" key={n}>{a.poll_media.emoji && <><Emoji v={emojiText(a.poll_media.emoji)} /> </>}{plain(a.poll_media.text)}</div>)}</div></div>}</>}
    {d.components.map(part)}</div></div>
}
