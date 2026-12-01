import { describe, it, expect, vi, beforeEach } from 'vitest'

// Die tägliche Analyse läuft über die AI-SDK-Google-Anbindung. Seit dem
// Key-Wechsel am 2026-10-24 (neues Google-Projekt) weist Google die 2.5-Modelle
// mit 404 „no longer available to new users“ ab — die Analyse muss
// gemini-3.8-flash aufrufen.

const generateContentStreamMock = vi.fn(async () =>
  (async function* () {
    yield { text: 'Teil 1' }
    yield { text: 'Teil 2', usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }
  })()
)

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = {
      generateContentStream: generateContentStreamMock,
    }
  },
}))

describe('streamAnalysis – Modellwahl', () => {
  beforeEach(() => {
    generateContentStreamMock.mockClear()
  })

  it('ruft gemini-3.8-flash auf und reicht den Stream durch', async () => {
    const { streamAnalysis } = await import('@/lib/claude/client')

    const chunks: string[] = []
    for await (const chunk of streamAnalysis('Inhalt', 'Prompt')) chunks.push(chunk)

    expect(generateContentStreamMock).toHaveBeenCalledTimes(1)
    expect(generateContentStreamMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-3.8-flash' })
    )
    expect(chunks).toEqual(['Teil 1', 'Teil 2'])
  })
})
