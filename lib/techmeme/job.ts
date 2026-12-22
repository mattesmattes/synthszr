/**
 * Der Techmeme-Lauf: Startseite lesen, KI-Meldungen behalten, deren Quellen in
 * die News-Queue schreiben.
 *
 * ZUSTANDSLOS, UND DAS MIT ABSICHT. Naheliegend wäre ein fortsetzbarer Job wie
 * bei den Lexikon-Läufen (Zwischenstand speichern, nächster Tick macht weiter).
 * Hier ist das unnötig: Jeder Lauf gleicht die gefundenen Adressen gegen die
 * bereits vorhandenen Queue-Einträge ab. Was der vorige Lauf geschafft hat,
 * fällt dadurch von selbst weg — der nächste macht genau dort weiter, ohne dass
 * irgendwo ein Zwischenstand gepflegt werden müsste.
 *
 * Das ist auch selbstheilend: Ein abgebrochener Lauf hinterlässt keinen
 * halbfertigen Zustand, der aufgeräumt werden müsste.
 *
 * ZEITBUDGET STATT VOLLSTÄNDIGKEIT: Bis zu 13 Stories mal 10 Quellen sind 130
 * Abrufe, überwiegend Crawls. Das passt nicht zuverlässig in ein
 * Funktionszeitfenster. Der Lauf hört auf, wenn das Budget aufgebraucht ist,
 * und meldet, was liegen blieb — der nächste Lauf holt es nach.
 */
import type { createAdminClient } from '@/lib/supabase/admin'
import { fetchTopStories, selectSources, SOURCES_PER_STORY, type TechmemeStory } from '@/lib/techmeme/client'
import { filterRelevantStories } from '@/lib/techmeme/relevance'
import { loadFeedCache, persistFeedCache, hostOf } from '@/lib/techmeme/feed-discovery'
import { fetchSourceText, type FetchContext } from '@/lib/techmeme/fetch-text'
import { buildQueueItem, filterKnownSources, storyKeyFor, type TechmemeQueueItem } from '@/lib/techmeme/queue-items'
import { addToQueue } from '@/lib/news-queue/service'
import { reconcileTopicStories, TOPIC_STORY_LIMIT, type ActiveTopicStory } from '@/lib/techmeme/topic-selection'
import { loadEventsForItems, recordQueueEvents, type QueueEvent } from '@/lib/news-queue/events'

type AdminClient = ReturnType<typeof createAdminClient>

/** Wie weit zurück nach schon bekannten Adressen gesucht wird. */
const KNOWN_URL_DAYS = 7

/** Gleichzeitige Abrufe. Vier fremde Server parallel ist zügig und höflich. */
const CONCURRENCY = 4

/** Standard-Zeitbudget. Die Funktion darf 300s, der Rest ist Sicherheitsabstand. */
const DEFAULT_BUDGET_MS = 240_000

export interface TechmemeRunResult {
  stories: number
  relevant: number
  /** Adressen, die nach dem Abgleich übrig blieben. */
  kandidaten: number
  verarbeitet: number
  hinzugefuegt: number
  /** Kein brauchbarer Text zu holen — weder Feed noch Crawl. */
  ohneText: number
  /** Wegen Zeitbudget liegen geblieben. */
  offen: number
  modi: Record<string, number>
  /** Wie viele Stories als „Thema des Tages" laufen. */
  themen: number
  /** Bereits vorhandene Quellen, die nachträglich auf „Thema des Tages" gehoben wurden. */
  themenNachtraeglich: number
  /** Ältere automatische Themen-Quellen, die für neuere Top-5-Stories freigegeben wurden. */
  themenAbgeloest: number
  fehler: string[]
}

/**
 * Adressen, die schon in der Queue stehen.
 *
 * MIT range(): PostgREST kappt ohne Bereichsangabe stillschweigend bei 1000
 * Zeilen. Das hat in diesem Projekt schon dreimal zugeschlagen — zuletzt beim
 * Begriffs-Abgleich, wo die 60 neuesten Einträge unsichtbar blieben. Wird die
 * Liste hier gekappt, legt der Job Artikel doppelt an.
 *
 * ZEITSTEMPEL IST `queued_at`, NICHT `created_at`. Beim ersten Trockenlauf
 * (2026-08-13) meldete der Abgleich „0 bekannte Adressen" bei 75.859 Zeilen in
 * der Tabelle — die Spalte gibt es dort schlicht nicht, und PostgREST antwortet
 * mit einem Fehler statt mit Zeilen.
 *
 * UND DESHALB WIRFT DIESE FUNKTION. Ein Fehler beim Relevanzfilter darf
 * durchgehen — schlimmstenfalls kommen ein paar Stories zu viel durch. Beim
 * Dedup ist dasselbe Verhalten fatal: „nichts ist bekannt" heißt „lege alles
 * erneut an". Lieber kein Lauf als ein Lauf, der die Queue verdoppelt.
 */
