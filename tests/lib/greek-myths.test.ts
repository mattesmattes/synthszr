import { describe, expect, it } from 'vitest'
import {
  GREEK_HEROIC_MYTHS,
  detectStoryThemes,
  formatMythPaletteBlock,
  injectMythPalette,
  pickMythCandidatesForStory,
} from '@/lib/images/greek-myths'

function seededRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 0x100000000
  }
}

describe('greek-myths catalog', () => {
  it('contains at least 50 unique, well-formed heroic episodes', () => {
    expect(GREEK_HEROIC_MYTHS.length).toBeGreaterThanOrEqual(50)
    const ids = new Set(GREEK_HEROIC_MYTHS.map((m) => m.id))
    expect(ids.size).toBe(GREEK_HEROIC_MYTHS.length)

    for (const myth of GREEK_HEROIC_MYTHS) {
      expect(myth.id.trim().length).toBeGreaterThan(2)
      expect(myth.title.trim().length).toBeGreaterThan(4)
      expect(myth.scene.trim().length).toBeGreaterThan(30)
      expect(myth.themes.length).toBeGreaterThan(0)
    }
  })

  it('balances combat and non-combat myths (>= 30% each)', () => {
    const combat = GREEK_HEROIC_MYTHS.filter((m) => m.isCombat).length
    const nonCombat = GREEK_HEROIC_MYTHS.filter((m) => !m.isCombat).length
    expect(combat / GREEK_HEROIC_MYTHS.length).toBeGreaterThanOrEqual(0.3)
    expect(nonCombat / GREEK_HEROIC_MYTHS.length).toBeGreaterThanOrEqual(0.3)
  })

  it('contains zero tabletop / workbench clichés in any scene description', () => {
    const banned = /\b(table|workbench|desk|boardroom|conference)\b/i
    for (const myth of GREEK_HEROIC_MYTHS) {
      expect(myth.scene, `Myth "${myth.id}" used banned cliché`).not.toMatch(banned)
    }
  })

  it('detects themes across typical DE/EN tech news stories', () => {
    expect(detectStoryThemes('Kritische Sicherheitslücke und Prompt Injection Angriff auf KI-Agent')).toEqual(
      expect.arrayContaining(['security', 'automation']),
    )
    expect(detectStoryThemes('EU-Gericht verhängt Verbot und Kartellstrafe gegen Big Tech Monopol')).toEqual(
      expect.arrayContaining(['regulation', 'monopoly']),
    )
    expect(detectStoryThemes('New data center grid power buildout for Nvidia GPU clusters')).toEqual(
      expect.arrayContaining(['infrastructure', 'scaling']),
    )
    expect(detectStoryThemes('OpenAI launches new Claude rival model breaking benchmark records')).toEqual(
      expect.arrayContaining(['breakthrough', 'rivalry']),
    )
    expect(detectStoryThemes('Analysten warnen vor KI-Blase, Überbewertung und Crash-Risiko')).toEqual(
      expect.arrayContaining(['warning', 'hubris']),
    )
  })

  it('rotates through 40 unique myths across 8 consecutive stories with shared excludeIds', () => {
    const rng = seededRng(42)
    const used = new Set<string>()
    const allPicked: string[] = []
    const stories = [
      'Cyberattack targets cloud API keys',
      'New humanoid robot ships for factory automation',
      'Antitrust lawsuit forces app store policy change',
      'Power grid struggles with hyperscale data center growth',
      'Startup raises billion-dollar funding partnership deal',
      'Voice model launches with real-time latency breakthrough',
      'Warnings mount over AI bubble and overvaluation risk',
      'Founders exit legacy vendor to build open-source rival',
    ]

    for (const story of stories) {
      const picks = pickMythCandidatesForStory(story, { count: 5, excludeIds: used, random: rng })
      expect(picks).toHaveLength(5)
      for (const p of picks) {
        expect(used.has(p.id)).toBe(false)
        used.add(p.id)
        allPicked.push(p.id)
      }
      // Every palette offers both combat and non-combat heroic options
      expect(picks.some((p) => p.isCombat)).toBe(true)
      expect(picks.some((p) => !p.isCombat)).toBe(true)
    }

    expect(new Set(allPicked).size).toBe(40)
  })

  it('falls back cleanly to the full pool once excludeIds exhausts available myths', () => {
    const allIds = new Set(GREEK_HEROIC_MYTHS.map((m) => m.id))
    const picks = pickMythCandidatesForStory('AI model release', {
      count: 5,
      excludeIds: allIds,
      random: seededRng(7),
    })
    expect(picks).toHaveLength(5)
  })

  it('injects myth palette via placeholder, before STYLE:, or appended as fallback', () => {
    const block = formatMythPaletteBlock(GREEK_HEROIC_MYTHS.slice(0, 2))
    expect(block).toContain('HEROIC MYTH CANDIDATES FOR THIS STORY')
    expect(block).toContain('NEVER default to figures around a table')

    const withPlaceholder = injectMythPalette('STORY: X\n{mythPalette}\nSTYLE:\n- Bold', block)
    expect(withPlaceholder).not.toContain('{mythPalette}')
    expect(withPlaceholder.indexOf(block)).toBeLessThan(withPlaceholder.indexOf('STYLE:'))

    const withStyle = injectMythPalette('STORY: X\n\nSTYLE:\n- Bold', block)
    expect(withStyle.indexOf(block)).toBeLessThan(withStyle.indexOf('STYLE:'))

    const fallback = injectMythPalette('STORY: X', block)
    expect(fallback.endsWith(block)).toBe(true)
  })
})
