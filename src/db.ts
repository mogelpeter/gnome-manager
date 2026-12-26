import { randomBytes } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { time } from './config.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings(guild TEXT, module TEXT, json TEXT NOT NULL, PRIMARY KEY(guild,module));
CREATE TABLE IF NOT EXISTS docs(kind TEXT, id TEXT, guild TEXT NOT NULL, json TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(kind,id));
CREATE INDEX IF NOT EXISTS docs_guild ON docs(guild,kind);
CREATE TABLE IF NOT EXISTS cases(id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT NOT NULL, user TEXT NOT NULL, user_name TEXT NOT NULL, mod TEXT NOT NULL, type TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER, active INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS cases_user ON cases(guild,user);
CREATE TABLE IF NOT EXISTS levels(guild TEXT, user TEXT, xp INTEGER NOT NULL DEFAULT 0, messages INTEGER NOT NULL DEFAULT 0, voice INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(guild,user));
CREATE TABLE IF NOT EXISTS stats(guild TEXT, day TEXT, key TEXT, value INTEGER NOT NULL, PRIMARY KEY(guild,day,key));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, guild TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, guild TEXT NOT NULL, channel TEXT NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL, content TEXT NOT NULL, files TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_at ON messages(guild,at);
CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel);
CREATE INDEX IF NOT EXISTS files_owner ON files(owner);
CREATE TABLE IF NOT EXISTS entries(giveaway TEXT, user TEXT, at INTEGER NOT NULL, PRIMARY KEY(giveaway,user));
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user TEXT NOT NULL, name TEXT NOT NULL, avatar TEXT, created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS votes(item TEXT, user TEXT, value INTEGER NOT NULL, PRIMARY KEY(item,user));
`
/** Added to `events` later. Old databases get them on the next start. */
const EVENT_COLUMNS = { type: 'TEXT', user: 'TEXT', channel: 'TEXT', data: 'TEXT' }

/** Everything module-specific that is a small JSON document lives in `docs`, keyed by kind + id. */
export class Db {
  readonly sql: DatabaseSync
  constructor(path: string) {
    this.sql = new DatabaseSync(path)
    this.sql.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;')
    this.sql.exec(SCHEMA)
    const have = new Set(this.all<{ name: string }>('PRAGMA table_info(events)').map(c => c.name))
    for (const [name, type] of Object.entries(EVENT_COLUMNS)) if (!have.has(name)) this.sql.exec(`ALTER TABLE events ADD COLUMN ${name} ${type}`)
    this.sql.exec('CREATE INDEX IF NOT EXISTS events_guild ON events(guild,id)')
  }
  all<T>(q: string, ...a: SQLInputValue[]) { return this.sql.prepare(q).all(...a) as T[] }
  get<T>(q: string, ...a: SQLInputValue[]) { return this.sql.prepare(q).get(...a) as T | undefined }
  run(q: string, ...a: SQLInputValue[]) { return this.sql.prepare(q).run(...a) }

  put(kind: string, id: string, guild: string, value: unknown) {
    this.run('INSERT INTO docs VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET guild=excluded.guild,json=excluded.json,updated=excluded.updated', kind, id, guild, JSON.stringify(value), Date.now())
  }
  /** Changes some fields of a document. Does nothing when it was deleted in the meantime. */
  patch(kind: string, id: string, fields: object) {
    const r = this.get<{ json: string; guild: string }>('SELECT json,guild FROM docs WHERE kind=? AND id=?', kind, id)
    if (r) this.put(kind, id, r.guild, { ...JSON.parse(r.json), ...fields })
    return !!r
  }
  doc<T>(kind: string, id: string): T | undefined {
    const r = this.get<{ json: string }>('SELECT json FROM docs WHERE kind=? AND id=?', kind, id)
    return r && (JSON.parse(r.json) as T)
  }
  list<T>(kind: string, guild: string): (T & { id: string })[] {
    return this.all<{ id: string; json: string }>('SELECT id,json FROM docs WHERE kind=? AND guild=? ORDER BY updated DESC, rowid DESC', kind, guild).map(r => ({ ...(JSON.parse(r.json) as T), id: r.id }))
  }
  del(kind: string, id: string) { return this.run('DELETE FROM docs WHERE kind=? AND id=?', kind, id).changes > 0 }

  stat(guild: string, key: string, add = 1) {
    this.run('INSERT INTO stats VALUES(?,?,?,?) ON CONFLICT(guild,day,key) DO UPDATE SET value=value+excluded.value', guild, today(), key, add)
  }
  statSet(guild: string, key: string, value: number) {
    this.run('INSERT INTO stats VALUES(?,?,?,?) ON CONFLICT(guild,day,key) DO UPDATE SET value=excluded.value', guild, today(), key, value)
  }
  event(guild: string, kind: string, text: string, o: { type?: string; user?: string | null; channel?: string | null; data?: unknown } = {}) {
    this.run('INSERT INTO events(guild,at,kind,text,type,user,channel,data) VALUES(?,?,?,?,?,?,?,?)', guild, Date.now(), kind, text, o.type ?? null, o.user ?? null, o.channel ?? null, o.data ? JSON.stringify(o.data) : null)
    this.run('DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - 100000')
  }
}

export const today = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: time.zone }).format(d)
export const newId = () => Date.now().toString(36) + randomBytes(6).toString('hex')
