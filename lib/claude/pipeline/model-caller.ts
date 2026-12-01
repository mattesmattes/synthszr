import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { getGoogleGenAI } from '@/lib/ai/google-client'
import { KNOWN_COMPANIES, KNOWN_PREMARKET_COMPANIES } from '@/lib/data/companies'
import { getModelCapabilities } from '@/lib/claude/model-capabilities'
import { withUsageLogging, scheduleGoogleUsage, scheduleOpenAIUsage } from '@/lib/ai/usage-log'
import { type AIModel, resolveModel } from '../model-resolver'
import type { PipelineItem } from './types'

export function extractRelevantCompanies(text: string): { public: string[]; premarket: string[] } {
  const textLower = (text || '').toLowerCase()
  const pub: string[] = []
  const pre: string[] = []

  for (const name of Object.keys(KNOWN_COMPANIES)) {
    if (name.length < 3) continue
    if (textLower.includes(name.toLowerCase())) {
      pub.push(name)
    }
  }

  for (const name of Object.keys(KNOWN_PREMARKET_COMPANIES)) {
    if (name.length < 3) continue
    if (textLower.includes(name.toLowerCase())) {
      pre.push(name)
    }
  }

  return { public: pub, premarket: pre }
}

/** Union of relevant companies across a bundle unit's items. */
export function unionRelevantCompanies(
  items: PipelineItem[],
  companiesPerItem: Map<string, { public: string[]; premarket: string[] }>,
): { public: string[]; premarket: string[] } {
  const pub = new Set<string>()
  const pre = new Set<string>()
  for (const it of items) {
    const c = companiesPerItem.get(it.id) || { public: [], premarket: [] }
    c.public.forEach((x) => pub.add(x))
    c.premarket.forEach((x) => pre.add(x))
  }
  return { public: [...pub], premarket: [...pre] }
}

/**
 * Eine leere Modellantwort ist in dieser Pipeline IMMER ein Fehler, nie ein
 * Ergebnis — und muss laut scheitern statt still durchzulaufen.
 */
export function assertNonEmptyModelOutput(
  text: string,
  context: string,
  stopReason?: string | null,
): string {
  if (stopReason === 'refusal') {
    throw new Error(
      `Modell hat die Antwort für ${context} verweigert (stop_reason: refusal). ` +
      `Das Thema wird inhaltlich blockiert — Abschnitt manuell schreiben oder die Quelle abwählen.`,
    )
  }
  if (text.trim().length > 0) return text
  const reason = stopReason ? ` (stop_reason: ${stopReason})` : ''
  throw new Error(`Modell lieferte eine leere Antwort für ${context}${reason}`)
}

export async function callModelNonStreaming(
  prompt: string,
  systemPrompt: string,
  model: AIModel,
  options?: {
    cacheableUserPrefix?: string
    maxTokens?: number
    temperature?: number
    thinking?: boolean
    effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
    useCase?: string
  },
): Promise<string> {
  const tokenLimit = options?.maxTokens ?? 4096
  const resolved = resolveModel(model)

  if (resolved?.provider === 'google') {
    const fullPrompt = options?.cacheableUserPrefix
      ? `${options.cacheableUserPrefix}\n\n${prompt}`
      : prompt
    const res = await getGoogleGenAI().models.generateContent({
      model: resolved.modelId,
      contents: fullPrompt,
      config: {
        systemInstruction: systemPrompt,
        maxOutputTokens: tokenLimit,
        thinkingConfig: { thinkingBudget: 0 },
        ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
      },
    })
    scheduleGoogleUsage(options?.useCase ?? 'ghostwriter', resolved.modelId, res.usageMetadata)
    return res.text ?? ''
  }

  if (resolved?.provider === 'anthropic') {
    const anthropic = withUsageLogging(
      new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }),
      options?.useCase ?? 'ghostwriter',
    )

    const userContent: Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }> =
      options?.cacheableUserPrefix
        ? [
            { type: 'text', text: options.cacheableUserPrefix, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: prompt },
          ]
        : [{ type: 'text', text: prompt }]

    const id = resolved.modelId
    const { adaptiveThinking, supportsEffort, rejectsSampling, supportsDisabledThinking } = getModelCapabilities(id)

    const params: Record<string, unknown> = {
      model: id,
      max_tokens: tokenLimit,
      system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: userContent }],
    }
    if (options?.thinking) {
      if (adaptiveThinking) {
        params.thinking = { type: 'adaptive' }
        if (supportsEffort && options.effort) params.output_config = { effort: options.effort }
      } else {
        params.thinking = { type: 'enabled', budget_tokens: Math.min(4000, tokenLimit - 1024) }
      }
    } else {
      if (adaptiveThinking && supportsDisabledThinking) params.thinking = { type: 'disabled' }
      if (options?.temperature !== undefined && !rejectsSampling) {
        params.temperature = options.temperature
      }
    }

    const OVERLOAD_RETRY_DELAYS_MS = [5000, 15000, 30000]
    for (let attempt = 0; attempt <= OVERLOAD_RETRY_DELAYS_MS.length; attempt++) {
      try {
        if (tokenLimit > 16384 || prompt.length > 30000 || options?.thinking) {
          let result = ''
          let stopReason: string | null = null
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const stream = anthropic.messages.stream(params as any)
          for await (const event of stream) {
            if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
              result += event.delta.text
            } else if (event.type === 'message_delta') {
              stopReason = event.delta.stop_reason ?? stopReason
            }
          }
          return assertNonEmptyModelOutput(result, `${model} (streaming)`, stopReason)
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const response = (await anthropic.messages.create(params as any)) as Anthropic.Message
        for (const block of response.content) {
          if (block.type === 'text') {
            return assertNonEmptyModelOutput(block.text, `${model}`, response.stop_reason)
          }
        }
        return assertNonEmptyModelOutput('', `${model} (kein Text-Block)`, response.stop_reason)
      } catch (err) {
        const status = err instanceof Anthropic.APIError ? err.status : undefined
        const isOverload = typeof status === 'number' && status >= 500
        if (!isOverload || attempt === OVERLOAD_RETRY_DELAYS_MS.length) throw err
        const delay = OVERLOAD_RETRY_DELAYS_MS[attempt]
        console.warn(`[Ghostwriter] Anthropic überlastet (Status ${status}), Versuch ${attempt + 2}/${OVERLOAD_RETRY_DELAYS_MS.length + 1} in ${delay}ms`)
        await new Promise((r) => setTimeout(r, delay))
      }
    }
    throw new Error('Anthropic-Aufruf fehlgeschlagen (unerreichter Code-Pfad)')
  }

  if (resolved?.provider === 'openai') {
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    const fullPrompt = options?.cacheableUserPrefix
      ? `${options.cacheableUserPrefix}\n\n${prompt}`
      : prompt
    const response = await openai.chat.completions.create({
      model: resolved.modelId,
      max_tokens: tokenLimit,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: fullPrompt },
      ],
    })
    scheduleOpenAIUsage(options?.useCase ?? 'ghostwriter', resolved.modelId, response.usage)
    return response.choices[0]?.message?.content || ''
  }

  const fullPrompt = options?.cacheableUserPrefix
    ? `${options.cacheableUserPrefix}\n\n${prompt}`
    : prompt
  const res = await getGoogleGenAI().models.generateContent({
    model: 'gemini-3.8-flash',
    contents: fullPrompt,
    config: { systemInstruction: systemPrompt },
  })
  scheduleGoogleUsage(options?.useCase ?? 'ghostwriter', 'gemini-3.8-flash', res.usageMetadata)
  return res.text ?? ''
}
