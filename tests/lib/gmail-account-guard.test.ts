import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_GMAIL_NEWSLETTER_ACCOUNT,
  getAuthUrl,
  getRequiredGmailAccount,
  isAllowedGmailAccount,
} from '@/lib/gmail/oauth'

describe('Gmail Newsletter Account Guard', () => {
  const originalEnv = process.env.GMAIL_NEWSLETTER_ACCOUNT

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.GMAIL_NEWSLETTER_ACCOUNT
    } else {
      process.env.GMAIL_NEWSLETTER_ACCOUNT = originalEnv
    }
  })

  it('defaults strictly to synthszrinbox@gmail.com', () => {
    delete process.env.GMAIL_NEWSLETTER_ACCOUNT
    expect(DEFAULT_GMAIL_NEWSLETTER_ACCOUNT).toBe('synthszrinbox@gmail.com')
    expect(getRequiredGmailAccount()).toBe('synthszrinbox@gmail.com')
  })

  it('respects GMAIL_NEWSLETTER_ACCOUNT override when set', () => {
    process.env.GMAIL_NEWSLETTER_ACCOUNT = '  Custom@Example.com '
    expect(getRequiredGmailAccount()).toBe('custom@example.com')
    expect(isAllowedGmailAccount('custom@example.com')).toBe(true)
    expect(isAllowedGmailAccount('synthszrinbox@gmail.com')).toBe(false)
  })

  it('accepts synthszrinbox@gmail.com case-insensitively and rejects mattes@gmail.com', () => {
    delete process.env.GMAIL_NEWSLETTER_ACCOUNT
    expect(isAllowedGmailAccount('synthszrinbox@gmail.com')).toBe(true)
    expect(isAllowedGmailAccount('SYNTHSZRINBOX@GMAIL.COM')).toBe(true)
    expect(isAllowedGmailAccount('mattes@gmail.com')).toBe(false)
    expect(isAllowedGmailAccount('')).toBe(false)
    expect(isAllowedGmailAccount(null)).toBe(false)
  })

  it('includes login_hint and select_account consent prompt in getAuthUrl()', () => {
    delete process.env.GMAIL_NEWSLETTER_ACCOUNT
    const url = new URL(getAuthUrl('test-state'))
    expect(url.searchParams.get('login_hint')).toBe('synthszrinbox@gmail.com')
    expect(url.searchParams.get('prompt')).toBe('select_account consent')
    expect(url.searchParams.get('state')).toBe('test-state')
  })
})
