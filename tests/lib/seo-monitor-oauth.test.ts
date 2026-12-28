import { afterEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { finishSearch } from '@/lib/seo/monitor/callback'
import { connectSearch, STATE_COOKIE } from '@/lib/seo/monitor/access'
import { getAdminTokensFromCode, getGoogleUserInfo } from '@/lib/auth/google'
import { writeState } from '@/lib/seo/monitor/store'
import { isAdminRequest } from '@/lib/auth/session'
import { PROPERTY } from '@/lib/seo/monitor/metrics'

vi.mock('@/lib/auth/google', () => ({
  getAdminTokensFromCode: vi.fn(async () => ({ refresh_token: 'fake-refresh', access_token: 'fake-access' })),
  getGoogleUserInfo: vi.fn(async () => ({ email: 'mattes@gmail.com' })),
  isAllowedAdmin: vi.fn(() => true),
}))
vi.mock('@/lib/auth/session', () => ({ isAdminRequest: vi.fn() }))
vi.mock('@/lib/seo/monitor/store', () => ({ writeState: vi.fn() }))
vi.mock('@/lib/crypto', () => ({ encrypt: vi.fn(() => 'encrypted') }))

afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals() })

it('rejects a mismatched callback state or an expired session before exchanging the code', async () => {
  const base = 'https://example.org'
  const request = new NextRequest(base + '/api/auth/google/callback?code=fake', { headers: { cookie: STATE_COOKIE + '=seo_valid' } })
  vi.mocked(isAdminRequest).mockResolvedValue(false)
  for (const state of ['seo_wrong', 'seo_valid']) {
    const response = await finishSearch(request, base, state)
    expect(response.headers.get('location')).toBe(base + '/admin/seo?google=invalid')
  }
  expect(getAdminTokensFromCode).not.toHaveBeenCalled()
})
it('does not store credentials for a different Google account', async () => {
  vi.mocked(getGoogleUserInfo).mockResolvedValueOnce({ email: 'other@example.org', name: '', picture: '' })
  expect(await connectSearch('fake')).toBe('owner')
  expect(writeState).not.toHaveBeenCalled()
})
it('requires read access on the configured property before storing the encrypted refresh token', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ siteUrl: PROPERTY, permissionLevel: 'siteUnverifiedUser' }))
    .mockResolvedValueOnce(Response.json({ siteUrl: PROPERTY, permissionLevel: 'siteOwner' })))
  await expect(connectSearch('fake')).rejects.toThrow()
  expect(writeState).not.toHaveBeenCalled()
  expect(await connectSearch('fake')).toBe('connected')
  expect(writeState).toHaveBeenCalledWith('google', { refresh: 'encrypted', connected: expect.any(String) })
})
