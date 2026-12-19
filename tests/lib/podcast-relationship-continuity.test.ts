import { describe, expect, it } from 'vitest'
import {
  buildMemoryBrief,
  buildRelationshipContinuityBrief,
  normalizeMemoryRow,
  type EpisodeMemoryRow,
} from '@/lib/podcast/memory'
import { buildDirectorPrompt, parseRegieFill } from '@/lib/podcast/regie/director'
import { renderRegieSection, textureDeviceNotes } from '@/lib/podcast/regie/render'
import { sampleRegie } from '@/lib/podcast/regie/sampler'
import { buildTexturePrompt } from '@/lib/podcast/texture-pass'

const baseMemory: EpisodeMemoryRow = {
  id: 'm1',
  episode_number: 415,
  recorded_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  topics_covered: ['OpenAI benchmark'],
  host_positions: [{ topic: 'OpenAI', stance: 'Overstated the win' }],
  guest_positions: [{ topic: 'OpenAI', stance: 'Margins matter more' }],
  running_gags_introduced: ['uptime joke'],
  running_gags_called_back: [],
  key_moments: ['Quiet beat after the uptime jab'],
  relationship_shift: 'After arguing sharply, Synthesizer dropped the bluster and admitted Emma was right in Episode 415.',
  open_threads: ['Bet: loser concedes in a deadpan voice tomorrow (Episode 415)'],
  tone_summary: 'Sharp with a real shift toward trust',
}

describe('normalizeMemoryRow relationship fields', () => {
  it('defaults missing relationship_shift and open_threads for legacy/RPC rows', () => {
    const row = normalizeMemoryRow({
      id: 'legacy',
      episode_number: 300,
      recorded_at: '2026-09-01T08:00:00Z',
    })
    expect(row.relationship_shift).toBeNull()
    expect(row.open_threads).toEqual([])
  })

  it('trims relationship_shift and keeps open_threads', () => {
    const row = normalizeMemoryRow({
      id: 'new',
      episode_number: 416,
      recorded_at: '2026-12-19T08:00:00Z',
      relationship_shift: '  A real step closer  ',
      open_threads: ['Follow up on the coffee bet'],
    })
    expect(row.relationship_shift).toBe('A real step closer')
    expect(row.open_threads).toEqual(['Follow up on the coffee bet'])
  })
})

describe('buildRelationshipContinuityBrief & buildMemoryBrief', () => {
  it('renders shifts and open threads without leaking episode numbers', () => {
    const arc = buildRelationshipContinuityBrief([baseMemory], 'en')
    expect(arc).toContain('RECENT RELATIONSHIP SHIFTS')
    expect(arc).toContain('OPEN RELATIONSHIP THREADS')
    expect(arc).toContain('dropped the bluster')
    expect(arc).toContain('Bet: loser concedes')
    expect(arc).not.toMatch(/Episode 415/)

    const deArc = buildRelationshipContinuityBrief([baseMemory], 'de')
    expect(deArc).toContain('BEZIEHUNGSENTWICKLUNG DER LETZTEN FOLGEN')
    expect(deArc).toContain('OFFENE FÄDEN / WETTEN / VERSPRECHEN')
  })

  it('returns empty string when no relationship shifts or open threads exist', () => {
    const empty = normalizeMemoryRow({ id: 'x', episode_number: 1, recorded_at: '2026-12-01T08:00:00Z' })
    expect(buildRelationshipContinuityBrief([empty], 'de')).toBe('')
  })

  it('includes relationship arc and multi-line callback mandate in buildMemoryBrief', () => {
    const brief = buildMemoryBrief([baseMemory], [], { locale: 'en' })
    expect(brief).toContain('RELATIONSHIP ARC & OPEN THREADS')
    expect(brief).toContain('BEZIEHUNGS-RÜCKBEZUG (PFLICHT)')
    expect(brief).toContain('länger als 4 Zeilen')
  })
})

describe('director, render, and texture pass relationship support', () => {
  const coords = sampleRegie([], { date: '2026-12-19', postId: 'p1' })
  const content = 'Nvidia announced a new architecture. Google changed migration defaults.'

  it('injects relationshipContext into buildDirectorPrompt when provided', () => {
    const prompt = buildDirectorPrompt({
      title: 'Daily Tech',
      content,
      coords,
      relationshipContext: 'OPEN THREAD: loser concedes tomorrow.',
    })
    expect(prompt).toContain('Ongoing relationship continuity between Emma and Synthesizer')
    expect(prompt).toContain('relationship_beat')
    expect(prompt).toContain('loser concedes tomorrow')
  })

  it('parses relationship_beat in parseRegieFill and accepts fill with only relationship_beat', () => {
    const fill = parseRegieFill({
      relationship_beat: {
        story: 'Google migration',
        idea: 'Emma reminds Synthesizer of yesterday’s concession and lets the banter unfold over six lines.',
      },
    }, { content, coords })
    expect(fill?.relationshipBeat).toEqual({
      story: 'Google migration',
      idea: 'Emma reminds Synthesizer of yesterday’s concession and lets the banter unfold over six lines.',
    })
  })

  it('renders relationshipBeat in renderRegieSection and protects it in textureDeviceNotes', () => {
    const fill = {
      fight: null,
      rants: [],
      devicePlans: [],
      quickStories: [],
      segmentPlan: null,
      relationshipBeat: {
        story: 'Google migration',
        idea: 'Pick up yesterday’s tension across 6+ lines.',
      },
    }
    expect(renderRegieSection(coords, fill, 'en')).toContain('Relationship beat (may run 5–10+ lines)')
    expect(renderRegieSection(coords, fill, 'de')).toContain('Beziehungs-Beat (darf sich über 5–10+ Zeilen entfalten)')
    expect(textureDeviceNotes(coords, fill, 'en').join('\n')).toContain('preserve this multi-line exchange (5–10+ lines)')
  })

  it('protects extended relationship exchanges in buildTexturePrompt', () => {
    const { system } = buildTexturePrompt('HOST: Hi\nGUEST: Hello', {
      lang: 'en',
      worn: { phrases: [], shortLines: [], directions: [] },
      coarseness: 'mild',
    })
    expect(system).toContain('Extended relationship exchanges and callbacks to previous episodes')
  })
})
