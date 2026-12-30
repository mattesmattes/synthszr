/**
 * Von Hand markierte Meldungen der passenden Techmeme-Story zuordnen.
 *
 * WARUM (Betreiber-Vorgabe 2026-09-30): Techmeme labelt jede Story automatisch
 * als „Thema des Tages" (lib/techmeme/job.ts) — technisch dasselbe Label wie die
 * Handmarkierung. Die Regel „ein Label, ein Abschnitt" (2026-09-28) verschmolz
 * dadurch ALLE Stories zu einem Abschnitt: Der Nachtlauf vom 2026-09-30 machte
 * aus fünf Stories (OpenAI Astra, Anthropic-IPO, Instinct, Sonnet 5.5, AMD/World
 * Labs) einen einzigen. Seitdem gilt wieder: je Story ein Abschnitt.
 *
 * Das Problem, das die Regel vom 28.09. lösen sollte, bleibt aber real: Eine von
 * Hand als „Thema des Tages" markierte Meldung zur SELBEN Sache wie ein
 * Techmeme-Bündel lief als zweiter Abschnitt daneben (Benedict Evans zum
 * DNS-Vorfall bei OpenAI — und am 2026-12-30 Futurism neben den drei
 * Google-Gemini-Quellen, weil Google-Embeddings mit HTTP 402 ausfielen).
 *
 * Lösung in drei Stufen:
 * 1. Gibt es zu einem Label genau EINE aktive Techmeme-Story, werden alle
 *    Handmarkierungen dieses Labels bedingungslos dieser Story zugeordnet
 *    (0 API-Aufrufe, 100 % deterministisch).
 * 2. Bei zwei oder mehr Stories desselben Labels entscheidet zunächst die
 *    Embedding-Ähnlichkeit (`assignManualToStories`).
 * 3. Scheitern die Embeddings (z. B. HTTP 402/503) oder liefern sie nur leere
 *    Vektoren, greift ein deterministischer lexikalischer Fallback
 *    (`assignManualToStoriesLexical`).
 *
 * Die Zuordnung ist nur im Speicher und wird nicht in die Queue geschrieben: Sie
 * gilt für diesen Lauf. Aufgerufen wird sie NACH capByUnits, damit die
 * Handmarkierung dort noch als eigene Gruppe zählt und nicht der Top-5-Grenze
 * der Story zum Opfer fällt.
 */
import { cosineSimilarity, prepareTextForEmbedding } from '@/lib/embeddings/generator'
import { DEFAULT_DEDUP_THRESHOLD } from '@/lib/news-queue/semantic-dedup'
import { bundleKeyOf } from './queue-article'

interface Zuordenbar {
  id: string
  title: string
  content: string | null
  bundle_type?: string | null
  metadata?: Record<string, unknown> | null
}

const STOPWORDS = new Set([
  // English
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'says',
  'said', 'about', 'after', 'more', 'their', 'have', 'been', 'will',
  // German
  'der', 'die', 'das', 'und', 'mit', 'von', 'für', 'aus', 'ein', 'eine',
  'einer', 'einem', 'einen', 'ist', 'sind', 'wird', 'werden', 'auf', 'dem',
  'den', 'des', 'sich', 'nicht', 'auch', 'als', 'bei', 'nach', 'über', 'wie',
  'zum', 'zur',
])

/** Handmarkierung = gelabelt, aber ohne Techmeme-Story. */
function istHandmarkierung(item: Zuordenbar): boolean {
  return !!item.bundle_type && !bundleKeyOf(item.metadata, item.bundle_type)
}

function collectStoriesByLabel<T extends Zuordenbar>(items: T[]): Map<string, Set<string>> {
  const byLabel = new Map<string, Set<string>>()
  for (const item of items) {
    if (!item.bundle_type) continue
    const story = bundleKeyOf(item.metadata, item.bundle_type)
    if (!story) continue
    let set = byLabel.get(item.bundle_type)
    if (!set) {
      set = new Set<string>()
      byLabel.set(item.bundle_type, set)
    }
    set.add(story)
  }
  return byLabel
}

function tokenizeItem(item: Zuordenbar): Set<string> {
  const slug = typeof item.metadata?.techmeme_story === 'string' ? item.metadata.techmeme_story : ''
  const raw = `${item.title} ${(item.content ?? '').slice(0, 1500)} ${slug}`.toLowerCase()
  const parts = raw.match(/[\p{L}\p{N}]+/gu) ?? []
  const tokens = new Set<string>()
  for (const part of parts) {
    if (part.length < 3 || STOPWORDS.has(part)) continue
    const norm = part.length >= 5 && part.endsWith('s') ? part.slice(0, -1) : part
    if (norm.length >= 3 && !STOPWORDS.has(norm)) {
      tokens.add(norm)
    }
  }
  return tokens
}

/**
 * Deterministischer Zero-API-Fallback: Ordnet eine Handmarkierung der Story
 * desselben Labels mit der höchsten Schlüsselwort-Überlappung zu, sofern
 * mindestens `minSharedTokens` Begriffe übereinstimmen und der Overlap-Score
 * (`shared / Math.min(a.size, b.size)`) `minOverlap` erreicht.
 */
