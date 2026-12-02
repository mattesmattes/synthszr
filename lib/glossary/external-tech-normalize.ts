/**
 * Canonicalizes external technology names (e.g. voice-dictation typos from
 * CODE CRASH Club like "Superbase", "Versal", "Cloud API") before matching or
 * enqueueing them into the Synthszr glossary pipeline.
 */
const DICTATION_CANONICAL_MAP = new Map<string, string>([
  ['superbase', 'Supabase'],
  ['super base', 'Supabase'],
  ['supabase (postgresql)', 'Supabase'],
  ['versal', 'Vercel'],
  ['versel', 'Vercel'],
  ['wersel', 'Vercel'],
  ['cloud api', 'Claude API'],
  ['claud api', 'Claude API'],
  ['claude', 'Claude API'],
  ['anthropic', 'Claude API'],
  ['gemini', 'Gemini API'],
  ['gemini api', 'Gemini API'],
  ['google gemini', 'Gemini API'],
  ['google generative ai', 'Gemini API'],
  ['nextjs', 'Next.js'],
  ['next.js', 'Next.js'],
  ['next js', 'Next.js'],
  ['typescript', 'TypeScript'],
  ['type script', 'TypeScript'],
  ['javascript', 'JavaScript'],
  ['tailwindcss', 'Tailwind CSS'],
  ['tailwind css', 'Tailwind CSS'],
  ['tail wind', 'Tailwind CSS'],
  ['postgress', 'PostgreSQL'],
  ['postgres', 'PostgreSQL'],
  ['postgresql', 'PostgreSQL'],
  ['redis (upstash)', 'Upstash Redis'],
  ['upstash (redis)', 'Upstash Redis'],
  ['upstash redis', 'Upstash Redis'],
  ['upstash', 'Upstash Redis'],
  ['redis', 'Redis'],
  ['fastapi', 'FastAPI'],
  ['fast api', 'FastAPI'],
  ['vite test', 'Vitest'],
  ['v test', 'Vitest'],
  ['vitest', 'Vitest'],
  ['remotion', 'Remotion'],
  ['resend', 'Resend'],
  ['resend (e-mail)', 'Resend'],
  ['resend (email)', 'Resend'],
  ['openai', 'OpenAI'],
  ['prisma', 'Prisma'],
  ['drizzle', 'Drizzle ORM'],
  ['stripe', 'Stripe'],
  ['playwright', 'Playwright'],
  ['docker', 'Docker'],
  ['rust', 'Rust'],
  ['python', 'Python'],
  ['swift', 'Swift'],
])

const FORBIDDEN_TERM_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function stripHtmlTagsLinear(input: string): string {
  let out = ''
  let depth = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '<') {
      depth += 1
    } else if (ch === '>') {
      if (depth > 0) depth -= 1
    } else if (depth === 0) {
      out += ch
    }
  }
  return out
}

export function canonicalizeExternalTechTerm(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 512) return null
  const stripped = stripHtmlTagsLinear(raw)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (stripped.length < 2 || stripped.length > 48) return null
  const lower = stripped.toLowerCase()
  if (FORBIDDEN_TERM_KEYS.has(lower)) return null
  // Reject URLs or obvious sentence fragments
  if (/^https?:\/\//i.test(stripped) || stripped.split(' ').length > 5) {
    return null
  }
  return DICTATION_CANONICAL_MAP.get(lower) ?? stripped
}
