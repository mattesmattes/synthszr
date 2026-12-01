import { describe, it, expect, vi, beforeEach } from 'vitest'

const insertMock = vi.fn(async () => ({ error: null }))
const fromMock = vi.fn(() => ({ insert: insertMock }))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: fromMock }),
}))
vi.mock('next/server', () => ({
  after: (cb: () => Promise<void> | void) => {
    void cb()
  },
}))

describe('ai/usage-log provider helpers', () => {
  beforeEach(() => {
    insertMock.mockClear()
    fromMock.mockClear()
  })

  it('logs Google GenAI usageMetadata including thoughtsTokenCount', async () => {
    const { scheduleGoogleUsage, flushUsageLog } = await import('@/lib/ai/usage-log')
    scheduleGoogleUsage('translation', 'gemini-3.8-flash', {
      promptTokenCount: 1200,
      candidatesTokenCount: 300,
      thoughtsTokenCount: 100,
    })
    await flushUsageLog()

    expect(fromMock).toHaveBeenCalledWith('llm_usage')
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        use_case: 'translation',
        model: 'gemini-3.8-flash',
        input_tokens: 1200,
        output_tokens: 400,
      })
    )
  })

  it('logs OpenAI chat and responses API token shapes and skips zero/null usage', async () => {
    const { scheduleOpenAIUsage, scheduleProviderUsage, flushUsageLog } = await import('@/lib/ai/usage-log')

    scheduleOpenAIUsage('enrich', 'gpt-4o-mini', null)
    scheduleProviderUsage('enrich', 'gpt-4o-mini', { inputTokens: 0, outputTokens: 0 })
    expect(insertMock).not.toHaveBeenCalled()

    scheduleOpenAIUsage('stock_synthszr', 'gpt-5', { input_tokens: 500, output_tokens: 250 })
    await flushUsageLog()

    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        use_case: 'stock_synthszr',
        model: 'gpt-5',
        input_tokens: 500,
        output_tokens: 250,
      })
    )
  })
})
