export type AIModel =
  | 'claude-opus-4'
  | 'claude-sonnet-4'
  | 'gemini-2.5-pro'
  | 'gemini-2.0-flash'
  | 'gpt-5.2'
  | 'gpt-5.2-mini'

export const AI_MODEL_LABELS: Record<AIModel, string> = {
  'claude-opus-4': 'Claude Opus 4',
  'claude-sonnet-4': 'Claude Sonnet 4',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
  'gemini-2.0-flash': 'Gemini 3 Pro Preview',
  'gpt-5.2': 'GPT-5.2',
  'gpt-5.2-mini': 'GPT-5.2 Mini',
}

const CLAUDE_LEGACY_ALIASES: Record<string, string> = {
  'claude-opus-4': 'claude-opus-4-20250514',
  'claude-sonnet-4': 'claude-sonnet-4-20250514',
  'claude-haiku': 'claude-haiku-4-5-20251001',
}

const GEMINI_LEGACY_ALIASES: Record<string, string> = {
  'gemini-2.0-flash': 'gemini-3.8-flash',
  'gemini-2.5-flash': 'gemini-3.8-flash',
  'gemini-2.5-pro': 'gemini-3.8-flash',
}

/**
 * Resolve a model ID (full or short) to provider + actual API model ID.
 * Specific modern IDs (e.g. 'claude-opus-4-8', 'claude-sonnet-4-6') pass through unchanged.
 */
export function resolveModel(model: string): { provider: 'anthropic' | 'openai' | 'google'; modelId: string } | null {
  if (model.startsWith('claude')) return { provider: 'anthropic', modelId: CLAUDE_LEGACY_ALIASES[model] ?? model }
  if (model.startsWith('gemini')) return { provider: 'google', modelId: GEMINI_LEGACY_ALIASES[model] ?? model }
  if (model.startsWith('gpt')) return { provider: 'openai', modelId: model }
  return null
}
