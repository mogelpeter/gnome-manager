import { readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { Module } from '../src/ctx.ts'

/** Discord refuses the whole list when one command breaks a rule, and then the bot does not start. */
it('Discord accepts every command', async () => {
  const names: string[] = []
  const check = (o: any, path: string) => {
    expect(o.name, path).toMatch(/^[-_\p{Ll}\p{N}]{1,32}$/u); expect(o.description.length, path).toBeGreaterThan(0); expect(o.description.length, path).toBeLessThanOrEqual(100)
    const l = o.options ?? []; expect(l.length, path).toBeLessThanOrEqual(25); expect(new Set(l.map((x: any) => x.name)).size, path).toBe(l.length)
    expect(l.findIndex((x: any) => x.required) > -1 && l.findIndex((x: any) => x.type > 2 && !x.required) > -1 ? l.findLastIndex((x: any) => x.required) < l.findIndex((x: any) => !x.required) : true, path).toBe(true)
    for (const x of l) check(x, `${path} ${x.name}`)
  }
  for (const f of readdirSync('src/modules')) for (const m of Object.values(await import(`../src/modules/${f}`)) as Module[]) for (const c of Array.isArray(m?.commands) ? m.commands : []) { names.push(c.data.name); check(c.data, `/${c.data.name}`) }
  expect(new Set(names).size).toBe(names.length); expect(names.length).toBeLessThanOrEqual(100); expect(names).toEqual(expect.arrayContaining(['giveaway', 'suggest', 'suggestion', 'remind', 'birthday', 'invites']))
})
