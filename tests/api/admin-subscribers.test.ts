import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  createAdminClient: vi.fn(),
}))

vi.mock('@/lib/auth/session', () => ({
  getSession: mocks.getSession,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}))

function createSubscriberDbMock(existing: { id: string; status: string; email: string } | null) {
  const updateCalls: Array<{ table: string; payload: Record<string, unknown>; eqCol: string; eqVal: string }> = []
  const deleteCalls: Array<{ table: string; filters: Array<[string, string]> }> = []

  const client = {
    from: vi.fn((table: string) => {
      if (table === 'subscribers') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(() =>
                Promise.resolve(
                  existing
                    ? { data: existing, error: null }
                    : { data: null, error: { message: 'Not found' } },
                ),
              ),
            })),
          })),
          update: vi.fn((payload: Record<string, unknown>) => ({
            eq: vi.fn((eqCol: string, eqVal: string) => {
              updateCalls.push({ table, payload, eqCol, eqVal })
              return Promise.resolve({ error: null })
            }),
          })),
        }
      }

      if (table === 'subscriber_action_tokens') {
        const filters: Array<[string, string]> = []
        const chain = {
          eq: vi.fn((col: string, val: string) => {
            filters.push([col, val])
            if (filters.length >= 2) {
              deleteCalls.push({ table, filters: [...filters] })
              return Promise.resolve({ error: null })
            }
            return chain
          }),
        }
        return {
          delete: vi.fn(() => chain),
        }
      }

      throw new Error(`Unexpected table: ${table}`)
    }),
  }

  return { client, updateCalls, deleteCalls }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSession.mockResolvedValue({ isAdmin: true, email: 'admin@synthszr.com' })
})

describe('PATCH /api/admin/subscribers', () => {
  it('returns 401 when unauthenticated', async () => {
    mocks.getSession.mockResolvedValue(null)
    const { PATCH } = await import('@/app/api/admin/subscribers/route')

    const req = new NextRequest('https://www.synthszr.com/api/admin/subscribers', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'sub-1', status: 'pending' }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(401)
  })

  it('deactivates an active subscriber back to pending and clears confirmed_at', async () => {
    const { client, updateCalls } = createSubscriberDbMock({
      id: 'sub-1',
      status: 'active',
      email: 'moritz.maier@de.bosch.com',
    })
    mocks.createAdminClient.mockReturnValue(client)

    const { PATCH } = await import('@/app/api/admin/subscribers/route')
    const req = new NextRequest('https://www.synthszr.com/api/admin/subscribers', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'sub-1', status: 'pending' }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      success: true,
      email: 'moritz.maier@de.bosch.com',
      status: 'pending',
    })

    expect(updateCalls).toHaveLength(1)
    expect(updateCalls[0]).toMatchObject({
      table: 'subscribers',
      eqCol: 'id',
      eqVal: 'sub-1',
      payload: {
        status: 'pending',
        confirmed_at: null,
      },
    })
    expect(typeof updateCalls[0].payload.updated_at).toBe('string')
  })

  it.each(['pending', 'unsubscribed'])(
    'returns 400 without updating when trying to deactivate a %s subscriber',
    async (currentStatus) => {
      const { client, updateCalls } = createSubscriberDbMock({
        id: 'sub-2',
        status: currentStatus,
        email: 'user@example.com',
      })
      mocks.createAdminClient.mockReturnValue(client)

      const { PATCH } = await import('@/app/api/admin/subscribers/route')
      const req = new NextRequest('https://www.synthszr.com/api/admin/subscribers', {
        method: 'PATCH',
        body: JSON.stringify({ id: 'sub-2', status: 'pending' }),
      })

      const res = await PATCH(req)
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('Subscriber is not active')
      expect(updateCalls).toHaveLength(0)
    },
  )

  it('activates a pending subscriber and drops outstanding confirm tokens', async () => {
    const { client, updateCalls, deleteCalls } = createSubscriberDbMock({
      id: 'sub-3',
      status: 'pending',
      email: 'new@example.com',
    })
    mocks.createAdminClient.mockReturnValue(client)

    const { PATCH } = await import('@/app/api/admin/subscribers/route')
    const req = new NextRequest('https://www.synthszr.com/api/admin/subscribers', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'sub-3', status: 'active' }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ success: true, email: 'new@example.com' })

    expect(updateCalls).toHaveLength(1)
    expect(updateCalls[0].payload.status).toBe('active')
    expect(typeof updateCalls[0].payload.confirmed_at).toBe('string')
    expect(deleteCalls).toEqual([
      {
        table: 'subscriber_action_tokens',
        filters: [
          ['subscriber_id', 'sub-3'],
          ['purpose', 'confirm'],
        ],
      },
    ])
  })
})
