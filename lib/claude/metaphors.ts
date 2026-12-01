import { GoogleGenerativeAI } from '@google/generative-ai'
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { withUsageLogging } from '@/lib/ai/usage-log'
import type { AIModel } from './model-resolver'

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_GENERATIVE_AI_API_KEY || '')

const UNIQUE_METAPHORS = [
  'cargo kult', 'cargo-kult',
  'burgraben', 'burggraben',
  'moat',
  'land grab',
  'winner takes all', 'winner-takes-all',
  'flywheel', 'schwungrad',
  'hockey stick', 'hockeystick',
  'burning platform',
  'blitzscaling',
  'crossing the chasm',
  'innovator\'s dilemma',
  'creative destruction', 'schöpferische zerstörung',
  'network effects', 'netzwerkeffekte',
  'blue ocean', 'blauer ozean',
  'red ocean', 'roter ozean',
  'platform economy', 'plattformökonomie',
  'unicorn',
  'cash cow',
  'first mover',
  'fast follower',
  'pivot',
  'disruption', 'disruptiv',
  'game changer',
  'paradigmenwechsel',
  'tipping point', 'kipppunkt',
  'long tail',
  'walled garden',
  'razor-razorblade', 'razor and blades',
  'freemium',
  'land and expand',
  'trojanisches pferd',
  'goldgrube',
  'schwarzer schwan', 'black swan',
  'elefant im raum',
  'eisberg',
]

/**
 * Find duplicate metaphors in text.
 * Returns a map of metaphor -> array of positions where it appears.
 */
export function findDuplicateMetaphors(
  text: string,
  customVocabulary?: Array<{ term: string; category?: string }>
): Map<string, number[]> {
  const textLower = text.toLowerCase()
  const duplicates = new Map<string, number[]>()
  const metaphorsToCheck = [...UNIQUE_METAPHORS]

  if (customVocabulary) {
    for (const v of customVocabulary) {
      if (v.category === 'metapher' || v.category === 'eigener_fachbegriff') {
        const term = v.term.toLowerCase()
        if (!metaphorsToCheck.includes(term)) {
          metaphorsToCheck.push(term)
        }
      }
    }
  }

  for (const metaphor of metaphorsToCheck) {
    const regex = new RegExp(`\\b${metaphor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi')
    const positions: number[] = []
    let match

    while ((match = regex.exec(textLower)) !== null) {
      positions.push(match.index)
    }

    if (positions.length > 1) {
      duplicates.set(metaphor, positions)
    }
  }

  return duplicates
}

/**
 * Stream replacement of duplicate metaphors in text in Benedict Evans style.
 */
export async function* streamMetaphorDeduplication(
  originalText: string,
  duplicates: Map<string, number[]>,
  model: AIModel = 'gemini-2.5-pro'
): AsyncGenerator<string, void, unknown> {
  if (duplicates.size === 0 || originalText.length > 8000) {
    if (originalText.length > 8000) {
      console.log(`[Ghostwriter] Skipping deduplication for long text (${originalText.length} chars) - risk of prompt echo`)
    }
    yield originalText
    return
  }

  const duplicateList = Array.from(duplicates.entries())
    .map(([metaphor, positions]) => `- "${metaphor}" erscheint ${positions.length}x`)
    .join('\n')

  const deduplicationPrompt = `Der folgende Text enthält WIEDERHOLTE Metaphern/Fachbegriffe, die jeweils nur EINMAL vorkommen sollten:

${duplicateList}

AUFGABE:
1. Behalte das ERSTE Vorkommen jeder Metapher
2. Ersetze alle WEITEREN Vorkommen durch alternative Formulierungen im Benedict Evans Stil:
   - Nutze präzise, analytische Sprache
   - Verwende Tech-Business-Metaphern aus anderen Bereichen (Biologie, Physik, Geschichte)
   - Halte den gleichen Bedeutungsinhalt
   - Achte auf natürlichen Lesefluss

STIL-BEISPIELE:
- Statt "Burgraben" → "struktureller Vorteil", "Wettbewerbsbarriere", "Lock-in-Effekt"
- Statt "Disruption" → "Marktverschiebung", "Technologiebruch", "Paradigmenwechsel"
- Statt "Flywheel" → "selbstverstärkender Kreislauf", "positive Feedback-Schleife"
- Statt "Network Effects" → "Skalenvorteile", "Plattformdynamik", "Gravitationseffekt"
- Statt "Cargo Kult" → "Oberflächenimitation", "Form ohne Substanz", "rituelles Nachahmen"

KRITISCH - OUTPUT-FORMAT:
- Gib NUR den überarbeiteten Text aus, NICHTS anderes
- KEINE Einleitung wie "Hier ist..." oder "Absolut..."
- KEINE Erklärungen oder Kommentare
- Starte DIREKT mit "---" (dem Metadaten-Block des Artikels)
- Der Text beginnt mit "---" und endet mit dem Artikel-Content

ORIGINALTEXT:
${originalText}`

  console.log(`[Ghostwriter] Deduplicating ${duplicates.size} repeated metaphors...`)

  const deduplicationSystem = 'Du überarbeitest Texte. Gib NUR den überarbeiteten Text aus - KEINE Einleitung, KEINE Kommentare, KEINE Erklärungen. Starte direkt mit dem Text.'

  if (model === 'gpt-5.2' || model === 'gpt-5.2-mini') {
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

    const stream = await openai.chat.completions.create({
      model,
      max_completion_tokens: 16384,
      messages: [
        { role: 'system', content: deduplicationSystem },
        { role: 'user', content: deduplicationPrompt },
      ],
      stream: true,
    })

    for await (const chunk of stream) {
      const text = chunk.choices[0]?.delta?.content
      if (text) yield text
    }
  } else if (model === 'gemini-2.5-pro' || model === 'gemini-2.0-flash') {
    const geminiModel = genAI.getGenerativeModel({
      model: 'gemini-3.8-flash',
      systemInstruction: deduplicationSystem,
    })

    const result = await geminiModel.generateContentStream(deduplicationPrompt)

    for await (const chunk of result.stream) {
      const text = chunk.text()
      if (text) {
        yield text
      }
    }
  } else {
    const anthropic = withUsageLogging(new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    }), 'ghostwriter')

    const modelId = model === 'claude-opus-4'
      ? 'claude-opus-4-20250514'
      : 'claude-sonnet-4-20250514'

    const stream = anthropic.messages.stream({
      model: modelId,
      max_tokens: 64000,
      system: deduplicationSystem,
      messages: [{ role: 'user', content: deduplicationPrompt }],
    })

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        yield event.delta.text
      }
    }
  }
}
