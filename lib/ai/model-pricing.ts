/**
 * Static AI model pricing data
 * Prices in USD per 1M tokens
 *
 * Since no provider offers a pricing API, this is maintained manually.
 * Last updated: 2026-10-07
 *
 * Pricing sources:
 * - Anthropic: https://platform.claude.com/docs/en/about-claude/pricing
 * - OpenAI:    https://openai.com/api/pricing/
 * - Google:    https://ai.google.dev/gemini-api/docs/pricing
 */

export interface ModelPricing {
  input: number   // USD per 1M input tokens
  output: number  // USD per 1M output tokens
}

export interface ModelInfo {
  id: string
  name: string
  provider: 'anthropic' | 'openai' | 'google'
  pricing: ModelPricing
  /** 'text' = LLM completion / chat. 'image' = image generation. */
  category?: 'text' | 'image'
}

// Last verified: 2026-10-07
export const PRICING_LAST_UPDATED = '2026-10-07'

export const MODEL_PRICING: Record<string, ModelInfo> = {
  // ── Anthropic (verified 2026-10-07) ───────────────────────────────────────
  // Betreiber-Vorgabe 2026-10-05 (Spec Morgenkonferenz, „Kosten"): opus-5-5,
  // fable-5-1 und mythos-5-1 fehlten hier, obwohl sie im Admin einstellbar und
  // in model-capabilities.ts belegt sind — Aufrufe damit landeten mit
  // cost_usd = NULL in llm_usage, und die Tagessumme führte sie als 0.
  // Preise von https://platform.claude.com/docs/en/about-claude/pricing
  // (gelesen 2026-10-07). Bekannte Unschärfe: Cache-Hits kosten bei Fable 5.1
  // und Mythos 5.1 laut Seite 0,025x Input, bei Opus 5.5 0,05x; usage-cost.ts
  // rechnet pauschal 0,1x — die Cache-Leseposten dieser Modelle sind damit
  // leicht ÜBERschätzt, nie unterschätzt. Bewusst nicht in dieser Änderung.
  'claude-fable-5-1': {
    id: 'claude-fable-5-1',
    name: 'Claude Fable 5.1',
    provider: 'anthropic',
    pricing: { input: 10, output: 50 },
  },
  'claude-mythos-5-1': {
    id: 'claude-mythos-5-1',
    name: 'Claude Mythos 5.1',
    provider: 'anthropic',
    pricing: { input: 10, output: 50 },
  },
  'claude-fable-5': {
    id: 'claude-fable-5',
    name: 'Claude Fable 5',
    provider: 'anthropic',
    pricing: { input: 10, output: 50 },
  },
  'claude-opus-5-5': {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    provider: 'anthropic',
    pricing: { input: 4, output: 20 },
  },
  'claude-opus-5': {
    id: 'claude-opus-5',
    name: 'Claude Opus 5',
    provider: 'anthropic',
    pricing: { input: 5, output: 25 },
  },
  'claude-sonnet-5': {
    id: 'claude-sonnet-5',
    name: 'Claude Sonnet 5',
    provider: 'anthropic',
    pricing: { input: 3, output: 15 },
  },
  'claude-opus-4-8': {
    id: 'claude-opus-4-8',
    name: 'Claude Opus 4.8',
    provider: 'anthropic',
    pricing: { input: 5, output: 25 },
  },
  'claude-opus-4-7': {
    id: 'claude-opus-4-7',
    name: 'Claude Opus 4.7',
    provider: 'anthropic',
    pricing: { input: 5, output: 25 },
  },
  'claude-opus-4-6': {
    id: 'claude-opus-4-6',
    name: 'Claude Opus 4.6',
    provider: 'anthropic',
    pricing: { input: 5, output: 25 },
  },
  'claude-sonnet-4-6': {
    id: 'claude-sonnet-4-6',
    name: 'Claude Sonnet 4.6',
    provider: 'anthropic',
    pricing: { input: 3, output: 15 },
  },
  'claude-sonnet-4-5-20250929': {
    id: 'claude-sonnet-4-5-20250929',
    name: 'Claude Sonnet 4.5',
    provider: 'anthropic',
    pricing: { input: 3, output: 15 },
  },
  'claude-haiku-5-5': {
    id: 'claude-haiku-5-5',
    name: 'Claude Haiku 5.5',
    provider: 'anthropic',
    pricing: { input: 1, output: 5 },
  },
  'claude-haiku-4-5-20251001': {
    id: 'claude-haiku-4-5-20251001',
    name: 'Claude Haiku 4.5',
    provider: 'anthropic',
    pricing: { input: 1, output: 5 },
  },
  'claude-opus-4-5-20251101': {
    id: 'claude-opus-4-5-20251101',
    name: 'Claude Opus 4.5',
    provider: 'anthropic',
    pricing: { input: 5, output: 25 },
  },
  // Legacy — still returned by API but superseded
  'claude-opus-4-1-20250805': {
    id: 'claude-opus-4-1-20250805',
    name: 'Claude Opus 4.1 (Legacy)',
    provider: 'anthropic',
    pricing: { input: 15, output: 75 },
  },
  'claude-opus-4-20250514': {
    id: 'claude-opus-4-20250514',
    name: 'Claude Opus 4 (Legacy)',
    provider: 'anthropic',
    pricing: { input: 15, output: 75 },
  },
  'claude-sonnet-4-20250514': {
    id: 'claude-sonnet-4-20250514',
    name: 'Claude Sonnet 4 (Legacy)',
    provider: 'anthropic',
    pricing: { input: 3, output: 15 },
  },

  // ── OpenAI (verified 2026-03-16) ──────────────────────────────────────────
  'gpt-5.4': {
    id: 'gpt-5.4',
    name: 'GPT-5.4',
    provider: 'openai',
    pricing: { input: 2.5, output: 15 },
  },
  'gpt-5.4-mini': {
    id: 'gpt-5.4-mini',
    name: 'GPT-5.4 Mini',
    provider: 'openai',
    pricing: { input: 0.75, output: 4.50 },
  },
  'gpt-5.4-nano': {
    id: 'gpt-5.4-nano',
    name: 'GPT-5.4 Nano',
    provider: 'openai',
    pricing: { input: 0.20, output: 1.25 },
  },
  'gpt-5.2': {
    id: 'gpt-5.2',
    name: 'GPT-5.2',
    provider: 'openai',
    pricing: { input: 1.75, output: 14 },
  },
  'gpt-4o': {
    id: 'gpt-4o',
    name: 'GPT-4o (Legacy)',
    provider: 'openai',
    pricing: { input: 2.5, output: 10 },
  },
  'gpt-4o-mini': {
    id: 'gpt-4o-mini',
    name: 'GPT-4o Mini (Legacy)',
    provider: 'openai',
    pricing: { input: 0.15, output: 0.6 },
  },

  // ── Google (verified 2026-03-16; Gemini 4 entries added 2026-12-19) ───────
  'gemini-4-carbon': {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    provider: 'google',
    pricing: { input: 0, output: 0 }, // Preis in Google AI Studio prüfen
  },
  'gemini-4-neon': {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    provider: 'google',
    pricing: { input: 0, output: 0 }, // Preis in Google AI Studio prüfen
  },
  'gemini-helium': {
    id: 'gemini-helium',
    name: 'Gemini Helium',
    provider: 'google',
    pricing: { input: 1.5, output: 7.5 },
  },
  'gemini-2.5-pro': {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    pricing: { input: 1.25, output: 10 },
  },
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    pricing: { input: 0.30, output: 2.50 },
  },
  'gemini-2.5-flash-lite': {
    id: 'gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash Lite',
    provider: 'google',
    pricing: { input: 0.10, output: 0.40 },
  },
}

/**
 * Format pricing for display in dropdowns
 * e.g. "Claude Sonnet 4.6 ($3/$15 per 1M tokens)"
 */
export function formatModelLabel(modelId: string): string {
  const info = MODEL_PRICING[modelId]
  if (!info) return modelId
  return `${info.name} ($${info.pricing.input}/$${info.pricing.output})`
}

/**
 * Get all models for a specific provider
 */
export function getModelsByProvider(provider: 'anthropic' | 'openai' | 'google'): ModelInfo[] {
  return Object.values(MODEL_PRICING).filter(m => m.provider === provider)
}