async function loadKnownUrls(supabase: AdminClient): Promise<string[]> {
  const seit = new Date(Date.now() - KNOWN_URL_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const PAGE = 1000
  const out: string[] = []

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('news_queue')
      .select('source_url')
      .not('source_url', 'is', null)
      .gte('queued_at', seit)
      .range(from, from + PAGE - 1)

    if (error) {
      throw new Error(`Abgleich mit vorhandenen Queue-Eintraegen nicht moeglich: ${error.message}`)
    }
    const seite = (data ?? []) as Array<{ source_url: string | null }>
    out.push(...seite.map((r) => r.source_url).filter((u): u is string => Boolean(u)))
    if (seite.length < PAGE) break
  }
  return out
}

/**
 * Wie viele Einträge je Techmeme-Story schon in der Queue stehen.
 *
 * NÖTIG, WEIL DIE OBERGRENZE SONST NUR JE LAUF GILT: Techmeme nimmt im Lauf des
 * Tages neue Quellen in eine Story auf. Die rücken in die vorderen zehn vor, und
 * über mehrere Durchgänge summierte sich das — am 2026-08-13 auf zwölf Einträge
 * bei einer Story, obwohl SOURCES_PER_STORY zehn erlaubt. Bei einer Meldung, die
 * zwei Tage auf der Startseite steht, liefe das immer weiter auf.
 */
