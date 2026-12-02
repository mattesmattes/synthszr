import { BUNDLE_TYPES, bundleLabel, isBundleType, type BundleType } from '@/lib/i18n/bundle-labels'
import { capSummarySentences, capSummaryChars, BUNDLE_TAG_LINE_RE } from '@/lib/claude/bundle-length'
import { TAKE_MARKER_RE } from '@/lib/claude/take-ending'
import { domainFromUrl, deriveSourceUrl } from '@/lib/news-queue/service'
import { isTrackingRedirectUrl } from '@/lib/utils/url-sanitizer'
import type {
  ArticlePlan,
  BundleLengthRule,
  BundleUnitIndices,
  BundleWriteUnit,
  MarkerUnit,
  PipelineItem,
} from './types'

/**
 * Reihenfolge der Bündel-Typen im Artikel: Die Cover Story führt (die
 * gewichtigste Meldung des Tages), Themen, Deep Dives und Long Reads folgen,
 * die Nachlese steht hinten.
 */
const BUNDLE_TYPE_ORDER: readonly BundleType[] = BUNDLE_TYPES

/**
 * Nur diese Bündel-Typen teilen sich anhand von `bundle_key` (Techmeme-Story)
 * in mehrere Abschnitte desselben Labels auf. Alle anderen Labels
 * (`cover_story`, `deep_dive`, `long_read`, `recap`) sind reine Betreiber-
 * Bündel und ergeben je Label genau EINEN Abschnitt über alle markierten Quellen.
 */
export const STORY_SCOPED_BUNDLE_TYPES: ReadonlySet<BundleType> = new Set(['topic'])

/**
 * Obergrenze der Bündel-Zusammenfassung je Bündel-Typ.
 *
 * Betreiber-Vorgabe 2026-09-13: die Cover Story darf doppelt so lang werden
 * wie „Thema des Tages" (50 statt 25 Sätze).
 * Betreiber-Vorgabe 2026-11-23: „Long Read" begrenzt die Zusammenfassung auf
 * 5.000 Zeichen (am Satzende gekappt). Der Synthszr Take bleibt für ALLE Typen
 * gleich kurz (s. buildBundleSystemAddendum unten, die Take-Regel ist dort
 * fix und hängt nicht von diesem Wert ab).
 */
export const BUNDLE_MAX_SENTENCES = {
  topic: 25,
  deep_dive: 25,
  recap: 25,
  cover_story: 50,
} as const

export const BUNDLE_MAX_CHARS = {
  long_read: 5000,
} as const

export const BUNDLE_LENGTH_RULES: Record<BundleType, BundleLengthRule> = {
  topic: { kind: 'sentences', max: BUNDLE_MAX_SENTENCES.topic },
  deep_dive: { kind: 'sentences', max: BUNDLE_MAX_SENTENCES.deep_dive },
  recap: { kind: 'sentences', max: BUNDLE_MAX_SENTENCES.recap },
  cover_story: { kind: 'sentences', max: BUNDLE_MAX_SENTENCES.cover_story },
  long_read: { kind: 'chars', max: BUNDLE_MAX_CHARS.long_read },
}

export const formatDeNumber = (n: number): string =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/** Deckelt die Zusammenfassung eines Bündel-Abschnitts auf das typspezifische Limit (Take bleibt unangetastet). */
export function capBundleSummary(section: string, bundleType: BundleType): string {
  const rule = BUNDLE_LENGTH_RULES[bundleType]
  return rule.kind === 'chars'
    ? capSummaryChars(section, rule.max)
    : capSummarySentences(section, rule.max)
}

/** Bündel-Hinweiszeile für ein Item im Planungs-Prompt (`planArticle`), für alle Bundle-Typen. */
export function formatPlanBundleTag(bundleType: BundleType | null | undefined): string {
  if (!bundleType || !BUNDLE_TYPE_ORDER.includes(bundleType)) return ''
  const label = bundleLabel(bundleType, 'de')
  return `\n   BÜNDEL: ${label} (gehört mit anderen "BÜNDEL: ${label}"-Items zusammen)`
}

