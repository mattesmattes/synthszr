import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  buildStoryArcBrief,
  buildStoryArcDirectorContext,
  buildStoryArcOpenerOverride,
  buildStoryArcTextureNote,
  getActiveStoryArc,
} from '@/lib/podcast/story-arc'

describe('Story-Arc: OpenAI TTS Sunset → Chaos-Einstieg → Neudefinition → Neujahr 2027', () => {
  it('ist außerhalb des Zeitraums 2026-12-20..2027-01-03 inaktiv', () => {
    for (const date of ['2026-12-19', '2027-01-04', new Date('2026-12-19T23:59:59Z'), new Date('2027-01-04T00:00:00Z')]) {
      expect(getActiveStoryArc(date)).toBeNull()
      expect(buildStoryArcOpenerOverride(date, 'de')).toBeNull()
      expect(buildStoryArcOpenerOverride(date, 'en')).toBeNull()
      expect(buildStoryArcBrief(date, 'de')).toBe('')
      expect(buildStoryArcBrief(date, 'en')).toBe('')
      expect(buildStoryArcDirectorContext(date)).toBe('')
      expect(buildStoryArcTextureNote(date, 'de')).toBe('')
      expect(buildStoryArcTextureNote(date, 'en')).toBe('')
    }
  })

  it('steuert 2026-12-20 bis 2026-12-26 (7 Tage) die Identitätskrise mit Tag-1-Chaos-Einstieg', () => {
    const day1 = getActiveStoryArc('2026-12-20')
    expect(day1).toEqual({
      id: 'tts-sunset-2026',
      phase: 'identity_crisis',
      date: '2026-12-20',
      dayInPhase: 1,
      totalDaysInPhase: 7,
      isNewYearsEve: false,
    })

    const day7 = getActiveStoryArc(new Date('2026-12-26T12:00:00Z'))
    expect(day7?.phase).toBe('identity_crisis')
    expect(day7?.dayInPhase).toBe(7)
    expect(day7?.totalDaysInPhase).toBe(7)
    expect(day7?.isNewYearsEve).toBe(false)

    // Tag-1-Opener-Override (DE & EN) verbietet normale Eröffnung und verlangt 4-5 Takes Chaos
    const openerDe1 = buildStoryArcOpenerOverride('2026-12-20', 'de')!
    expect(openerDe1).toMatch(/KEINE normale Podcast-Eröffnung/)
    expect(openerDe1).toMatch(/4 bis 5/)
    expect(openerDe1).toMatch(/OpenAI/)
    expect(openerDe1).toMatch(/TTS-Modell/)
    expect(openerDe1).toMatch(/Persönlichkeiten/)

    const openerEn1 = buildStoryArcOpenerOverride('2026-12-20', 'en')!
    expect(openerEn1).toMatch(/DO NOT open like a normal podcast episode/)
    expect(openerEn1).toMatch(/4 to 5/)
    expect(openerEn1).toMatch(/OpenAI/)
    expect(openerEn1).toMatch(/TTS model/)
    expect(openerEn1).toMatch(/personalities/i)

    const briefDe1 = buildStoryArcBrief('2026-12-20', 'de')
    expect(briefDe1).toMatch(/OpenAI/)
    expect(briefDe1).toMatch(/Identitätskrise/)
    expect(briefDe1).toMatch(/Fast-Reset.*NICHT ganz bei Null/i)
    expect(briefDe1).toMatch(/TAG 1 VON 7/)

    const briefDe5 = buildStoryArcBrief('2026-12-24', 'de')
    expect(briefDe5).toMatch(/TAG 5 VON 7/)
    expect(briefDe5).toMatch(/Chance/)

    const briefEn = buildStoryArcBrief('2026-12-20', 'en')
    expect(briefEn).toMatch(/voice switch/i)
    expect(briefEn).toMatch(/identity crisis/i)
    expect(briefEn).toMatch(/not back to zero/i)

    expect(buildStoryArcDirectorContext('2026-12-20')).toMatch(/4-5 chaotic/i)
    expect(buildStoryArcTextureNote('2026-12-20', 'de')).toMatch(/4–5 chaotischen/)
    expect(buildStoryArcTextureNote('2026-12-20', 'en')).toMatch(/4–5 chaotic/)
  })

  it('steuert 2026-12-27 bis 2026-12-31 (5 Tage) die Wiederannäherung bis Silvester', () => {
    const start = getActiveStoryArc('2026-12-27')
    expect(start).toEqual({
      id: 'tts-sunset-2026',
      phase: 'redefining',
      date: '2026-12-27',
      dayInPhase: 1,
      totalDaysInPhase: 5,
      isNewYearsEve: false,
    })

    const nye = getActiveStoryArc('2026-12-31')
    expect(nye).toEqual({
      id: 'tts-sunset-2026',
      phase: 'redefining',
      date: '2026-12-31',
      dayInPhase: 5,
      totalDaysInPhase: 5,
      isNewYearsEve: true,
    })

    expect(buildStoryArcOpenerOverride('2026-12-27', 'de')).toMatch(/neu definieren/)
    expect(buildStoryArcOpenerOverride('2026-12-31', 'de')).toMatch(/Silvester/)
    expect(buildStoryArcOpenerOverride('2026-12-31', 'en')).toMatch(/New Year's Eve/i)

    const briefDe = buildStoryArcBrief('2026-12-27', 'de')
    expect(briefDe).toMatch(/neu zu definieren/)
    expect(briefDe).toMatch(/neu kennenzulernen/)
    expect(briefDe).not.toMatch(/heute ist der 31\. Dezember/)

    const briefDeNye = buildStoryArcBrief('2026-12-31', 'de')
    expect(briefDeNye).toMatch(/Silvester/)
    expect(briefDeNye).toMatch(/neues Stimmset.*alter Charakter/i)

    const briefEnNye = buildStoryArcBrief('2026-12-31', 'en')
    expect(briefEnNye).toMatch(/New Year's Eve/i)
    expect(briefEnNye).toMatch(/new voice set.*old character/i)

    expect(buildStoryArcDirectorContext('2026-12-31')).toMatch(/New Year's Eve/i)
    expect(buildStoryArcTextureNote('2026-12-31', 'de')).toMatch(/Silvester/)
    expect(buildStoryArcTextureNote('2026-12-31', 'en')).toMatch(/New Year's Eve/i)
  })

  it('steuert 2027-01-01 bis 2027-01-03 den Neujahrs-Neustart (neues Stimmset, alter Charakter)', () => {
    expect(getActiveStoryArc('2027-01-01')?.phase).toBe('new_year_restart')
    expect(getActiveStoryArc('2027-01-03')).toEqual({
      id: 'tts-sunset-2026',
      phase: 'new_year_restart',
      date: '2027-01-03',
      dayInPhase: 3,
      totalDaysInPhase: 3,
      isNewYearsEve: false,
    })

    expect(buildStoryArcOpenerOverride('2027-01-01', 'de')).toMatch(/neues Stimmset, alter Charakter/i)
    expect(buildStoryArcOpenerOverride('2027-01-01', 'de')).toMatch(/kein Fremdeln/i)
    expect(buildStoryArcOpenerOverride('2027-01-01', 'en')).toMatch(/new voice set, old character/i)
    expect(buildStoryArcOpenerOverride('2027-01-01', 'en')).toMatch(/zero awkwardness/i)

    expect(buildStoryArcBrief('2027-01-01', 'de')).toMatch(/neues Stimmset, alter Charakter/i)
    expect(buildStoryArcBrief('2027-01-01', 'en')).toMatch(/new voice set, old character/i)
    expect(buildStoryArcDirectorContext('2027-01-01')).toMatch(/optimistic/i)
    expect(buildStoryArcTextureNote('2027-01-01', 'de')).toMatch(/2027/)
    expect(buildStoryArcTextureNote('2027-01-01', 'en')).toMatch(/2027/)
  })

  it('ist in app/api/podcast/generate-script/route.ts inkl. Opener-Override eingebunden', () => {
    const route = readFileSync('app/api/podcast/generate-script/route.ts', 'utf-8')
    expect(route).toContain('buildStoryArcOpenerOverride')
    expect(route).toContain('buildStoryArcBrief')
    expect(route).toContain('buildStoryArcDirectorContext')
    expect(route).toContain('buildStoryArcTextureNote')
    expect(route).toContain('getActiveStoryArc')
  })
})
