import { describe, it, expect } from 'vitest'
import {
  extractEmailAddress,
  isAllowedIngestionSender,
  isValidSenderEmail,
} from '@/lib/security/ingestion-allowlist'

describe('isValidSenderEmail (#15)', () => {
  it('accepts plain valid emails', () => {
    expect(isValidSenderEmail('mattes@oh-so.com')).toBe(true)
    expect(isValidSenderEmail('User+Tag@Sub.Example.co.uk')).toBe(true)
  })

  it('rejects whitespace, quotes, operators, or control characters for Gmail query safety', () => {
    expect(isValidSenderEmail('a@b.com OR from:c@d.com')).toBe(false)
    expect(isValidSenderEmail('a@b.com" OR subject:secret')).toBe(false)
    expect(isValidSenderEmail('a@b.com\nfrom:evil@x.com')).toBe(false)
    expect(isValidSenderEmail('<a@b.com>')).toBe(false)
    expect(isValidSenderEmail('a@b.com)')).toBe(false)
    expect(isValidSenderEmail('')).toBe(false)
  })
})

describe('extractEmailAddress & isAllowedIngestionSender (#20)', () => {
  it('ignores spoofed email addresses inside quoted display names', () => {
    const spoofed = '"Mattes <mattes@oh-so.com>" <attacker@evil.com>'
    expect(extractEmailAddress(spoofed)).toBe('attacker@evil.com')
    expect(isAllowedIngestionSender(spoofed, 'mattes@oh-so.com')).toBe(false)
  })

  it('rejects quoted display-name spoofing without a trailing real address', () => {
    expect(extractEmailAddress('"<mattes@oh-so.com>"')).toBeNull()
    expect(isAllowedIngestionSender('"<mattes@oh-so.com>"', 'mattes@oh-so.com')).toBe(false)
  })

  it('rejects multiple unquoted addresses or multiple angle-bracket blocks', () => {
    expect(extractEmailAddress('mattes@oh-so.com, attacker@evil.com')).toBeNull()
    expect(extractEmailAddress('<mattes@oh-so.com> <attacker@evil.com>')).toBeNull()
    expect(extractEmailAddress('"unclosed <mattes@oh-so.com>')).toBeNull()
  })

  it('accepts valid RFC 5322 display names with commas inside quotes and plain addresses', () => {
    expect(extractEmailAddress('"Schrader, Mattes" <Mattes@Oh-So.com>')).toBe('mattes@oh-so.com')
    expect(isAllowedIngestionSender('"Schrader, Mattes" <Mattes@Oh-So.com>', 'mattes@oh-so.com')).toBe(true)
    expect(extractEmailAddress('mattes@oh-so.com')).toBe('mattes@oh-so.com')
    expect(isAllowedIngestionSender('mattes@oh-so.com', 'mattes@oh-so.com')).toBe(true)
  })
})
