// Loads the language first, so that every text is right from the start, even those outside of components.
import said from './lang/said.json'
import { type Lang, pick, use } from './i18n.ts'
const files = import.meta.glob<{ default: Record<string, string> }>(['./lang/*.json', '!./lang/said.json']), code: Lang = pick(localStorage.getItem('lang'), navigator.languages)
// Without its texts the panel is English, but it works.
use(code, code === 'en' ? {} : await files[`./lang/${code}.json`]!().then(m => m.default, () => ({})), said)
document.documentElement.lang = code
await import('./main.tsx')
export {}
