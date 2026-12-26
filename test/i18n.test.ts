import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { type Lang, LANGS, lang, parts, pick, say, tr, use } from '../web/src/i18n.ts'
import { panelTexts, serverTexts } from './texts.ts'
const file = (c: string) => JSON.parse(readFileSync(`web/src/lang/${c}.json`, 'utf8')), said: string[] = file('said')
const holes = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join()
const codes = Object.keys(LANGS).filter(c => c !== 'en') as Lang[], needed = [...new Set([...panelTexts(), ...said])]
/** Answers that only appear in Discord, and one that is put together ("Invalid input", with and without a place). */
const DISCORD = ['Please choose only one entry. This one asks you questions.', 'Invalid input{0}: {1}', 'Please give the duration like this: 30m, 12h, 7d', 'Only the winners can claim the prize.', 'Too late, someone was faster.', 'Please give the duration like this: 10m, 2h, 7d', 'This does not work here.', 'Person is above me', 'Suggestions are switched off on this server.', 'You cannot make suggestions.', 'You can make your next suggestion <t:{0}:R>.', 'The team has already decided.', 'Tickets are not available right now.', 'You cannot open tickets.', 'For this you need: {0}', 'You already have an open ticket: <#{0}>', 'Too many tickets are open right now. Please try again later.', 'You can open another ticket <t:{0}:R>.', 'Your ticket is already being created.', 'This only works in an open ticket.', 'Only the team may do that.', 'You are not allowed to do that.', 'Already claimed by <@{0}>.', 'Text snippets: {0}', 'There is no ticket category.', 'Only the team can claim tickets.', 'This choice is out of date.', 'You need this role: <@&{0}>.', 'Verification is not active right now.', 'You are in quarantine. Please contact the team.', 'Too many failed attempts. Try again in a few minutes.', 'Expired. Click “Verify” again.', 'Wrong. Click “Verify” again.', 'I cannot send you a direct message.', 'This action is not supported here.', 'Questions in a window have to come first.', 'The questions were changed in the meantime. Please press the button again.', 'No actions are stored for this button any more.']
afterEach(() => use('en', {}))

describe('translations', () => {
  it('finds the texts of the panel', () => { expect(needed.length).toBeGreaterThan(900) })
  it('knows every sentence the server may send', () => { expect(serverTexts().filter(x => !said.includes(x) && !DISCORD.includes(x)), 'add them to web/src/lang/said.json and every language, or to DISCORD').toEqual([]) })
  it.each(codes)('%s has every text, with its placeholders and plural forms', code => {
    const d: Record<string, string> = file(code), forms = new Set([0, 1, 2, 3, 5, 11, 21, 22, 25, 1.5].map(n => new Intl.PluralRules(code).select(n)))
    expect(needed.filter(k => !d[k]), 'missing').toEqual([])
    expect(Object.keys(d).filter(k => !needed.includes(k)), 'no longer used').toEqual([])
    expect(needed.filter(k => holes(k) !== holes(d[k]!)), 'placeholders').toEqual([])
    const want = ['ru', 'uk', 'pl'].includes(code) ? 3 : ['ja', 'ko', 'zh', 'tr'].includes(code) ? 1 : 2
    expect(needed.filter(k => d[k]!.split('||').length !== (k.includes('||') ? want : 1)), 'plural forms').toEqual([])
    expect(['{0} min', '{0} h {1} min', '{0} d {1} h'].filter(k => d[k]!.endsWith('.')), 'stand at the end of sentences').toEqual([])
    expect(forms.has('few')).toBe(want === 3)
  })
})
describe('the language of the panel', () => {
  it('is the chosen one, else one of the browser, else English', () => {
    expect(pick('ja', ['de'])).toBe('ja'); expect(pick(null, ['sv-SE', 'pt-PT', 'de'])).toBe('pt'); expect(pick('xx', ['zh-TW'])).toBe('zh'); expect(pick('constructor', [])).toBe('en')
  })
  it('stays English where a text is missing', () => { use('de', {}); expect(tr('Save')).toBe('Save'); expect(tr('1 role||{0} roles', 3)).toBe('3 roles') })
  it('uses the right plural form', () => {
    use('ru', file('ru')); expect([1, 3, 5, 21].map(n => tr('1 role||{0} roles', n))).toEqual(['1 роль', '3 роли', '5 ролей', '21 роль'])
    use('de', file('de')); expect(lang.locale).toBe('de'); expect(tr('1 message||{0} messages', 1200)).toContain('1.200')
    use('ja', file('ja')); expect(tr('1 role||{0} roles', 1)).toContain('1')
  })
  it.each(['fr', 'pt'] as const)('%s does not say 1 for nothing', code => { use(code, file(code)); for (const k of needed.filter(x => x.startsWith('1 ') && x.includes('||'))) expect(tr(k, 0), k).toMatch(/0/) })
  it('is used for notices as well', () => { for (const f of readdirSync('web/src/pages')) expect(readFileSync(`web/src/pages/${f}`, 'utf8').match(/\b(api|act)\((?:[^()]|\([^()]*\))*?, '[A-Z][a-z][^']*'/g) ?? [], f).toEqual([]) })
  it('translates sentences from the server, also with something in them', () => {
    use('de', file('de'), said)
    expect(say('Not found.')).toBe(file('de')['Not found.']); expect(say('Turn on in the Developer Portal: Message Content.')).toContain('Message Content'); expect(say('Something else.')).toBe('Something else.')
  })
  it('does not read placeholders in values', () => { expect(tr('Delete “{0}”? {1}', '{1}', 'x')).toBe('Delete “{1}”? x') })
  it('keeps the elements of a sentence in the order of the language', () => { expect(parts('a {1} b {0}', 'X', 'Y').join('')).toBe('a Y b X') })
})
