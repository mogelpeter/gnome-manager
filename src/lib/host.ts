import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { networkInterfaces } from 'node:os'

export type Proxy = 'apache' | 'httpd' | 'nginx' | 'caddy' | 'other'
const NAMES: [RegExp, Proxy][] = [[/apache|httpd/i, 'apache'], [/nginx|openresty/i, 'nginx'], [/caddy/i, 'caddy'], [/traefik|haproxy|envoy|litespeed|iis/i, 'other']]
const MODS = ['proxy', 'proxy_http', 'ssl', 'headers']
/** Red Hat and Debian call the same server differently and keep its settings elsewhere. */
export const kind = (s: string, has = existsSync): Proxy | null => { const k = NAMES.find(([r]) => r.test(s))?.[1] ?? null; return k === 'apache' && has('/etc/httpd') && !has('/etc/apache2') ? 'httpd' : k }
/** Some sandboxes do not let programs ask for this. */
const interfaces = () => { try { return Object.values(networkInterfaces()).flat() } catch { return [] } }
const FOLDERS: [string, Proxy][] = [['/etc/apache2', 'apache'], ['/etc/httpd', 'httpd'], ['/etc/nginx', 'nginx'], ['/etc/caddy', 'caddy'], ['/etc/traefik', 'other'], ['/etc/haproxy', 'other']]

/** Which web server answers on port 80 of this computer. */
const answering = () => new Promise<string | null>(done => {
  const r = request({ host: '127.0.0.1', port: 80, method: 'HEAD', path: '/', timeout: 1500 }, res => { res.resume(); done(String(res.headers.server ?? 'unknown').slice(0, 80)) })
  r.on('error', () => done(null)); r.on('timeout', () => { r.destroy(); done(null) }); r.end()
})
const processes = () => { try { return readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(p => { try { return readFileSync(`/proc/${p}/comm`, 'utf8').trim() } catch { return '' } }) } catch { return [] } }

/** Looks at this computer without changing anything. `headers` are those of the request, they show a proxy in front. */
export async function detect(headers: Record<string, unknown>) {
  const answer = await answering(), running = processes().map(p => (/^(apache2|httpd|nginx|caddy|traefik|haproxy)$/.test(p) ? kind(p) : null)).find(Boolean) ?? null
  const installed = [...new Set(FOLDERS.filter(([p]) => existsSync(p)).map(([, k]) => k))]
  const mods = MODS.filter(m => !existsSync(`/etc/apache2/mods-enabled/${m}.load`))
  return {
    /** Best guess first: what answers, what runs, what is installed. */
    proxy: (answer && kind(answer)) || running || installed[0] || null, answer, running: !!running || !!answer, installed,
    forwarded: !!(headers['x-forwarded-for'] || headers.forwarded || headers['x-forwarded-proto']),
    docker: existsSync('/.dockerenv'), windows: process.platform === 'win32', mods,
    addresses: interfaces().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a!.address),
  }
}
export type Found = Awaited<ReturnType<typeof detect>>

/** Text for the web server's own settings. The bot has no rights to change them itself, and should not. `name` is a checked host name, `f` what is known about its computer. */
export function proxyConfig(proxy: Proxy, name: string, target: string, f: Pick<Found, 'windows' | 'docker' | 'mods'> | null): { file: string; text: string; commands: string[] } {
  if (proxy === 'apache' || proxy === 'httpd') {
    const text = `<VirtualHost *:80>\n    ServerName ${name}\n    ProxyPreserveHost On\n    ProxyRequests Off\n    ProxyPass / http://${target}/ flushpackets=on\n    ProxyPassReverse / http://${target}/\n</VirtualHost>\n`, cert = `sudo certbot --apache --redirect -d ${name}`
    if (f?.windows) return { file: '', text, commands: [] }
    if (proxy === 'httpd') return { file: `/etc/httpd/conf.d/${name}.conf`, text, commands: ['sudo apachectl configtest && sudo systemctl restart httpd', cert] }
    const mods = f && !f.docker ? f.mods : MODS
    return { file: `/etc/apache2/sites-available/${name}.conf`, text, commands: [...(mods.length ? [`sudo a2enmod ${mods.join(' ')}`] : []), `sudo a2ensite ${name}`, 'sudo apachectl configtest && sudo systemctl restart apache2', cert] }
  }
  if (proxy === 'nginx') return { file: `/etc/nginx/conf.d/${name}.conf`, text: `server {\n    listen 80;\n    server_name ${name};\n    client_max_body_size 60m;\n    location / {\n        proxy_pass http://${target};\n        proxy_http_version 1.1;\n        proxy_set_header Host $host;\n        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n        proxy_set_header X-Forwarded-Proto $scheme;\n        proxy_buffering off;\n    }\n}\n`, commands: ['sudo nginx -t && sudo systemctl reload nginx', `sudo certbot --nginx --redirect -d ${name}`] }
  if (proxy === 'caddy') return { file: '/etc/caddy/Caddyfile', text: `${name} {\n    reverse_proxy ${target}\n}\n`, commands: ['sudo systemctl reload caddy'] }
  return { file: '', text: `Address:  https://${name}\nTarget:   http://${target}\nPass on:  Host, X-Forwarded-For`, commands: [] }
}