/**
 * Bündel-Einheiten aus den Items — die zentrale Gruppierung.
 *
 * Gruppiert nach (Typ, Schlüssel). Ohne Schlüssel greift der Typ selbst, dann
 * entsteht wie bisher genau ein Bündel je Typ. Mit Schlüssel — Techmeme setzt
 * dort seine Story — wird aus jeder Story ein eigener Abschnitt.
 *
 * Die REIHENFOLGE folgt dem ersten Vorkommen, nicht dem Alphabet: Bei Techmeme
 * ist die Reihenfolge die redaktionelle Aussage, und die soll den Aufbau des
 * Artikels bestimmen.
 */
export function computeBundleUnits(items: PipelineItem[]): BundleUnitIndices[] {
  const units = new Map<string, BundleUnitIndices>()

  items.forEach((item, i) => {
    const typ = item.bundle_type
    if (!typ || !BUNDLE_TYPE_ORDER.includes(typ)) return
    const key = STORY_SCOPED_BUNDLE_TYPES.has(typ) && item.bundle_key ? item.bundle_key : typ
    const id = `${typ}::${key}`
    const vorhanden = units.get(id)
    if (vorhanden) vorhanden.indices.push(i + 1)
    else units.set(id, { bundleType: typ, key, indices: [i + 1] })
  })

  // Nach Typ sortieren, innerhalb eines Typs die Fundreihenfolge behalten.
  return [...units.values()].sort(
    (a, b) => BUNDLE_TYPE_ORDER.indexOf(a.bundleType) - BUNDLE_TYPE_ORDER.indexOf(b.bundleType),
  )
}

/**
 * Die zwei Listen, die der PLAN kennt.
 *
 * Bewusst unverändert: `plan.bundleGroups` ist eine gewachsene Struktur, die
 * normalize-plan.ts prüft und der Planungs-Prompt dem Modell zeigt. Für die
 * Frage „welche Items gehören überhaupt in ein Bündel" reicht sie; die feinere
 * Aufteilung in einzelne Abschnitte macht computeBundleUnits.
 */
export function computeBundleGroups(items: PipelineItem[]): { topic: number[]; recap: number[] } {
  const topic: number[] = []
  const recap: number[] = []
  items.forEach((item, i) => {
    // Cover Stories, Deep Dives und Long Reads zaehlen fuer den Plan wie Themen —
    // alle vier fuehren den Artikel an. Die feinere Unterscheidung (Reihenfolge,
    // Laenge) macht computeBundleUnits/BUNDLE_LENGTH_RULES.
    if (item.bundle_type === 'recap') recap.push(i + 1)
    else if (isBundleType(item.bundle_type)) topic.push(i + 1)
  })
  return { topic, recap }
}

/**
 * Zwingt die Bündel in der Reihenfolge nach vorn — Bündel für Bündel.
 *
 * Entscheidend ist, dass die Items EINES Bündels ZUSAMMENHÄNGEND stehen: Die
 * Schreibphase gruppiert später nach denselben Einheiten, und eine Reihenfolge,
 * die zwei Stories verschränkt, ergäbe Abschnitte, deren Überschriften nicht
 * mehr zu ihrem Inhalt passen.
 */
export function enforceBundleOrdering(
  ordering: number[],
  units: BundleUnitIndices[],
): number[] {
  const gebuendelt = new Set(units.flatMap((u) => u.indices))
  const normal = ordering.filter((idx) => !gebuendelt.has(idx))
  return [...units.flatMap((u) => u.indices), ...normal]
}

/**
 * True wenn mindestens ein Bündel-Item existiert (topic oder recap). Steuert die
 * Kompensation: bei aktiven Bündeln wird jeder NORMALE Abschnitt (nicht die
 * Bündel-Section) um genau einen Satz gekürzt (Zusammenfassung + Take), damit der
 * Artikel durch die zusätzliche Bündel-Section nicht insgesamt länger wird — siehe
 * writeSectionsBatch / runGhostwriterPipeline.
 */
export function hasBundles(groups: { topic: number[]; recap: number[] } | BundleUnitIndices[]): boolean {
  if (Array.isArray(groups)) return groups.length > 0
  return groups.topic.length + groups.recap.length > 0
}

