import { describe, expect, it } from 'vitest'
import {
  isLanguageSwitchPromoUrl,
  resolveTipPromoWebLink,
} from '@/lib/tip-promos/link'
import { generateEmailContentWithVotes, type TiptapDoc } from '@/lib/email/tiptap-to-html'

describe('isLanguageSwitchPromoUrl', () => {
  it('matches relative and same-origin openLangSwitch=1 or preferences URLs', () => {
    expect(isLanguageSwitchPromoUrl('/?openLangSwitch=1')).toBe(true)
    expect(isLanguageSwitchPromoUrl('/de?openLangSwitch=1')).toBe(true)
    expect(isLanguageSwitchPromoUrl('https://www.synthszr.com/?openLangSwitch=1')).toBe(true)
    expect(isLanguageSwitchPromoUrl('/newsletter/preferences')).toBe(true)
    expect(isLanguageSwitchPromoUrl('/en/newsletter/preferences')).toBe(true)
    expect(isLanguageSwitchPromoUrl('https://www.synthszr.com/de/newsletter/preferences')).toBe(true)
    expect(isLanguageSwitchPromoUrl('https://synthszr.vercel.app/?openLangSwitch=1')).toBe(true)
  })

  it('rejects external origins, non-language links, and unsafe schemes', () => {
    expect(isLanguageSwitchPromoUrl('https://evil.example/?openLangSwitch=1')).toBe(false)
    expect(isLanguageSwitchPromoUrl('https://evil.example/newsletter/preferences')).toBe(false)
    expect(isLanguageSwitchPromoUrl('https://www.synthszr.com/en/rankings/poster')).toBe(false)
    expect(isLanguageSwitchPromoUrl('//evil.example/?openLangSwitch=1')).toBe(false)
    expect(isLanguageSwitchPromoUrl('javascript:alert(1)')).toBe(false)
    expect(isLanguageSwitchPromoUrl('')).toBe(false)
  })
})

describe('resolveTipPromoWebLink', () => {
  it('routes /newsletter/preferences to the header language popup in the same tab', () => {
    expect(resolveTipPromoWebLink('/newsletter/preferences')).toEqual({
      href: '/?openLangSwitch=1',
      isExternal: false,
    })
    expect(resolveTipPromoWebLink('https://www.synthszr.com/de/newsletter/preferences')).toEqual({
      href: '/?openLangSwitch=1',
      isExternal: false,
    })
  })

  it('keeps same-origin openLangSwitch=1 links relative and in the same tab', () => {
    expect(resolveTipPromoWebLink('https://www.synthszr.com/?openLangSwitch=1')).toEqual({
      href: '/?openLangSwitch=1',
      isExternal: false,
    })
    expect(resolveTipPromoWebLink('/de?openLangSwitch=1')).toEqual({
      href: '/de?openLangSwitch=1',
      isExternal: false,
    })
  })

  it('leaves regular external and internal URLs untouched', () => {
    expect(resolveTipPromoWebLink('https://www.synthszr.com/en/rankings/poster')).toEqual({
      href: 'https://www.synthszr.com/en/rankings/poster',
      isExternal: true,
    })
    expect(resolveTipPromoWebLink('/de/referral')).toEqual({
      href: '/de/referral',
      isExternal: false,
    })
  })
})

describe('generateEmailContentWithVotes tipPromo language link', () => {
  const sampleDoc: TiptapDoc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'First Story' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Body paragraph.' }] },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Synthszr Take: Short commentary.' }],
      },
    ],
  }

  const basePromo = {
    headline: 'TIP OF THE DAY',
    body: 'SYNTHSZR is available in German, English, French, Czech, and Low German.',
    cta_label: 'You can change the language here.',
    gradient_from: '#9af700',
    gradient_to: '#00ffb0',
    gradient_direction: '135deg',
    text_color: '#1a1a0a',
    type: 'static' as const,
  }

  it('emits preferencesUrlPlaceholder for openLangSwitch=1 and /newsletter/preferences tip promos', async () => {
    const htmlFromPopupUrl = await generateEmailContentWithVotes(
      { content: sampleDoc, slug: 'test-post' },
      'https://www.synthszr.com',
      undefined,
      'en',
      undefined,
      { ...basePromo, link_url: 'https://www.synthszr.com/?openLangSwitch=1' },
      '{{REFERRAL_TOKEN}}',
      '{{PREFERENCES_URL}}',
    )
    expect(htmlFromPopupUrl).toContain('href="{{PREFERENCES_URL}}"')
    expect(htmlFromPopupUrl).not.toContain('openLangSwitch=1')

    const htmlFromPrefsPath = await generateEmailContentWithVotes(
      { content: sampleDoc, slug: 'test-post' },
      'https://www.synthszr.com',
      undefined,
      'de',
      undefined,
      { ...basePromo, link_url: '/newsletter/preferences' },
      '{{REFERRAL_TOKEN}}',
      '{{PREFERENCES_URL}}',
    )
    expect(htmlFromPrefsPath).toContain('href="{{PREFERENCES_URL}}"')
  })

  it('still blocks javascript: URLs even when preferencesUrlPlaceholder is provided', async () => {
    const html = await generateEmailContentWithVotes(
      { content: sampleDoc, slug: 'test-post' },
      'https://www.synthszr.com',
      undefined,
      'de',
      undefined,
      { ...basePromo, link_url: 'javascript:alert(1)' },
      '{{REFERRAL_TOKEN}}',
      '{{PREFERENCES_URL}}',
    )
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('{{PREFERENCES_URL}}')
  })
})
