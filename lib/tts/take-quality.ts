import type { SpeechBounds } from '@/lib/audio/speech'

const units = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')

function englishNumber(n: number): string {
  if (n < 20) return units[n]
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + units[n % 10] : '')
  for (const [value, scale] of [[1e9, 'billion'], [1e6, 'million'], [1000, 'thousand'], [100, 'hundred']] as const) {
    if (n >= value) return englishNumber(Math.floor(n / value)) + ' ' + scale + (n % value ? ' ' + englishNumber(n % value) : '')
  }
  return String(n)
}

const deSmall = 'null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(' ')
const deTens = 'null zehn zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig'.split(' ')
function germanNumber(n: number): string {
  if (n < 20) return deSmall[n]
  if (n < 100) return (n % 10 ? (n % 10 === 1 ? 'ein' : deSmall[n % 10]) + 'und' : '') + deTens[Math.floor(n / 10)]
  for (const [value, unit] of [[1000, 'tausend'], [100, 'hundert']] as const) {
    if (n >= value) {
      const count = Math.floor(n / value)
      return (count === 1 ? 'ein' : germanNumber(count)) + unit + (n % value ? germanNumber(n % value) : '')
    }
  }
  return String(n)
}

const ordinalToCardinal: Record<string, string> = {
  first: 'one', second: 'two', third: 'three', fourth: 'four', fifth: 'five',
  sixth: 'six', seventh: 'seven', eighth: 'eight', ninth: 'nine', tenth: 'ten',
  eleventh: 'eleven', twelfth: 'twelve', thirteenth: 'thirteen', fourteenth: 'fourteen',
  fifteenth: 'fifteen', sixteenth: 'sixteen', seventeenth: 'seventeen', eighteenth: 'eighteen',
  nineteenth: 'nineteen', twentieth: 'twenty', thirtieth: 'thirty', fortieth: 'forty',
  fiftieth: 'fifty', sixtieth: 'sixty', seventieth: 'seventy', eightieth: 'eighty',
  ninetieth: 'ninety', hundredth: 'hundred', thousandth: 'thousand',
  millionth: 'million', billionth: 'billion',
}

function foldDiacritics(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '')
}

