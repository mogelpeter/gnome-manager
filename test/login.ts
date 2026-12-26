// A finished setup at home, where nobody logs in, and one on the internet, for tests and the preview. Not part of the bot.
import { Auth } from '../src/api/auth.ts'
import { type ApiOptions, buildApi } from '../src/api/server.ts'
import { type Config, ConfigStore } from '../src/config.ts'
import type { Ctx } from '../src/ctx.ts'
import { ANNA, OWNER } from './fake.ts'
export const READY: Config = { app: OWNER, secret: 'client-secret-0123456789', mode: 'local', url: 'http://localhost:8099', proxies: [], zone: 'Europe/Berlin', users: [{ id: OWNER, name: 'chef', owner: true }, { id: ANNA, name: 'anna', owner: false }] }
/** The same bot on the internet: this is where people log in. */
export const PUBLIC: Config = { ...READY, mode: 'public', url: 'https://bot.example.com', proxies: ['127.0.0.1'] }
export function readyAuth(ctx: Ctx, c: Config = READY, http?: typeof fetch) { const conf = new ConfigStore(null, 'x.y.z'); conf.data = { ...c }; conf.offerPublic = true; return new Auth(ctx.db, conf, http) }
export async function loggedIn(ctx: Ctx, o: Omit<ApiOptions, 'server'>) {
  return buildApi(ctx, readyAuth(ctx), o)
}
