import { describe, it, expect } from 'vitest'
import { sanitizeContentUrls } from '@/lib/utils/url-sanitizer'

describe('sanitizeContentUrls (#5)', () => {
  it('handles duplicate raw and markdown URLs accurately using offset instead of indexOf', () => {
    const input = 'Siehe https://example.com/a?utm_source=x und [Quelle](https://example.com/a?utm_source=x)'
    const out = sanitizeContentUrls(input)
    expect(out).toBe('Siehe https://example.com/a und [Quelle](https://example.com/a)')
  })

  it('scales linearly on large newsletter bodies with many URLs', () => {
    const chunk = 'Text [Link](https://example.com/post?id=1&utm_medium=mail) und https://example.org/raw?fbclid=123.\n'
    const big = chunk.repeat(1500) // ~150KB, 3000 URLs
    const start = Date.now()
    const out = sanitizeContentUrls(big)
    const elapsedMs = Date.now() - start
    expect(out).toContain('[Link](https://example.com/post?id=1)')
    expect(out).toContain('https://example.org/raw')
    expect(out).not.toContain('utm_medium')
    expect(elapsedMs).toBeLessThan(1500)
  })

  it('stays linear O(N) on pathological unclosed markdown brackets and parens (#15)', () => {
    const brackets = '['.repeat(50_000)
    const start1 = Date.now()
    expect(sanitizeContentUrls(brackets)).toBe(brackets)
    expect(Date.now() - start1).toBeLessThan(100)

    const repeatedOpenLinks = '[a]('.repeat(40_000)
    const start2 = Date.now()
    expect(sanitizeContentUrls(repeatedOpenLinks)).toBe(repeatedOpenLinks)
    expect(Date.now() - start2).toBeLessThan(100)

    const mixed = '[a]('.repeat(20_000) + 'https://example.com?utm_source=x) end'
    const outMixed = sanitizeContentUrls(mixed)
    expect(outMixed).toContain('https://example.com/)')
    expect(outMixed).not.toContain('utm_source')
  })
})