async function loadStoryCounts(supabase: AdminClient): Promise<Map<string, number>> {
  const seit = new Date(Date.now() - KNOWN_URL_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const PAGE = 1000
  const counts = new Map<string, number>()

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('news_queue')
      .select('metadata')
      .gte('queued_at', seit)
      .range(from, from + PAGE - 1)

    if (error) {
      throw new Error(`Story-Belegung nicht lesbar: ${error.message}`)
    }
    const seite = (data ?? []) as Array<{ metadata: Record<string, unknown> | null }>
    for (const zeile of seite) {
      const key = zeile.metadata?.techmeme_story
      if (typeof key === 'string') counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    if (seite.length < PAGE) break
  }
  return counts
}

/**
 * Story-Schlüssel, die bereits als Thema des Tages vorgemerkt sind.
 *
 * Ohne diese Zählung markierte jeder Lauf erneut „die obersten fünf" — nach
 * sechs Läufen am Tag stünden bis zu dreißig Leitartikel im Post, jeder bis zu
 * 25 Sätze lang.
 */
async function loadActiveTopicStories(supabase: AdminClient): Promise<ActiveTopicStory[]> {
  const { data, error } = await supabase
    .from('news_queue')
    .select('id, metadata, total_score, queued_at, selected_at')
    .eq('status', 'selected')
    .eq('bundle_type', 'topic')
    .range(0, 999)

  if (error) {
    throw new Error(`Vorgemerkte Themen nicht lesbar: ${error.message}`)
  }

  const rows = (data ?? []) as Array<{
    id: string
    metadata: Record<string, unknown> | null
    total_score: number | null
    queued_at: string | null
    selected_at: string | null
  }>
  if (rows.length === 0) return []

  let eventsByItem: Awaited<ReturnType<typeof loadEventsForItems>> | null = null
  try {
    eventsByItem = await loadEventsForItems(supabase, rows.map((r) => r.id))
  } catch (err) {
    console.warn(
      '[Techmeme] queue_item_events nicht lesbar — alle aktiven Topics fail-safe gepinnt:',
      err instanceof Error ? err.message : err,
    )
  }

  const byStory = new Map<string, ActiveTopicStory>()
  for (const zeile of rows) {
    const key = zeile.metadata?.techmeme_story
    if (typeof key !== 'string' || key.length === 0) continue

    let rowPinned = zeile.metadata?.techmeme !== true
    if (!rowPinned) {
      if (eventsByItem === null) {
        rowPinned = true
      } else {
        const events = eventsByItem.get(zeile.id) ?? []
        let latestSelectOrTopicActor: string | null = null
        let lastTechmemeIdx = -1
        for (let i = 0; i < events.length; i++) {
          const ev = events[i]
          if (ev.actor === 'techmeme') lastTechmemeIdx = i
          if (ev.to_status === 'selected' || (ev.event === 'relabel' && ev.to_role === 'topic')) {
            latestSelectOrTopicActor = ev.actor
          }
        }
        if (latestSelectOrTopicActor !== null && latestSelectOrTopicActor !== 'techmeme') {
          rowPinned = true
        } else if (events.slice(lastTechmemeIdx + 1).some((ev) => ev.actor === 'operator')) {
          rowPinned = true
        }
      }
    }

    const score = Number(zeile.total_score) || 0
    const newestAt = zeile.queued_at ?? zeile.selected_at ?? ''
    const existing = byStory.get(key)
    if (!existing) {
      byStory.set(key, { storyKey: key, pinned: rowPinned, maxScore: score, newestAt })
    } else {
      existing.pinned = existing.pinned || rowPinned
      if (score > existing.maxScore) existing.maxScore = score
      if (newestAt > existing.newestAt) existing.newestAt = newestAt
    }
  }

  return [...byStory.values()]
}

/**
 * Gibt Quellen älterer, nicht-gepinnter automatischer Themen-Stories wieder frei
 * (status='pending', bundle_type=null, selected_at=null), wenn neuere
 * Top-5-Stories die Slots übernehmen.
 */
export async function demoteReplacedTopicSources(
  supabase: AdminClient,
  demoteKeys: Set<string>,
): Promise<number> {
  if (demoteKeys.size === 0) return 0
  const PAGE = 1000
  const zuSenken: string[] = []

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('news_queue')
      .select('id, metadata')
      .eq('status', 'selected')
      .eq('bundle_type', 'topic')
      .range(from, from + PAGE - 1)
    if (error) {
      throw new Error(`Abzuloesende Themen nicht lesbar: ${error.message}`)
    }
    const seite = (data ?? []) as Array<{ id: string; metadata: Record<string, unknown> | null }>
    for (const zeile of seite) {
      const key = zeile.metadata?.techmeme_story
      if (typeof key === 'string' && demoteKeys.has(key)) zuSenken.push(zeile.id)
    }
    if (seite.length < PAGE) break
  }
  if (zuSenken.length === 0) return 0

  const UPDATE_BATCH = 100
  let abgeloest = 0
  for (let i = 0; i < zuSenken.length; i += UPDATE_BATCH) {
    const batch = zuSenken.slice(i, i + UPDATE_BATCH)
    const { error } = await supabase
      .from('news_queue')
      .update({ status: 'pending', bundle_type: null, selected_at: null })
      .in('id', batch)
      .eq('status', 'selected')
      .eq('bundle_type', 'topic')
    if (error) {
      throw new Error(`Abzuloesende Themen-Zuordnung fehlgeschlagen: ${error.message}`)
    }
    abgeloest += batch.length

    const events: QueueEvent[] = batch.map((id) => ({
      queue_item_id: id,
      event: 'reset',
      actor: 'techmeme',
      from_status: 'selected',
      to_status: 'pending',
      from_role: 'topic',
      to_role: null,
      reason: 'replaced_by_newer_top5',
    }))
    await recordQueueEvents(supabase, events)
  }
  return abgeloest
}

/**
 * Hebt Quellen, die schon in der Queue liegen, nachträglich auf „Thema des
 * Tages", wenn ihre Story inzwischen dazu gehört.
 *
 * DIE LÜCKE, DIE DAS SCHLIESST: buildQueueItem setzt bundleType/status nur
 * beim ANLEGEN einer Zeile. Eine Story, deren Quellen schon VOR ihrer
 * Themen-Kür als gewöhnliche pending-Einträge eingesammelt wurden (weil sie
 * damals noch nicht unter den Top-5-KI-relevanten war), bliebe sonst für immer
 * unsichtbar: „0 Quellen neu" hieße dann nicht „schon vollständig gebündelt",
 * sondern „liegt zerstreut als Einzelmeldungen in der Queue" — PROD-BEFUND
 * 2026-09-08 an „Astra working with Blender via computer use...": sechs
 * Quellen über drei Läufe seit dem Vorabend gesammelt, alle status=pending /
 * bundle_type=null, obwohl der Lauf die Story inzwischen korrekt als Thema
 * erkennt.
 */
