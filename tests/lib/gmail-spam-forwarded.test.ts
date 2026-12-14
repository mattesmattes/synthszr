import { describe, expect, it, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
}))

vi.mock('@/lib/gmail/oauth', () => ({
  getAuthenticatedClient: () => ({}),
}))

vi.mock('googleapis', () => ({
  google: {
    gmail: () => ({
      users: {
        messages: {
          list: mocks.list,
          get: mocks.get,
        },
      },
    }),
  },
}))

describe('GmailClient SPAM inclusion for registered newsletter_sources', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fetchEmailsFromSenders includes SPAM (-in:trash) and rejects spoofed display names', async () => {
    mocks.list.mockResolvedValue({
      data: {
        messages: [{ id: 'legit-spam' }, { id: 'spoof-spam' }],
      },
    })

    mocks.get.mockImplementation(async ({ id }: { id: string }) => {
      const from =
        id === 'legit-spam'
          ? 'Techmeme <newsletter@techmeme.com>'
          : '"newsletter@techmeme.com" <phisher@evil.example>'
      return {
        data: {
          id,
          threadId: `t-${id}`,
          snippet: 'Body',
          payload: {
            headers: [
              { name: 'From', value: from },
              { name: 'Subject', value: 'Daily Digest' },
              { name: 'Date', value: 'Mon, 14 Dec 2026 07:00:00 +0000' },
            ],
            body: { data: Buffer.from('<p>Hello</p>').toString('base64') },
          },
        },
      }
    })

    const { GmailClient } = await import('@/lib/gmail/client')
    const client = new GmailClient('refresh-token')
    const res = await client.fetchEmailsFromSenders(['newsletter@techmeme.com'], 20, new Date('2026-12-12T00:00:00Z'))

    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        includeSpamTrash: true,
        q: expect.stringContaining('-in:trash'),
      }),
    )
    expect(res).toHaveLength(1)
    expect(res[0].id).toBe('legit-spam')
  })

  it('fetchEmailsFromSingleSender includes SPAM (-in:trash) and verifies exact sender address', async () => {
    mocks.list.mockResolvedValue({
      data: {
        messages: [{ id: 'single-legit' }, { id: 'single-spoof' }],
      },
    })

    mocks.get.mockImplementation(async ({ id }: { id: string }) => ({
      data: {
        id,
        threadId: `t-${id}`,
        snippet: 'Body',
        payload: {
          headers: [
            {
              name: 'From',
              value:
                id === 'single-legit'
                  ? 'AlphaSignal <briefing@alphasignal.ai>'
                  : '"briefing@alphasignal.ai" <attacker@evil.example>',
            },
            { name: 'Subject', value: 'AlphaSignal Issue' },
            { name: 'Date', value: 'Mon, 14 Dec 2026 07:00:00 +0000' },
          ],
          body: { data: Buffer.from('<p>Issue</p>').toString('base64') },
        },
      },
    }))

    const { GmailClient } = await import('@/lib/gmail/client')
    const client = new GmailClient('refresh-token')
    const res = await client.fetchEmailsFromSingleSender('briefing@alphasignal.ai', 5, new Date('2026-12-12T00:00:00Z'))

    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({
        includeSpamTrash: true,
        q: expect.stringContaining('-in:trash'),
      }),
    )
    expect(res).toHaveLength(1)
    expect(res[0].id).toBe('single-legit')
  })
})
