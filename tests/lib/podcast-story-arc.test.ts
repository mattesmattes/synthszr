import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  buildStoryArcBrief,
  buildStoryArcDirectorContext,
  buildStoryArcTextureNote,
  getActiveStoryArc,
} from '@/lib/podcast/story-arc'

describe('Story-Arc: OpenAI TTS Sunset → Neudefinition → Neustart 2027', () => {
  it('ist außerhalb des Zeitraums 2026-12-19..2027-01-03 inaktiv', () => {
    for (const date of ['2026-12-18', '2027-01-04', new Date('2026-12-18T23:59:59Z'), new Date('2027-01-04T00:00:00Z')]) {
      expect(getActiveStoryArc(date)).toBeNull()
      expect(buildStoryArcBrief(date, 'de')).toBe('')
      expect(buildStoryArcBrief(date, 'en')).toBe('')
      expect(buildStoryArcDirectorContext(date)).toBe('')
      expect(buildStoryArcTextureNote(date, 'de')).toBe('')
      expect(buildStoryArcTextureNote(date, 'en')).toBe('')
    }
  })

  it('steuert 2026-12-19 bis 2026-12-25 (7 Tage) die mittlere Identitätskrise nach dem Stimmenwechsel', () => {
    const day1 = getActiveStoryArc('2026-12-19')
    expect(day1).toEqual({
      id: 'tts-sunset-2026',
      phase: 'identity_crisis',
      date: '2026-12-19',
      dayInPhase: 1,
      totalDaysInPhase: 7,
      isNewYearsEve: false,
    })

    const day7 = getActiveStoryArc(new Date('2026-12-25T12:00:00Z'))
    expect(day7?.phase).toBe('identity_crisis')
    expect(day7?.dayInPhase).toBe(7)
    expect(day7?.totalDaysInPhase).toBe(7)
    expect(day7?.isNewYearsEve).toBe(false)

    const briefDe1 = buildStoryArcBrief('2026-12-19', 'de')
    expect(briefDe1).toMatch(/OpenAI/)
    expect(briefDe1).toMatch(/TTS-Modell/)
    expect(briefDe1).toMatch(/Identitätskrise/)
    expect(briefDe1).toMatch(/Fast-Reset.*NICHT ganz bei Null/i)
    expect(briefDe1).toMatch(/TAG 1 VON 7/)

    const briefDe5 = buildStoryArcBrief('2026-12-23', 'de')
    expect(briefDe5).toMatch(/TAG 5 VON 7/)
    expect(briefDe5).toMatch(/Chance/)

    const briefEn = buildStoryArcBrief('2026-12-19', 'en')
    expect(briefEn).toMatch(/OpenAI/)
    expect(briefEn).toMatch(/voice switch/i)
    expect(briefEn).toMatch(/identity crisis/i)
    expect(briefEn).toMatch(/not back to zero/i)

    expect(buildStoryArcDirectorContext('2026-12-19')).toMatch(/identity crisis/i)
    expect(buildStoryArcTextureNote('2026-12-19', 'de')).toMatch(/Identitätskrise/)
    expect(buildStoryArcTextureNote('2026-12-19', 'en')).toMatch(/identity crisis/i)
  })

  it('steuert 2026-12-26 bis 2026-12-31 die Neudefinition bis Silvester', () => {
    const start = getActiveStoryArc('2026-12-26')
    expect(start).toEqual({
      id: 'tts-sunset-2026',
      phase: 'redefining',
      date: '2026-12-26',
      dayInPhase: 1,
      totalDaysInPhase: 6,
      isNewYearsEve: false,
    })

    const nye = getActiveStoryArc('2026-12-31')
    expect(nye).toEqual({
      id: 'tts-sunset-2026',
      phase: 'redefining',
      date: '2026-12-31',
      dayInPhase: 6,
      totalDaysInPhase: 6,
      isNewYearsEve: true,
    })

    const briefDe = buildStoryArcBrief('2026-12-26', 'de')
    expect(briefDe).toMatch(/neu zu definieren/)
    expect(briefDe).toMatch(/neu kennenzulernen/)
    expect(briefDe).not.toMatch(/heute ist der 31\. Dezember/)

    const briefDeNye = buildStoryArcBrief('2026-12-31', 'de')
    expect(briefDeNye).toMatch(/Silvester/)
    expect(briefDeNye).toMatch(/2027/)

    const briefEnNye = buildStoryArcBrief('2026-12-31', 'en')
    expect(briefEnNye).toMatch(/New Year's Eve/i)
    expect(briefEnNye).toMatch(/2027/)

    expect(buildStoryArcDirectorContext('2026-12-31')).toMatch(/New Year's Eve/i)
    expect(buildStoryArcTextureNote('2026-12-31', 'de')).toMatch(/Silvester/)
    expect(buildStoryArcTextureNote('2026-12-31', 'en')).toMatch(/New Year's Eve/i)
  })

  it('steuert 2027-01-01 bis 2027-01-03 den optimistischen Neustart ins Jahr 2027', () => {
    expect(getActiveStoryArc('2027-01-01')?.phase).toBe('new_year_restart')
    expect(getActiveStoryArc('2027-01-03')).toEqual({
      id: 'tts-sunset-2026',
      phase: 'new_year_restart',
      date: '2027-01-03',
      dayInPhase: 3,
      totalDaysInPhase: 3,
      isNewYearsEve: false,
    })

    expect(buildStoryArcBrief('2027-01-01', 'de')).toMatch(/Optimistischer Neustart ins Jahr 2027/i)
    expect(buildStoryArcBrief('2027-01-01', 'en')).toMatch(/Optimistic fresh start into 2027/i)
    expect(buildStoryArcDirectorContext('2027-01-01')).toMatch(/optimistic/i)
    expect(buildStoryArcTextureNote('2027-01-01', 'de')).toMatch(/2027/)
    expect(buildStoryArcTextureNote('2027-01-01', 'en')).toMatch(/2027/)
  })

  it('ist in app/api/podcast/generate-script/route.ts vollständig eingebunden', () => {
    const route = readFileSync('app/api/podcast/generate-script/route.ts', 'utf-8')
    expect(route).toContain('buildStoryArcBrief')
    expect(route).toContain('buildStoryArcDirectorContext')
    expect(route).toContain('buildStoryArcTextureNote')
    expect(route).toContain('getActiveStoryArc')
  })
})
