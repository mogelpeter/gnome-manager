import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { about, card, mentioned } from '../src/lib/reply.ts'

it('names above the embed only who may be notified', () => {
  const b = card('Hi <@1> <@2> @everyone', 'good', { users: ['1', '1'], roles: ['7'] }); expect(b.content).toBe('<@1> <@&7>'); expect(b.allowedMentions).toEqual({ parse: [], users: ['1'], roles: ['7'] }); expect(b.embeds[0]!.description).toContain('@everyone')
  expect(card('').embeds[0]!.description).toBe('\u200b'); expect(card('x'.repeat(5000)).embeds[0]!.description!.length).toBeLessThanOrEqual(4096)
  expect(about('Hi <@1>', '1')).toEqual({ users: ['1'] }); expect(about('Hi', '1')).toEqual({ users: [] }); expect(mentioned('<@1> <@&2>')).toEqual({ users: ['1'], roles: [] }); expect(mentioned('<@1> <@&2>', true).roles).toEqual(['2'])
})
it('answers with embeds everywhere', () => {
  for (const f of ['src/main.ts', ...readdirSync('src/modules').map(x => `src/modules/${x}`)]) {
    const s = readFileSync(f, 'utf8')
    expect(s.match(/\b(?:reply|editReply|followUp|send)\((?:[\w.]+, )?(?:['"`]|\{ content:(?! \[`<@\$)).{0,60}/g) ?? [], `${f}: use card() from src/lib/reply.ts`).toEqual([])
  }
})
