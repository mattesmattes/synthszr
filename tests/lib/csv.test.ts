import { describe, it, expect } from 'vitest'
import { escapeCsvCell } from '@/lib/utils/csv'

describe('escapeCsvCell (#11 CSV Formula Injection)', () => {
  it('neutralizes formula prefixes = + - @ tab CR including after leading spaces', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"')
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"')
    expect(escapeCsvCell('-2+3')).toBe('"\'-2+3"')
    expect(escapeCsvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"')
    expect(escapeCsvCell('\t=1')).toBe('"\'\t=1"')
    expect(escapeCsvCell('  =IMPORTXML("...")')).toBe('"\'  =IMPORTXML(""..."")"')
  })

  it('escapes double quotes cleanly without modifying normal text', () => {
    expect(escapeCsvCell('Max "M." Mustermann')).toBe('"""Max ""M."" Mustermann"""'.replace(/^"""/, '"').replace(/"""$/, '"'))
    expect(escapeCsvCell('Max "M." Mustermann')).toBe('"Max ""M."" Mustermann"')
    expect(escapeCsvCell('alice@example.com')).toBe('"alice@example.com"')
  })
})
