import type { BundleType } from '@/lib/i18n/bundle-labels'
import type { LearnedPattern } from '@/lib/edit-learning/retrieval'
import type { EmbeddedRecentSection } from '@/lib/posts/recent-sections'

export class CreditBalanceExhaustedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CreditBalanceExhaustedError'
  }
}

export interface PipelineItem {
  id: string
  title: string
  content: string | null
  source_display_name: string | null
  source_url: string | null
  source_identifier: string
  bundle_type?: BundleType | null
  /**
   * Gruppierungsschlüssel innerhalb eines Bündel-Typs.
   *
   * Ohne ihn bilden alle Items EINES Typs ein einziges Bündel — so war es bis
   * 2026-08-13, und so bleibt es für händisch markierte News. Techmeme-Items
   * tragen hier ihre Story, damit aus fünf Stories fünf Abschnitte werden
   * statt eines.
   */
  bundle_key?: string | null
}

export interface ArticlePlan {
  thesis: string          // Leitfaden-Satz für den Ghostwriter
  ordering: number[]      // 1-basierte Item-Indizes in optimaler Reihenfolge
  headings: Record<string, string>  // item index → deutsche Überschrift
  takeAngles: Record<string, string>  // item index → Blickwinkel-Satz für den Take
  retrievalHints: Record<string, string>  // item index → konzeptuelle Retrieval-Suchphrase
  articleTitle: string
  excerptBullets: string[]  // genau 3 Einträge
  category: string
  introParagraph: string
  bundleGroups?: { topic: number[]; recap: number[] }  // 1-basierte Item-Indizes je Bündel-Typ
}

/** Eine zusammengehörige Gruppe von Quellen, die EINEN Abschnitt ergibt. */
export interface BundleUnitIndices {
  bundleType: BundleType
  /** Was die Gruppe zusammenhält — Story-Schlüssel oder ersatzweise der Typ. */
  key: string
  /** 1-basierte Item-Indizes, in Eingabereihenfolge. */
  indices: number[]
}

export type BundleLengthRule =
  | { kind: 'sentences'; max: number }
  | { kind: 'chars'; max: number }

export type PipelineEvent =
  | { type: 'planning'; message: string }
  | { type: 'planned'; itemCount: number }
  | { type: 'writing'; current: number; total: number; title: string }
  | { type: 'written'; current: number; total: number }
  | { type: 'assembling' }
  | { type: 'proofreading'; message: string }
  | { type: 'proofread'; text: string }

// Minimale Form einer Write-Unit, die die Marker-Backstops brauchen.
// BundleWriteUnit ist strukturell zuweisbar; Tests können schlanke
// Fixtures übergeben, ohne PipelineItems zu bauen.
export type MarkerUnit =
  | { kind: 'bundle'; bundleType: BundleType; items: ReadonlyArray<{ id: string }> }
  | { kind: 'single'; item: { id: string } }

export interface SectionContext {
  cacheableUserPrefix: string
  companiesPerItem: Map<string, { public: string[]; premarket: string[] }>
  metadataBlock: string
  loadedPatterns: LearnedPattern[]
  recentSections?: EmbeddedRecentSection[]
}

export type BundleWriteUnit =
  | { kind: 'bundle'; bundleType: BundleType; items: PipelineItem[]; heading: string; takeAngle?: string; retrievalHint?: string }
  | {
      kind: 'single'
      item: PipelineItem
      heading: string
      takeAngle?: string
      retrievalHint?: string
      /**
       * Gesetzt, wenn dieser Abschnitt die EINZELFASSUNG eines Bündels ist —
       * derselbe Stoff im gewöhnlichen Format, zur Auswahl für den Autor.
       */
      alternativeTo?: string
    }

export interface WriteBatchResult {
  sections: string[]   // NUR die in DIESEM Aufruf geschriebenen, in Reihenfolge
  nextCursor: number
  done: boolean
}
