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
})