export function assignManualToStoriesLexical<T extends Zuordenbar>(
  items: T[],
  minSharedTokens = 2,
  minOverlap = 0.2,
): T[] {
  const tokenSets = items.map(tokenizeItem)
  return items.map((item, i) => {
    const eigenes = tokenSets[i]
    if (!istHandmarkierung(item) || eigenes.size === 0) return item

    let besteStory: string | null = null
    let besterScore = -Infinity
    let besteShared = 0

    items.forEach((kandidat, j) => {
      const story = bundleKeyOf(kandidat.metadata, kandidat.bundle_type)
      const fremd = tokenSets[j]
      if (!story || kandidat.bundle_type !== item.bundle_type || fremd.size === 0) return

      let shared = 0
      const kleiner = eigenes.size <= fremd.size ? eigenes : fremd
      const groesser = eigenes.size <= fremd.size ? fremd : eigenes
      for (const tok of kleiner) {
        if (groesser.has(tok)) shared++
      }
      if (shared < minSharedTokens) return

      const score = shared / Math.min(eigenes.size, fremd.size)
      if (score > besterScore || (score === besterScore && shared > besteShared)) {
        besterScore = score
        besteShared = shared
        besteStory = story
      }
    })

    if (besteStory === null || besterScore < minOverlap) return item
    return { ...item, metadata: { ...(item.metadata ?? {}), techmeme_story: besteStory } }
  })
}

/**
 * Pure Zuordnung: `embeddings` ist parallel zu `items`. Eine Handmarkierung
 * bekommt den Story-Schlüssel der Story desselben Labels mit der höchsten
 * Ähnlichkeit zu IRGENDEINER ihrer Quellen, wenn diese ≥ `threshold` ist.
 * Leere Embeddings werden übersprungen. Die Eingabe bleibt unverändert.
 */
export function assignManualToStories<T extends Zuordenbar>(items: T[], embeddings: number[][], threshold: number): T[] {
  return items.map((item, i) => {
    const eigenes = embeddings[i]
    if (!istHandmarkierung(item) || !eigenes || eigenes.length === 0) return item

    let besteStory: string | null = null
    let besteAehnlichkeit = -Infinity
    items.forEach((kandidat, j) => {
      const story = bundleKeyOf(kandidat.metadata, kandidat.bundle_type)
      const emb = embeddings[j]
      if (!story || kandidat.bundle_type !== item.bundle_type || !emb || emb.length !== eigenes.length) return
      const sim = cosineSimilarity(eigenes, emb)
      if (sim > besteAehnlichkeit) {
        besteAehnlichkeit = sim
        besteStory = story
      }
    })

    if (besteStory === null || besteAehnlichkeit < threshold) return item
    return { ...item, metadata: { ...(item.metadata ?? {}), techmeme_story: besteStory } }
  })
}

type Embedder = (texts: string[]) => Promise<number[][]>

/**
 * Best-effort-Hülle:
 * 1. Labels mit genau EINER aktiven Techmeme-Story bekommen alle
 *    Handmarkierungen dieses Labels sofort und ohne Embedding-Aufruf.
 * 2. Labels mit >= 2 Stories nutzen Embeddings; schlagen diese fehl (oder sind
 *    leer), greift der deterministische lexikalische Fallback.
 */
export async function attachManualToStories<T extends Zuordenbar>(
  items: T[],
  opts: { embed?: Embedder; threshold?: number } = {},
): Promise<T[]> {
  const storiesByLabel = collectStoriesByLabel(items)
  if (storiesByLabel.size === 0) return items

  // Regel 1: Genau eine Story im Label → bedingungslos zuordnen (0 API-Calls).
  const withSingleAttached = items.map((item) => {
    if (!istHandmarkierung(item) || !item.bundle_type) return item
    const stories = storiesByLabel.get(item.bundle_type)
    if (!stories || stories.size !== 1) return item
    const soleStory = [...stories][0]
    console.log(`[BundleAttach] "${item.title.slice(0, 50)}" (${item.bundle_type}) → ${soleStory} (einzige Story des Labels)`)
    return { ...item, metadata: { ...(item.metadata ?? {}), techmeme_story: soleStory } }
  })

  // Regel 2: Nur Labels mit >= 2 Stories und offenen Handmarkierungen prüfen.
  const multiStoryLabels = new Set(
    [...storiesByLabel.entries()].filter(([, stories]) => stories.size >= 2).map(([label]) => label),
  )
  const kandidaten = withSingleAttached.filter(
    (i) => istHandmarkierung(i) && i.bundle_type && multiStoryLabels.has(i.bundle_type),
  )
  if (kandidaten.length === 0) return withSingleAttached

  const relevant = withSingleAttached.filter((i) => i.bundle_type && multiStoryLabels.has(i.bundle_type))
  const embed: Embedder = opts.embed ?? (async (texts) => {
    const { generateEmbeddings } = await import('@/lib/embeddings/generator')
    return generateEmbeddings(texts, { batchSize: 16 })
  })

  let zugeordnet: T[]
  try {
    const embeddings = await embed(relevant.map((i) => prepareTextForEmbedding(i.title, i.content ?? '')))
    const hasUsableVector = embeddings.some((e) => Array.isArray(e) && e.length > 0)
    if (!hasUsableVector) {
      console.warn('[BundleAttach] Embeddings leer, nutze lexikalischen Fallback')
      zugeordnet = assignManualToStoriesLexical(relevant)
    } else {
      zugeordnet = assignManualToStories(relevant, embeddings, opts.threshold ?? DEFAULT_DEDUP_THRESHOLD)
    }
  } catch (err) {
    console.error('[BundleAttach] Embeddings fehlgeschlagen, nutze lexikalischen Fallback:', err instanceof Error ? err.message : err)
    zugeordnet = assignManualToStoriesLexical(relevant)
  }

  const byId = new Map(zugeordnet.map((i) => [i.id, i]))
  for (const k of kandidaten) {
    const story = bundleKeyOf(byId.get(k.id)?.metadata, k.bundle_type)
    console.log(`[BundleAttach] "${k.title.slice(0, 50)}" (${k.bundle_type}) → ${story ?? 'eigener Abschnitt'}`)
  }
  return withSingleAttached.map((i) => byId.get(i.id) ?? i)
}
