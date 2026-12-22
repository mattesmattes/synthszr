import Anthropic from '@anthropic-ai/sdk'
import { withUsageLogging } from '@/lib/ai/usage-log'

/** Erstes {...}-Objekt aus einer Modellantwort (Code-Fences und Vorrede egal). */
function extractJsonObject(text: string): Record<string, unknown> {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('Keine JSON-Antwort des Modells')
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
}
export async function translateEpisodeMetadata({ title, excerpt, script }: { title: string; excerpt: string; script?: string }) {
  // Use the first ~1500 chars of the script for description context
  const scriptContext = script ? script.slice(0, 1500) : null

  const { getModelForUseCase } = await import('@/lib/ai/model-config')
  const client = withUsageLogging(new Anthropic(), 'podcast_metadata_translation')
  const model = await getModelForUseCase('podcast_metadata_translation')

  const message = await client.messages.create({
    model,
    max_tokens: 1024,
    messages: [
      {
        role: 'user',
        content: `Translate the following German podcast episode metadata to English. Keep it engaging and podcast-friendly.
Respond with ONLY a raw JSON object (no markdown, no code fences, no explanation):
{"title":"...","subtitle":"...","description":"..."}

Rules:
- title: short punchy episode title (max 80 chars)
- subtitle: one-line teaser (max 120 chars)
- description: exactly 2 engaging English sentences for show notes${scriptContext ? ' — base it on the script excerpt below' : ''}

German title: ${title}
German excerpt: ${excerpt || title}${scriptContext ? `\nScript excerpt (first part): ${scriptContext}` : ''}`,
      },
    ],
  })

  const textBlock = message.content.find((block) => block.type === 'text')
  const text = textBlock && textBlock.type === 'text' ? textBlock.text : ''

  const parsed = extractJsonObject(text)
  const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  if (!str(parsed.title)) throw new Error('Modellantwort ohne englischen Titel')

  return {
    title: str(parsed.title),
    subtitle: str(parsed.subtitle),
    description: str(parsed.description),
  }
}
