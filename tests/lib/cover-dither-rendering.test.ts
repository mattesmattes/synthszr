import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()

function read(relPath: string): string {
  return readFileSync(join(ROOT, relPath), 'utf8')
}

describe('website cover dithering regression', () => {
  it('sets .dithered-cover to image-rendering: auto to prevent non-integer moiré', () => {
    const css = read('app/globals.css')
    const match = css.match(/\.dithered-cover\s*\{[^}]*\}/)
    expect(match).not.toBeNull()
    expect(match![0]).toContain('image-rendering: auto')
    expect(match![0]).not.toContain('pixelated')
  })

  it('serves FeaturedArticle covers unoptimized with src fallback on <source>', () => {
    const src = read('components/featured-article.tsx')
    const unoptimizedMatches = src.match(/unoptimized:\s*true/g) ?? []
    expect(unoptimizedMatches.length).toBeGreaterThanOrEqual(2)
    expect(src).toContain('desktopCover.props.srcSet ?? desktopCover.props.src')
  })

  it('serves PostPage covers unoptimized with src fallback on <source>', () => {
    const src = read('app/[lang]/posts/[slug]/page.tsx')
    const unoptimizedMatches = src.match(/unoptimized:\s*true/g) ?? []
    expect(unoptimizedMatches.length).toBeGreaterThanOrEqual(2)
    expect(src).toContain('desktopCover.props.srcSet ?? desktopCover.props.src')
  })
})
