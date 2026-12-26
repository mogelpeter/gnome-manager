/** An error for the log. Errors of discord.js carry the address and the body of the request, and addresses of webhooks and interactions contain a key. */
export function trouble(e: unknown): string {
  if (!(e instanceof Error)) return typeof e === 'string' ? e : 'unknown error'
  const { code, status, cause } = e as { code?: unknown; status?: unknown; cause?: unknown }
  return `${e.stack ?? e.message}${code !== undefined ? ` (code ${code})` : ''}${status !== undefined ? ` (status ${status})` : ''}${cause instanceof Error ? `\n  because of ${trouble(cause)}` : ''}`
}