export function buildBundleSystemAddendum(bundleType: BundleType): string {
  const rule = BUNDLE_LENGTH_RULES[bundleType]
  const summaryRule = rule.kind === 'chars'
    ? `Die Zusammenfassung ist ein ausführlicher Long-Read-Bericht mit einer Ziellänge von ca. ${formatDeNumber(rule.max)} Zeichen (Richtwert ${formatDeNumber(Math.round(rule.max * 0.9))}–${formatDeNumber(rule.max)} Zeichen, harte Obergrenze ${formatDeNumber(rule.max)} Zeichen — Text darüber wird am Satzende abgeschnitten). Bleibe ein NÜCHTERNER, faktenreicher Bericht ohne Wertung: schöpfe Hintergründe, Zusammenhänge, Akteure, Zahlen und Details aus den Quellen in voller Tiefe aus, ohne mit Füllsätzen zu strecken. Jede Wertung gehört in den Synthszr Take.`
    : `Die Zusammenfassung darf ausführlicher sein (bis zu ~${rule.max} Sätze), bleibt aber ein NÜCHTERNER Bericht ohne Wertung. Jede Wertung gehört in den Synthszr Take.`
  const lengthPhrase = rule.kind === 'chars'
    ? `bis zu ${formatDeNumber(rule.max)} Zeichen lang ist`
    : `bis zu ${rule.max} Sätze hat`

  return `

BÜNDEL-MODUS (überschreibt die EIN-Thema-Regel oben):
- Dieser Abschnitt ist ein ausführlicher Leitartikel, der MEHRERE Quellen zusammenfasst. Anders als bei einer Einzelmeldung führst du hier ALLE Quellen redundanzfrei zusammen: decke JEDEN unterschiedlichen Aspekt ab, wiederhole Redundantes NICHT.
- ${summaryRule}
- Gliedere diese längere Zusammenfassung in MEHRERE Absätze, getrennt durch eine Leerzeile: pro thematischem Block bzw. Aspekt/Quelle ein eigener Absatz (Richtwert 3-6 Sätze je Absatz). KEIN einziger Textblock über viele Sätze — der Leitartikel muss durch Absätze gegliedert und lesbar sein. Nur die Zusammenfassung wird so gegliedert; der Synthszr Take bleibt EIN Absatz.
- DER SYNTHSZR TAKE HAT DIESELBE FORM WIE IN JEDEM ANDEREN ABSCHNITT: 50 bis 75 Wörter, ein Absatz. Er wächst NICHT mit der Zahl der Quellen und NICHT mit der Länge der Zusammenfassung darüber.
- Das ist die häufigste Abweichung in diesem Modus: Weil die Zusammenfassung hier ${lengthPhrase}, wirkt ein Take von 60 Wörtern daneben knapp — er ist es nicht, er ist richtig. Widerstehe dem Sog, den Take mitwachsen zu lassen. Was über das Wortbudget hinausgeht, wird abgeschnitten.
- Genau EIN Take mit EINEM Blickwinkel, nicht mehrere aneinandergereihte Takes zu den einzelnen Quellen. Mehr Quellen heißt nicht mehr Meinung, sondern dieselbe Haltung auf breiterer Grundlage.
- Company-Tags wie gewohnt (max 3 relevanteste über alle Quellen), ABER gib KEINE Quellen-Pfeil-Zeile aus (kein "→ [Quelle](URL)"): die Quellenangaben (Haupt- und Nebenquellen) werden deterministisch nach der Generierung ergänzt.
- NENNE DIE PUBLIKATIONEN NICHT IM FLIESSTEXT. Keine Wendungen wie "wie TechCrunch berichtet", "laut Reuters", "einem Bericht der Financial Times zufolge". Der Abschnitt fasst mehrere Quellen zusammen; würde jede beim Namen genannt, zerfiele der Text in eine Aufzählung von Presseschauen. Die Quellenangaben stehen ohnehin vollständig unter dem Abschnitt.
- Schreibe stattdessen die SACHE: nicht "TechCrunch berichtet, dass Amazon Twitch-Streams zum Training nutzt", sondern "Amazon nutzt Twitch-Streams zum Training". Wo sich Quellen widersprechen oder eine etwas exklusiv meldet, genügt eine unpersönliche Zuschreibung ("nach Angaben von Insidern", "in einem Fall wird von … berichtet").`
}

