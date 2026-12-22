/**
 * Welche Techmeme-Stories werden „Thema des Tages"?
 *
 * BETREIBER-VORGABE 2026-08-13: Die fünf obersten Stories, vollautomatisch bis
 * in den Post.
 *
 * DIE FALLE: Der Job läuft alle vier Stunden. Markierte jeder Lauf einfach „die
 * obersten fünf", stünden nach sechs Läufen bis zu dreißig Themen im Tagespost.
 * Bereits vorgemerkte Themen müssen deshalb mitzählen.
 */
import { describe, expect, it } from 'vitest'
import {
  pickTopicStories,
  reconcileTopicStories,
  TOPIC_STORY_LIMIT,
  type ActiveTopicStory,
} from '@/lib/techmeme/topic-selection'

describe('pickTopicStories', () => {
  it('nimmt die obersten fuenf, wenn noch nichts vorgemerkt ist', () => {
    const stories = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect([...pickTopicStories(stories, new Set())]).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('zaehlt bereits vorgemerkte Themen mit', () => {
    // Sonst haette der Tagespost nach sechs Laeufen dreissig Themen.
    const aktiv = new Set(['x', 'y', 'z'])
    const gewaehlt = pickTopicStories(['a', 'b', 'c', 'd'], aktiv)
    expect(gewaehlt.size).toBe(TOPIC_STORY_LIMIT)
    expect(gewaehlt.has('x')).toBe(true)
    expect([...gewaehlt].filter((k) => !aktiv.has(k))).toEqual(['a', 'b'])
  })

  it('nimmt nichts Neues auf, wenn das Soll schon erfuellt ist', () => {
    const aktiv = new Set(['v', 'w', 'x', 'y', 'z'])
    const gewaehlt = pickTopicStories(['a', 'b'], aktiv)
    expect(gewaehlt).toEqual(aktiv)
  })

  it('behaelt ein vorgemerktes Thema, das weiter oben steht', () => {
    // Eine Story, die schon Thema ist, bleibt es — auch wenn sie inzwischen
    // nach unten gerutscht ist. Sonst verloere der Post auf halbem Weg einen
    // Abschnitt, dessen Quellen schon geschrieben sind.
    const aktiv = new Set(['c'])
    const gewaehlt = pickTopicStories(['a', 'b', 'c', 'd', 'e', 'f'], aktiv)
    expect(gewaehlt.has('c')).toBe(true)
    expect(gewaehlt.size).toBe(TOPIC_STORY_LIMIT)
  })

  it('waehlt nur aus den obersten Stories — nicht aus der ganzen Liste', () => {
    // „Top 5" heisst oben, nicht „die ersten fuenf, die noch frei sind".
    // Stuenden schon vier Themen fest, duerfte nicht Platz 20 nachruecken.
    const aktiv = new Set(['p', 'q', 'r', 's'])
    const gewaehlt = pickTopicStories(['a', 'b', 'c', 'd', 'e', 'f'], aktiv)
    expect([...gewaehlt].filter((k) => !aktiv.has(k))).toEqual(['a'])
  })

  it('kommt mit leerer Liste klar', () => {
    expect(pickTopicStories([], new Set()).size).toBe(0)
  })
})

describe('reconcileTopicStories', () => {
  const auto = (storyKey: string, maxScore: number, newestAt: string): ActiveTopicStory => ({
    storyKey,
    pinned: false,
    maxScore,
    newestAt,
  })
  const pinned = (storyKey: string, maxScore = 8, newestAt = '2026-12-21T08:00:00Z'): ActiveTopicStory => ({
    storyKey,
    pinned: true,
    maxScore,
    newestAt,
  })

  it('ersetzt veraltete Auto-Topics durch neue Top-5-Stories', () => {
    const active = [
      auto('old-1', 9, '2026-12-21T08:00:00Z'),
      auto('old-2', 8.5, '2026-12-21T08:00:00Z'),
      auto('old-3', 8, '2026-12-21T08:00:00Z'),
      auto('old-4', 7.5, '2026-12-21T08:00:00Z'),
      auto('old-5', 7, '2026-12-21T08:00:00Z'),
    ]
    const { keep, demote } = reconcileTopicStories(['new-1', 'new-2', 'new-3', 'new-4', 'new-5', 'new-6'], active)
    expect([...keep]).toEqual(['new-1', 'new-2', 'new-3', 'new-4', 'new-5'])
    expect([...demote].sort()).toEqual(['old-1', 'old-2', 'old-3', 'old-4', 'old-5'])
  })

  it('schuetzt gepinnte Operator-Topics vor Verdraengung', () => {
    const active = [
      pinned('manual-1'),
      pinned('manual-2'),
      auto('old-1', 9, '2026-12-21T08:00:00Z'),
      auto('old-2', 8, '2026-12-21T08:00:00Z'),
      auto('old-3', 7, '2026-12-21T08:00:00Z'),
    ]
    const { keep, demote } = reconcileTopicStories(['new-1', 'new-2', 'new-3', 'new-4'], active)
    expect([...keep]).toEqual(['manual-1', 'manual-2', 'new-1', 'new-2', 'new-3'])
    expect([...demote].sort()).toEqual(['old-1', 'old-2', 'old-3'])
  })

  it('behaelt aktive Auto-Topics, die weiterhin in den Top 5 stehen', () => {
    const active = [
      auto('stay', 9.5, '2026-12-21T10:00:00Z'),
      auto('drop', 9, '2026-12-21T08:00:00Z'),
    ]
    const { keep, demote } = reconcileTopicStories(['new-1', 'stay', 'new-2', 'new-3', 'new-4'], active)
    expect(keep.has('stay')).toBe(true)
    expect(keep.size).toBe(TOPIC_STORY_LIMIT)
    expect([...demote]).toEqual(['drop'])
  })

  it('fuellt bei weniger als 5 aktuellen Stories mit den staerksten bisherigen Auto-Topics auf', () => {
    const active = [
      auto('old-weak', 6.5, '2026-12-21T12:00:00Z'),
      auto('old-strong', 9.8, '2026-12-21T08:00:00Z'),
      auto('old-tie-older', 9.0, '2026-12-21T09:00:00Z'),
      auto('old-tie-newer', 9.0, '2026-12-21T11:00:00Z'),
    ]
    const { keep, demote } = reconcileTopicStories(['new-1', 'new-2'], active)
    expect([...keep]).toEqual(['new-1', 'new-2', 'old-strong', 'old-tie-newer', 'old-tie-older'])
    expect([...demote]).toEqual(['old-weak'])
  })

  it('respektiert mehr als 5 gepinnte Topics ohne Demotion', () => {
    const active = [
      pinned('p1'),
      pinned('p2'),
      pinned('p3'),
      pinned('p4'),
      pinned('p5'),
      pinned('p6'),
      auto('old-auto', 9, '2026-12-21T08:00:00Z'),
    ]
    const { keep, demote } = reconcileTopicStories(['new-1', 'new-2'], active)
    expect(keep.size).toBe(6)
    for (const k of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) expect(keep.has(k)).toBe(true)
    expect([...demote]).toEqual(['old-auto'])
  })
})