/** Normalize typography and common spoken variants without losing negations or digits. */
export function tokens(text: string, lang: string): string[] {
  let s = text.normalize('NFKC').toLowerCase()
  if (lang !== 'de') s = foldDiacritics(s)
  s = s.replace(/[\u2019']/g, '')
    .replace(/\[(?:laughs?|laughter|sighs?|breath|chuckles?)\]/gi, ' ')
    .replace(/\b(?:[a-z]\.){2,}/g, word => word.replace(/\./g, ''))
    .replace(/%/g, lang === 'de' ? ' prozent' : ' percent')
  if (lang !== 'de') {
    s = s.replace(/\b(\d+\.\d+)\s+(\d+[bm])\b/g, '$1$2')
      .replace(/\bwon\b/g, 'one')
      .replace(/\bv(\d)\b/g, 'v $1')
      .replace(/(?<!\d)\.(\d+)\b/g, '0.$1')
      .replace(/\b(cannot|cant)\b/g, 'can not')
      .replace(/\bwont\b/g, 'will not')
      .replace(/\b(do|does|did|is|are|was|were|have|has|had|would|could|should)nt\b/g, '$1 not')
      .replace(/\bnot an?\b/g, 'no')
      .replace(/\b(20|30|40|50|60|70|80|90)s\b/g, n => tens[Number(n.slice(0, 2)) / 10].replace(/y$/, 'ies'))
      .replace(/\b(open[ -]ai)(s?)\b/g, 'openai$2').replace(/\b([a-z]+)[- ](\d+)\b/g, (raw, prefix, digits) => /^(eim|gpt|k|llama)$/.test(prefix) ? prefix + digits : raw)
      .replace(/\$(\d[\d,.]*\d|\d)(?=\s|$|[!?.,])/g, '$1 dollars')
      .replace(/\b(\d+)(?:st|nd|rd|th)\b/g, '$1')
      .replace(/\b(open ai|chat gpt|jp morgan|all state|anti gravity|pre training|deep seek|threat book|eim 1)\b/g, s => s.replace(/ /g, ''))
      .replace(/\b(\w+)ve\b/g, (word, stem) => /^(would|could|should|might|must|we|they|you|i)$/.test(stem) ? stem + ' have' : word)
      .replace(/\b\d{1,3}(?:,\d{3})+\b/g, number => number.replace(/,/g, ''))
      .replace(/\b\d{1,12}(?:\.\d+)?\b/g, number => {
        const [n, frac] = number.split('.')
        return englishNumber(Number(n)) + (frac ? ' point ' + [...frac].map(d => units[Number(d)]).join(' ') : '')
      })
      .replace(/\btwenty[ -]twenty[ -](one|two|three|four|five|six|seven|eight|nine)\b/g, 'two thousand twenty $1')
      .replace(/\btwenty[ -](ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g, 'two thousand $1')
      .replace(/\bpoint oh\b/g, 'point zero')
      .replace(/\ba (hundred|thousand|million|billion)\b/g, 'one $1')
      .replace(/\b(hundred|thousand) and /g, '$1 ')
      .replace(/\b(?:a i|g p t|i i s|u s|a p i)\b/g, abbr => abbr.replace(/ /g, ''))
      .replace(/\b(through|threw)\b/g, 'through')
      .replace(/\b(?:h+m+|m+h*m+)\b/g, 'hm')
      .replace(/\b(uh|um)\b/g, ' ')
  } else {
    s = s.replace(/\b\d{1,3}(?:\.\d{3})+\b/g, n => n.replace(/\./g, '')).replace(/(\d),(\d)/g, '$1 komma $2')
      .replace(/\b\d{1,6}\b/g, n => germanNumber(Number(n)))
  }
  s = s.replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth|hundredth|thousandth|millionth|billionth)\b/g,
    word => ordinalToCardinal[word])
  return s.match(/[\p{L}\p{N}]+/gu) ?? []
}

const aside = /\blet me (?:read|repeat|give that|bring a|think (?:about how to bring|this through aloud|about how to say))|(?:requested|podcast) style|(?:read|say) (?:this|it|that) (?:back|aloud)|hier ist (?:der|dein) (?:text|satz)|ich lese (?:dir|das)/i
const critical = new Set([...units, ...tens, 'hundred', 'thousand', 'million', 'billion', 'not', 'never', 'no', 'dont', 'wont', 'cant', 'doesnt', 'nicht', 'nie', 'kein'])
export type TakeIssue = 'no-speech' | 'missing-transcript' | 'commentary' | 'repetition' | 'text-mismatch' | 'long-tail' | 'sparse-speech' | 'internal-gap'

export function checkTake(expected: string, heard: string, signal: SpeechBounds, lang = 'en'): TakeIssue[] {
  if (signal.activeSec < 0.06 || signal.peak < 0.01) return ['no-speech']
  const issues: TakeIssue[] = []
  if (signal.tailSec >= 1.2) issues.push('long-tail')
  const a = tokens(expected, lang)
  if (signal.internalSilenceSec > 1.6) issues.push('internal-gap')
  const effective = signal.durationSec - signal.tailSec
  if (signal.strongSec < a.length * .065 || (effective > 3 && signal.strongSec < effective * .22)) issues.push('sparse-speech')
  const b = tokens(heard, lang)
  if (!b.length) return [...issues, 'missing-transcript']
  if (aside.test(b.join(' ')) && !aside.test(a.join(' '))) issues.push('commentary')
  if (a.join(' ') === b.join(' ')) return issues

  // Permit a leading laugh, never drop a spoken word or a second delivery.
  while (b[0] !== a[0] && /^(ha|haha|hahaha|hehe)$/.test(b[0] ?? '')) b.shift()
  if (b.length > a.length && b.join(' ').split(a.join(' ')).length > 2) issues.push('repetition')
  if (!equivalent(a, b)) issues.push('text-mismatch')
  return issues
}

// Edit distance over the joined pronunciation handles word breaks such as
// "data centre"/"datacentre". Bound work for unexpectedly long ASR output.
function distance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit || Math.max(a.length, b.length) > 3000) return limit + 1
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const old = row[j]
      row[j] = Math.min(row[j - 1] + 1, old + 1, diag + Number(a[i - 1] !== b[j - 1]))
      diag = old
    }
  }
  return row[b.length]
}