/**
 * Haupt-Quelle = Quelle mit dem größten übernommenen Inhaltsanteil (primärer
 * Link); alle übrigen bleiben in Original-Reihenfolge Nebenquellen. Exportiert
 * für den Task-5-Test und den Quellen-Block von `writeBundleSection`.
 */
export function pickPrimaryAndSecondarySources(
  items: PipelineItem[],
): { primary: PipelineItem; secondary: PipelineItem[] } {
  let primaryIdx = 0
  let maxLen = -1
  items.forEach((it, i) => {
    const len = (it.content ?? '').length
    if (len > maxLen) {
      maxLen = len
      primaryIdx = i
    }
  })
  return {
    primary: items[primaryIdx],
    secondary: items.filter((_, i) => i !== primaryIdx),
  }
}

/** Kompakter Quellen-Kurzname für Bündel: Domain-artige Namen auf den Second-Level
 *  ohne www./TLD kürzen ("www.reuters.com" → "reuters", "news.ycombinator.com" →
 *  "ycombinator"); echte Anzeigenamen ("The Information") bleiben unverändert. */
export function sourceShortName(item: PipelineItem): string | null {
  const rawName = item.source_display_name && item.source_display_name !== 'unknown'
    ? item.source_display_name
    : (item.source_url ? domainFromUrl(item.source_url) : item.source_identifier)
  if (!rawName) return null
  const s = rawName.trim().replace(/^www\./i, '')
  if (/\.[a-z]{2,}$/i.test(s)) {
    const parts = s.split('.').filter(Boolean)
    if (parts.length >= 2) return parts[parts.length - 2].toLowerCase()
  }
  return s || null
}

