import { describe, it, expect } from 'vitest'
import { A2_HEIGHT_PT, A2_WIDTH_PT, buildJpegPdf } from '@/lib/rankings/svg-to-a2-pdf'

describe('buildJpegPdf', () => {
  it('produces a valid DIN A2 portrait PDF 1.4 with accurate xref offsets', () => {
    const sampleJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])
    const pdf = buildJpegPdf(sampleJpeg, 3150, 4455)
    const text = new TextDecoder('latin1').decode(pdf)

    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text).toContain(`/MediaBox [0 0 ${A2_WIDTH_PT.toFixed(2)} ${A2_HEIGHT_PT.toFixed(2)}]`)
    expect(text).toContain('/Width 3150')
    expect(text).toContain('/Height 4455')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)

    const startxrefMatch = text.match(/startxref\n(\d+)\n%%EOF/)
    expect(startxrefMatch).not.toBeNull()
    const xrefOffset = Number(startxrefMatch![1])
    expect(text.slice(xrefOffset, xrefOffset + 4)).toBe('xref')

    const xrefBody = text.slice(xrefOffset)
    const entryMatches = [...xrefBody.matchAll(/(\d{10}) (\d{5}) ([fn]) /g)]
    expect(entryMatches).toHaveLength(6)
    expect(entryMatches[0][3]).toBe('f')

    for (let objNum = 1; objNum <= 5; objNum++) {
      const off = Number(entryMatches[objNum][1])
      expect(text.slice(off, off + `${objNum} 0 obj`.length)).toBe(`${objNum} 0 obj`)
    }
  })
})
