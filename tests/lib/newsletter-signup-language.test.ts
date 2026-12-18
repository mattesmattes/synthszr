import { describe, expect, it } from 'vitest'
import {
  extractLocaleFromPathname,
  getSignupLanguageOptions,
} from '@/lib/newsletter/signup-language'

describe('extractLocaleFromPathname', () => {
  it('detects supported locale prefixes from paths', () => {
    expect(extractLocaleFromPathname('/de')).toBe('de')
    expect(extractLocaleFromPathname('/de/posts/ki-news')).toBe('de')
    expect(extractLocaleFromPathname('/en')).toBe('en')
    expect(extractLocaleFromPathname('/en/glossary/task-decomposition')).toBe('en')
    expect(extractLocaleFromPathname('/nds/posts/foo')).toBe('nds')
    expect(extractLocaleFromPathname('/cs/posts/foo')).toBe('cs')
    expect(extractLocaleFromPathname('/fr/posts/foo')).toBe('fr')
  })

  it('defaults to de when pathname has no locale prefix or is empty', () => {
    expect(extractLocaleFromPathname('/')).toBe('de')
    expect(extractLocaleFromPathname('')).toBe('de')
    expect(extractLocaleFromPathname(null)).toBe('de')
    expect(extractLocaleFromPathname(undefined)).toBe('de')
    expect(extractLocaleFromPathname('/admin/subscribers')).toBe('de')
  })
})

describe('getSignupLanguageOptions', () => {
  it('offers Deutsch and English on de and en pages', () => {
    expect(getSignupLanguageOptions('de')).toEqual([
      { code: 'de', label: 'Deutsch' },
      { code: 'en', label: 'English' },
    ])
    expect(getSignupLanguageOptions('en')).toEqual([
      { code: 'de', label: 'Deutsch' },
      { code: 'en', label: 'English' },
    ])
  })

  it('keeps Deutsch and English first and appends extra regional/localized editions when active', () => {
    expect(getSignupLanguageOptions('nds')).toEqual([
      { code: 'de', label: 'Deutsch' },
      { code: 'en', label: 'English' },
      { code: 'nds', label: 'Plattdüütsch' },
    ])
    expect(getSignupLanguageOptions('cs')).toEqual([
      { code: 'de', label: 'Deutsch' },
      { code: 'en', label: 'English' },
      { code: 'cs', label: 'Čeština' },
    ])
  })
})