export async function promoteExistingTopicSources(
  supabase: AdminClient,
  themen: Set<string>,
): Promise<number> {
  if (themen.size === 0) return 0
  const seit = new Date(Date.now() - KNOWN_URL_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const PAGE = 1000
  // bundle_type wird mitgelesen, damit das Event den Vorzustand (from_role)
  // kennt — nach dem Update steht in der Zeile nur noch 'topic'.
  const zuHeben: Array<{ id: string; bundle_type: string | null }> = []

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('news_queue')
      .select('id, metadata, bundle_type')
      .eq('status', 'pending')
      .gte('queued_at', seit)
      .range(from, from + PAGE - 1)
    if (error) {
      throw new Error(`Nachtraegliche Themen-Zuordnung nicht lesbar: ${error.message}`)
    }
    const seite = (data ?? []) as Array<{ id: string; metadata: Record<string, unknown> | null; bundle_type: string | null }>
    for (const zeile of seite) {
      const key = zeile.metadata?.techmeme_story
      if (typeof key === 'string' && themen.has(key)) zuHeben.push({ id: zeile.id, bundle_type: zeile.bundle_type ?? null })
    }
    if (seite.length < PAGE) break
  }
  if (zuHeben.length === 0) return 0

  const UPDATE_BATCH = 100
  let angehoben = 0
  for (let i = 0; i < zuHeben.length; i += UPDATE_BATCH) {
    const batch = zuHeben.slice(i, i + UPDATE_BATCH)
    const { error } = await supabase
      .from('news_queue')
      .update({ bundle_type: 'topic', status: 'selected', selected_at: new Date().toISOString() })
      .in('id', batch.map((z) => z.id))
    if (error) {
      throw new Error(`Nachtraegliche Themen-Zuordnung fehlgeschlagen: ${error.message}`)
    }
    angehoben += batch.length

    // Herkunft festhalten (Betreiber-Vorgabe 2026-10-05): Ein so gehobenes Item
    // ist vom Techmeme-Lauf gewaehlt, nicht vom Betreiber — es darf verfallen,
    // solange er es nicht anfasst (am 03.10. liess er 89 von 100 verfallen).
    // Ohne Event faellt die Herkunftsregel auf metadata.techmeme zurueck, das
    // stimmt hier zwar, aber nur zufaellig. Je Batch nach dessen Erfolg, damit
    // ein Fehler im naechsten Batch die schon gehobenen nicht spurlos laesst.
    // Best-effort, bricht den Lauf nie ab.
    const events: QueueEvent[] = batch.map((z) => ({
      queue_item_id: z.id,
      event: 'techmeme_promote',
      actor: 'techmeme',
      from_status: 'pending',
      to_status: 'selected',
      from_role: z.bundle_type,
      to_role: 'topic',
    }))
    await recordQueueEvents(supabase, events)
  }
  return angehoben
}

interface Aufgabe {
  story: TechmemeStory
  source: { url: string; publication: string }
  rank: number
  /** Position der Story auf der Startseite — Techmemes Haupturteil. */
  storyIndex: number
  totalStories: number
  /** Gehört zu den Themen des Tages (Bündel-Abschnitt statt Einzelmeldung). */
  istThema: boolean
}