function sanitizePublisherDisplayName(raw: string): string {
  return raw
    .replace(/[\x00-\x1F\x7F\r\n\[\]<>`\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

function bundleSourceLink(item: PipelineItem): string | null {
  const rawName = sourceShortName(item)
  const name = rawName ? sanitizePublisherDisplayName(rawName) : null
  const rawUrl = item.source_url
  const url = (rawUrl && !isTrackingRedirectUrl(rawUrl))
    ? rawUrl
    : deriveSourceUrl(null, item.source_identifier)
  if (url && name) return `[${name}](${url})`
  return name || null
}

export function extractBundleTagLine(section: string): { tags: string[]; rest: string } {
  const marker = section.match(TAKE_MARKER_RE)
  const summaryEnd = marker && marker.index !== undefined ? marker.index : section.length
  const summary = section.slice(0, summaryEnd)
  const tail = section.slice(summaryEnd)
  const paras = summary.split(/\n{2,}/)
  let idx = -1
  for (let i = paras.length - 1; i >= 0; i--) {
    if (BUNDLE_TAG_LINE_RE.test(paras[i])) { idx = i; break }
  }
  if (idx === -1) return { tags: [], rest: section }
  const tags = (paras[idx].match(/\{[^}\n]+\}/g) ?? []).slice(0, 3)
  paras.splice(idx, 1)
  const restSummary = paras.join('\n\n').trimEnd()
  const rest = tail ? `${restSummary}\n\n${tail.trimStart()}` : restSummary
  return { tags, rest }
}

export function buildBundleSourceBlock(
  tags: string[],
  primary: PipelineItem,
  secondary: PipelineItem[],
): string {
  const tagsStr = tags.join(' ')
  const links = [primary, ...secondary].map(bundleSourceLink).filter(Boolean) as string[]
  return [tagsStr, links.length ? `→ ${links.join(', ')}` : '']
    .filter(Boolean)
    .join(' ')
}

export function insertBeforeTake(section: string, block: string): string {
  if (!block) return section
  const marker = section.match(TAKE_MARKER_RE)
  if (!marker || marker.index === undefined) return `${section.trimEnd()}\n\n${block}`
  const before = section.slice(0, marker.index).trimEnd()
  const rest = section.slice(marker.index)
  return `${before}\n\n${block}\n\n${rest}`
}

export function ensureBundleMarker(section: string, bundleType: BundleType): string {
  return section.replace(/^(\s*#{1,6}[^\n]*)/, (line) =>
    line.includes('data-bundle-type') ? line : `${line} <!-- data-bundle-type:${bundleType} -->`,
  )
}

const COMPLETE_QUEUE_ID_MARKER_RE = /<!--\s*data-queue-item-ids:[^<>]*?-->/
const BROKEN_QUEUE_ID_MARKER_RE = /<!--\s*data-queue-item-ids:[^<]*/
const BUNDLE_TYPE_TAIL_RE = /<!--\s*data-bundle-type:[a-z_]+\s*-->$/

export function ensureQueueIdMarker(section: string, ids: string[]): string {
  const clean = ids.filter((id) => typeof id === 'string' && id.length > 0)
  if (clean.length === 0) return section
  const marker = `<!-- data-queue-item-ids:${clean.join(',')} -->`
  return section.replace(/^(\s*#{1,6}[^\n]*)/, (line) => {
    if (COMPLETE_QUEUE_ID_MARKER_RE.test(line)) return line
    const broken = BROKEN_QUEUE_ID_MARKER_RE.exec(line)
    const repaired = broken
      ? line.slice(0, broken.index).trimEnd() + line.slice(broken.index + broken[0].length)
      : line
    const trimmed = repaired.trimEnd()
    const typeTail = trimmed.match(BUNDLE_TYPE_TAIL_RE)
    if (typeTail && typeTail.index !== undefined) {
      return `${trimmed.slice(0, typeTail.index).trimEnd()} ${marker} ${typeTail[0]}`
    }
    return `${trimmed} ${marker}`
  })
}

export function ensureUnitMarkers(section: string, unit: MarkerUnit): string {
  if (unit.kind === 'bundle') {
    return ensureBundleMarker(
      ensureQueueIdMarker(section, unit.items.map((it) => it.id)),
      unit.bundleType,
    )
  }
  return ensureQueueIdMarker(section, [unit.item.id])
}

export function reinjectBundleMarkers(fullText: string, units: ReadonlyArray<MarkerUnit>): string {
  if (units.length === 0) return fullText
  const chunks = fullText.split(/(?=^## )/m)
  const headingChunks = chunks.filter((chunk) => /^## /.test(chunk)).length
  if (headingChunks !== units.length) {
    console.warn(
      `[Pipeline] reinjectBundleMarkers: ${headingChunks} H2-Chunks vs. ${units.length} Units — Backstop übersprungen, Marker bleiben wie vom Proofread geliefert`,
    )
    return fullText
  }
  let unitIdx = 0
  return chunks
    .map((chunk) => (/^## /.test(chunk) ? ensureUnitMarkers(chunk, units[unitIdx++]) : chunk))
    .join('')
}

export function buildBundleWriteUnits(orderedItems: PipelineItem[], plan: ArticlePlan): BundleWriteUnit[] {
  const positioned = orderedItems.map((item, pos) => {
    const key = String(plan.ordering?.[pos])
    return {
      item,
      heading: (plan.headings ?? {})[key] || item.title,
      takeAngle: (plan.takeAngles ?? {})[key] || undefined,
      retrievalHint: (plan.retrievalHints ?? {})[key] || undefined,
    }
  })
  const einheiten = computeBundleUnits(positioned.map((p) => p.item))
  const gebuendelt = new Set(einheiten.flatMap((u) => u.indices))

  const units: BundleWriteUnit[] = []
  for (const einheit of einheiten) {
    const teile = einheit.indices.map((i) => positioned[i - 1]).filter(Boolean)
    if (teile.length === 0) continue
    units.push({
      kind: 'bundle',
      bundleType: einheit.bundleType,
      items: teile.map((p) => p.item),
      heading: teile[0].heading,
      takeAngle: teile[0].takeAngle,
      retrievalHint: teile[0].retrievalHint,
    })

    if (einheit.bundleType !== 'recap') {
      const staerkste = teile.reduce((a, b) =>
        (b.item.content?.length ?? 0) > (a.item.content?.length ?? 0) ? b : a)
      units.push({
        kind: 'single',
        item: staerkste.item,
        heading: staerkste.heading,
        takeAngle: staerkste.takeAngle,
        retrievalHint: staerkste.retrievalHint,
        alternativeTo: einheit.key,
      })
    }
  }
  positioned.forEach((p, i) => {
    if (gebuendelt.has(i + 1)) return
    units.push({ kind: 'single', item: p.item, heading: p.heading, takeAngle: p.takeAngle, retrievalHint: p.retrievalHint })
  })
  return units
}
