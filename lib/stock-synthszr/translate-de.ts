import OpenAI from 'openai'
import { scheduleOpenAIUsage } from '@/lib/ai/usage-log'
import type { StockSynthszrResult } from './types'

const TRANSLATE_DE_SCHEMA = {
  name: 'stock_synthszr_de',
  schema: {
    type: 'object',
    properties: {
      executive_summary: {
        type: 'string',
        description: 'Deutsche Übersetzung der Executive Summary (klar, analytisch, fachsprachlich korrekt).',
      },
      key_takeaways: {
        type: 'array',
        items: { type: 'string' },
      },
      action_ideas: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            thesis: { type: 'string' },
            risk_flags: { type: 'array', items: { type: 'string' } },
          },
          required: ['thesis', 'risk_flags'],
          additionalProperties: false,
        },
      },
      contrarian_insights: {
        type: 'array',
        items: { type: 'string' },
      },
      final_recommendation_rationale: {
        type: 'string',
      },
    },
    required: [
      'executive_summary',
      'key_takeaways',
      'action_ideas',
      'contrarian_insights',
      'final_recommendation_rationale',
    ],
    additionalProperties: false,
  },
  strict: true,
}

let openAiClient: OpenAI | null = null

function getOpenAiClient(): OpenAI | null {
  if (!process.env.OPENAI_API_KEY) return null
  if (!openAiClient) {
    openAiClient = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: 45_000,
      maxRetries: 1,
    })
  }
  return openAiClient
}

interface TranslatedDeFields {
  executive_summary: string
  key_takeaways: string[]
  action_ideas: Array<{ thesis: string; risk_flags: string[] }>
  contrarian_insights: string[]
  final_recommendation_rationale: string
}

/**
 * Übersetzt eine englische Stock-Synthszr-Analyse in präzises Finanz-Deutsch.
 * Ratings (`BUY`/`HOLD`/`SELL`), `time_horizon_months`, `sources` und `model`
 * werden exakt 1:1 vom Original übernommen (keine Halluzinationsgefahr).
 * Gibt bei Fehlern `null` zurück (fail-open auf Englisch).
 */
export async function translateStockSynthszrToDe(
  enData: StockSynthszrResult,
): Promise<StockSynthszrResult | null> {
  const client = getOpenAiClient()
  if (!client) return null

  const sourcePayload = {
    executive_summary: enData.executive_summary,
    key_takeaways: enData.key_takeaways,
    action_ideas: enData.action_ideas.map((idea) => ({
      thesis: idea.thesis,
      risk_flags: idea.risk_flags,
    })),
    contrarian_insights: enData.contrarian_insights,
    final_recommendation_rationale: enData.final_recommendation.rationale,
  }

  const model = 'gpt-4o-mini'
  try {
    const response = await client.responses.create({
      model,
      input: [
        {
          role: 'system',
          content:
            'Du bist ein erfahrener deutschsprachiger Aktienanalyst. Übersetze die englische Aktienanalyse in klares, sachliches Finanz-Deutsch (wie in Handelsblatt / FT / Bloomberg auf Deutsch). ' +
            'Behalte Zahlen, Ticker, Kennzahlen (KGV/P/E, Umsatz, Marge, YoY etc.) präzise bei. ' +
            'Vermeide konsequent Kriegs- und Militärmetaphern (keine Schlachten, Angriffe, Mobilmachung, Offensiven, Waffen usw.). ' +
            'Bewahre die exakte Anzahl an Listenelementen. Antworte ausschließlich mit validem JSON gemäß Schema.',
        },
        {
          role: 'user',
          content: JSON.stringify(sourcePayload),
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: TRANSLATE_DE_SCHEMA.name,
          schema: TRANSLATE_DE_SCHEMA.schema,
          strict: TRANSLATE_DE_SCHEMA.strict,
        },
      },
      temperature: 0.2,
    })

    scheduleOpenAIUsage(
      'stock_synthszr_de',
      model,
      (response as { usage?: { input_tokens?: number; output_tokens?: number } }).usage,
    )

    const jsonText = (response.output_text ?? '').trim()
    if (!jsonText) return null
    const parsed = JSON.parse(jsonText) as TranslatedDeFields
    if (
      !parsed.executive_summary ||
      !Array.isArray(parsed.key_takeaways) ||
      !Array.isArray(parsed.action_ideas) ||
      !Array.isArray(parsed.contrarian_insights) ||
      !parsed.final_recommendation_rationale
    ) {
      return null
    }

    return {
      executive_summary: parsed.executive_summary,
      key_takeaways: parsed.key_takeaways,
      action_ideas: enData.action_ideas.map((orig, idx) => ({
        rating: orig.rating,
        thesis: parsed.action_ideas[idx]?.thesis ?? orig.thesis,
        time_horizon_months: orig.time_horizon_months,
        risk_flags: parsed.action_ideas[idx]?.risk_flags?.length
          ? parsed.action_ideas[idx].risk_flags
          : orig.risk_flags,
      })),
      contrarian_insights: parsed.contrarian_insights,
      sources: enData.sources,
      final_recommendation: {
        rating: enData.final_recommendation.rating,
        rationale: parsed.final_recommendation_rationale,
      },
      model: enData.model,
    }
  } catch (err) {
    console.warn('[stock-synthszr] DE translation failed:', err instanceof Error ? err.message : err)
    return null
  }
}