/** Arbeitet die Liste mit fester Parallelität ab und hält das Zeitbudget ein. */
async function abarbeiten(
  aufgaben: Aufgabe[],
  ctx: FetchContext,
  deadline: number,
  ergebnis: TechmemeRunResult,
): Promise<TechmemeQueueItem[]> {
  const fertig: TechmemeQueueItem[] = []
  let next = 0

  async function worker(): Promise<void> {
    while (true) {
      if (Date.now() > deadline) return
      const i = next++
      if (i >= aufgaben.length) return
      const { story, source, rank, storyIndex, totalStories, istThema } = aufgaben[i]

      try {
        const text = await fetchSourceText(ctx, source.url)
        ergebnis.verarbeitet++
        if (!text) {
          ergebnis.ohneText++
          continue
        }
        ergebnis.modi[text.mode] = (ergebnis.modi[text.mode] ?? 0) + 1
        fertig.push(buildQueueItem({
          story, source, rank, storyIndex, totalStories, istThema,
          text: text.text,
          title: text.title,
          mode: text.mode,
          publishedAt: text.publishedAt,
        }))
      } catch (err) {
        ergebnis.verarbeitet++
        ergebnis.fehler.push(`${hostOf(source.url)}: ${err instanceof Error ? err.message : err}`)
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  ergebnis.offen = Math.max(0, aufgaben.length - next)
  return fertig
}

export async function runTechmemeJob(
  supabase: AdminClient,
  opts: { budgetMs?: number; maxStories?: number } = {},
): Promise<TechmemeRunResult> {
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS)
  const ergebnis: TechmemeRunResult = {
    stories: 0, relevant: 0, kandidaten: 0, verarbeitet: 0,
    hinzugefuegt: 0, ohneText: 0, offen: 0, modi: {}, themen: 0,
    themenNachtraeglich: 0, themenAbgeloest: 0, fehler: [],
  }

  const stories = await fetchTopStories(opts.maxStories ?? 20)
  ergebnis.stories = stories.length
  if (stories.length === 0) return ergebnis

  const relevanz = await filterRelevantStories(stories.map((s) => s.headline))
  const relevante = relevanz.keepIndices.map((i) => stories[i])
  ergebnis.relevant = relevante.length
  if (!relevanz.filtered) {
    console.warn('[Techmeme] Relevanzpruefung lief nicht — alle Stories gelten als relevant')
  }

  const bekannt = await loadKnownUrls(supabase)
  const storyCounts = await loadStoryCounts(supabase)

  // Die obersten Stories werden „Thema des Tages" — ein gebündelter Leitartikel
  // je Story, der alle ihre Quellen zusammenführt (Betreiber-Vorgabe).
  const activeTopics = await loadActiveTopicStories(supabase)
  const { keep: themen, demote } = reconcileTopicStories(
    relevante.map((s) => storyKeyFor(s)),
    activeTopics,
  )
  ergebnis.themenAbgeloest = await demoteReplacedTopicSources(supabase, demote)
  ergebnis.themen = Math.min(themen.size, TOPIC_STORY_LIMIT)
  ergebnis.themenNachtraeglich = await promoteExistingTopicSources(supabase, themen)

  // Techmemes Reihenfolge bleibt erhalten: Rang 0 ist die Hauptmeldung. Der
  // Rang wird VOR dem Abgleich vergeben, damit er die Position bei Techmeme
  // beschreibt und nicht die in unserer Restliste.
  //
  // Der STORY-INDEX ist Techmemes Position auf der Startseite, nicht die
  // Position in unserer gefilterten Liste: Er ist das redaktionelle Urteil,
  // das wir uebernehmen wollen. Wuerde er nach dem Relevanzfilter neu vergeben,
  // rueckte jede Story auf, sobald davor eine als nicht KI-relevant wegfaellt —
  // und aus Platz 12 wuerde Platz 3.
  const aufgaben: Aufgabe[] = []
  for (const [reihe, story] of relevante.entries()) {
    const storyIndex = relevanz.keepIndices[reihe] ?? reihe
    const gewaehlt = selectSources(story.sources)

    // Die Obergrenze gilt JE STORY, nicht je Lauf: Was frühere Durchgänge schon
    // angelegt haben, zählt mit.
    const storyKey = storyKeyFor(story)
    const belegt = storyCounts.get(storyKey) ?? 0
    const frei = Math.max(0, SOURCES_PER_STORY - belegt)
    if (frei === 0) continue

    const frisch = filterKnownSources(gewaehlt, bekannt).slice(0, frei)
    for (const source of frisch) {
      aufgaben.push({
        story, source, rank: gewaehlt.indexOf(source), storyIndex,
        totalStories: stories.length,
        istThema: themen.has(storyKey),
      })
    }
  }
  ergebnis.kandidaten = aufgaben.length
  if (aufgaben.length === 0) return ergebnis

  const ctx: FetchContext = {
    supabase,
    feedCache: await loadFeedCache(supabase),
    bodies: new Map(),
  }

  const items = await abarbeiten(aufgaben, ctx, deadline, ergebnis)
  await persistFeedCache(supabase, ctx.feedCache)

  if (items.length > 0) {
    const res = await addToQueue(items)
    ergebnis.hinzugefuegt = res.added
    ergebnis.fehler.push(...res.errors.slice(0, 5))
  }

  return ergebnis
}