function mergeAgainst(words: string[], targets: Set<string>): string[] {
  const out: string[] = []
  for (let i = 0; i < words.length; ) {
    let merged = false
    for (const span of [3, 2]) {
      if (i + span <= words.length) {
        const joined = words.slice(i, i + span).join('')
        if (targets.has(joined)) {
          out.push(joined)
          i += span
          merged = true
          break
        }
      }
    }
    if (!merged) {
      out.push(words[i])
      i++
    }
  }
  return out
}

function alignCompounds(rawA: string[], rawB: string[]): [string[], string[]] {
  const a = mergeAgainst(rawA, new Set(rawB))
  const b = mergeAgainst(rawB, new Set(a))
  return [a, b]
}

function equivalent(rawA: string[], rawB: string[]) {
  const [a, b] = alignCompounds(rawA, rawB)
  const left = a.join(''), right = b.join('')
  if (left === right) return true
  if (!left || !right || a.length < 3 || b.length < 3) return false
  const important = (words: string[]) => words.filter(w => critical.has(w) || /\d/.test(w) ||
    /^(?:eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)$|(?:zig|ßig|zehn|hundert|tausend)$/.test(w)).join(' ')
  if (important(a) !== important(b)) return false
  // Missing edges and literal insertions/deletions matter even at low WER.
  if (left.startsWith(right) || left.endsWith(right) || right.startsWith(left) || right.endsWith(left)) return false
  let first = 0, last = 0
  while (first < Math.min(a.length, b.length) && a[first] === b[first]) first++
  while (last < Math.min(a.length, b.length) - first && a[a.length - last - 1] === b[b.length - last - 1]) last++
  if (first + last === Math.min(a.length, b.length)) return false
  if (a.length !== b.length && (last === 0 || first === 0)) {
    // Concatenated names are common. A missing sentence is never a spelling change.
    if (last === 0 && a.at(-1)!.slice(-3) !== b.at(-1)!.slice(-3)) return false
    if (first === 0 && a[0].slice(0, 2) !== b[0].slice(0, 2)) return false
  }
  const tolerance = a.length >= 6 ? 0.15 : 0.115
  const limit = Math.max(1, Math.round(left.length * tolerance))
  return distance(left, right, limit) <= limit
}

/** Checks whether a local ASR mismatch on attempt 3 is plausible phonetic drift
 * rather than a truncated line, missing ending, or completely wrong utterance. */
export function isPlausibleAsrDrift(expected: string, heard: string, lang = 'en'): boolean {
  const [a, b] = alignCompounds(tokens(expected, lang), tokens(heard, lang))
  const left = a.join(''), right = b.join('')
  if (!left || !right || a.length < 4 || b.length < 3) return false
  if (left.startsWith(right) || left.endsWith(right) || right.startsWith(left) || right.endsWith(left)) return false
  const ratio = right.length / left.length
  if (ratio < 0.75 || ratio > 1.35) return false
  const maxDist = Math.round(left.length * 0.30)
  return distance(left, right, maxDist) <= maxDist
}

/** Limited tie-break for a single *internal* name with two independent
 * spellings. Never use the generating model as evidence of an ending. */
export function corroboratedName(expected: string, heard: string, provider: string | undefined, lang: string) {
  if (!provider) return false
  const a = tokens(expected, lang), b = tokens(heard, lang)
  if (a.join(' ') !== tokens(provider, lang).join(' ') || a.length !== b.length) return false
  const i = a.findIndex((word, n) => word !== b[n])
  if (i < (a.length >= 4 ? 0 : 1) || i >= a.length - 1 || a[i].length < 5 || a[i][0] !== b[i][0]) return false
  const names = expected.match(/\b\p{Lu}\p{Ll}{3,}\b/gu) ?? []
  const normalizeName = (name: string) => (lang !== 'de' ? foldDiacritics(name.toLowerCase()) : name.toLowerCase())
  if (!names.some(name => normalizeName(name) === a[i]) || critical.has(a[i]) || critical.has(b[i])) return false
  const limit = Math.ceil(a[i].length / 2)
  const consonants = (word: string) => word.replace(/[aeiouy]/g, '')
  const skeleton = consonants(a[i])
  const similar = distance(a[i], b[i], limit) <= limit ||
    (skeleton.length >= 4 && distance(skeleton, consonants(b[i]), 1) <= 1)
  return similar && a.slice(i + 1).every((word, j) => word === b[i + 1 + j])
}
