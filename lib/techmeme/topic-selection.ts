/**
 * Welche Techmeme-Stories werden „Thema des Tages"?
 *
 * BETREIBER-VORGABE 2026-08-13: Die fünf obersten Stories, vollautomatisch bis
 * in den Post.
 *
 * DIE FALLE, DIE DIESE DATEI VERHINDERT: Der Job läuft alle vier Stunden.
 * Markierte jeder Lauf schlicht „die obersten fünf", stünden nach sechs Läufen
 * bis zu dreißig Leitartikel im Tagespost — jeder bis zu 25 Sätze lang.
 * Bereits vorgemerkte Themen zählen deshalb mit.
 */

/** Wie viele Bündel-Themen der Tagespost höchstens trägt. */
export const TOPIC_STORY_LIMIT = 5

/**
 * Die Story-Schlüssel, die als Thema gelten sollen.
 *
 * @param storyKeys  Schlüssel der aktuellen Stories, in Techmemes Reihenfolge.
 * @param aktiv      Schlüssel, die bereits als Thema vorgemerkt sind.
 *
 * Vorgemerkte Themen BLEIBEN, auch wenn ihre Story inzwischen nach unten
 * gerutscht ist: Sonst verlöre der Post auf halbem Weg einen Abschnitt, dessen
 * Quellen schon geschrieben sind.
 *
 * Aufgefüllt wird nur aus den OBERSTEN Stories — „Top 5" heißt oben, nicht „die
 * ersten fünf, die noch frei sind". Stünden vier Themen fest, dürfte nicht
 * Platz 20 nachrücken.
 */
export function pickTopicStories(storyKeys: string[], aktiv: Set<string>): Set<string> {
  const gewaehlt = new Set(aktiv)

  for (const key of storyKeys.slice(0, TOPIC_STORY_LIMIT)) {
    if (gewaehlt.size >= TOPIC_STORY_LIMIT) break
    gewaehlt.add(key)
  }
  return gewaehlt
}

export interface ActiveTopicStory {
  storyKey: string
  pinned: boolean
  maxScore: number
  newestAt: string
}

/**
 * Gleicht bestehende „Thema des Tages"-Slots mit den aktuellen Top-5-Stories ab.
 *
 * - Gepinnte Stories (Operator-/Agent-Auswahl oder Nicht-Techmeme-Herkunft)
 *   werden NIE verdrängt.
 * - Aktuelle Top-5-Stories dürfen ältere, nicht-gepinnte Auto-Topics ablösen,
 *   damit abendliche Breaking-News-Launches (z. B. US-Zeitzone) nicht 24h lang
 *   von Vormittags-Stories ausgesperrt bleiben.
 * - Fehlen in einem ruhigen Lauf < 5 aktuelle Stories, bleiben die stärksten
 *   bisherigen Auto-Topics (Score DESC, dann newestAt DESC) erhalten.
 */
export function reconcileTopicStories(
  storyKeys: string[],
  activeStories: ActiveTopicStory[],
): { keep: Set<string>; demote: Set<string> } {
  const keep = new Set<string>()
  const unpinned: ActiveTopicStory[] = []

  for (const active of activeStories) {
    if (active.pinned) {
      keep.add(active.storyKey)
    } else {
      unpinned.push(active)
    }
  }

  for (const key of storyKeys.slice(0, TOPIC_STORY_LIMIT)) {
    if (keep.size >= TOPIC_STORY_LIMIT) break
    keep.add(key)
  }

  if (keep.size < TOPIC_STORY_LIMIT) {
    const remaining = [...unpinned]
      .filter((a) => !keep.has(a.storyKey))
      .sort((a, b) => {
        if (b.maxScore !== a.maxScore) return b.maxScore - a.maxScore
        const ta = Date.parse(a.newestAt)
        const tb = Date.parse(b.newestAt)
        const na = Number.isNaN(ta) ? 0 : ta
        const nb = Number.isNaN(tb) ? 0 : tb
        return nb - na
      })
    for (const active of remaining) {
      if (keep.size >= TOPIC_STORY_LIMIT) break
      keep.add(active.storyKey)
    }
  }

  const demote = new Set<string>()
  for (const active of unpinned) {
    if (!keep.has(active.storyKey)) {
      demote.add(active.storyKey)
    }
  }

  return { keep, demote }
}
