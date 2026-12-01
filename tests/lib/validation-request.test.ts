import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/validation/request'

const SampleSchema = z.object({
  mode: z.enum(['rotate', 'constant', 'off']),
  count: z.number().int().optional(),
})

function makeJsonRequest(rawBody: string) {
  return new Request('http://localhost/api/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: rawBody,
  })
}

describe('validation/request parseJsonBody', () => {
  it('returns parsed data for valid JSON matching the schema', async () => {
    const res = await parseJsonBody(makeJsonRequest(JSON.stringify({ mode: 'rotate', count: 3 })), SampleSchema)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.data).toEqual({ mode: 'rotate', count: 3 })
    }
  })

  it('returns 400 for malformed JSON', async () => {
    const res = await parseJsonBody(makeJsonRequest('{'), SampleSchema)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.response.status).toBe(400)
      const body = await res.response.json()
      expect(body.error).toBe('Ungültiges JSON')
    }
  })

  it('returns 400 for empty body', async () => {
    const res = await parseJsonBody(makeJsonRequest(''), SampleSchema)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.response.status).toBe(400)
    }
  })

  it('returns 400 with details when schema validation fails', async () => {
    const res = await parseJsonBody(makeJsonRequest(JSON.stringify({ mode: 'invalid' })), SampleSchema)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.response.status).toBe(400)
      const body = await res.response.json()
      expect(body.error).toBe('Ungültige Eingabe')
      expect(body.details).toBeDefined()
    }
  })
})
