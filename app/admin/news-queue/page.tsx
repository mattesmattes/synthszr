'use client'

import { Fragment, useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import {
  ListTodo,
  Loader2,
  CheckCircle2,
  Clock,
  XCircle,
  SkipForward,
  Trash2,
  Play,
  RefreshCw,
  Eye,
  PieChart,
  Plus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Link,
  Sparkles,
  X
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { filterByTags, isTagRestMode } from '@/lib/news-queue/tag-filter'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const DAY_HEADER_FORMATTER = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})
import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible'
import { RankingSuggestionsPanel } from '@/components/admin/ranking-suggestions-panel'
import type { BundleType } from '@/lib/i18n/bundle-labels'
import { buildStoryBlocks } from '@/lib/news-queue/story-blocks'
import { applyMultiSelect } from '@/lib/news-queue/multi-select'
import {
  BULK_BUNDLE_PILLS,
  PAGE_SIZE,
  herkunftOf,
  truncateTitle,
  type BackfillResult,
  type BalancedSelection,
  type EmbeddingStatus,
  type FilterTag,
  type QueueItem,
  type QueueStats,
  type SourceDistribution,
  type SynthesisCandidateItem,
} from '@/components/admin/news-queue/types'
import { SourceEmbeddingsPanel } from '@/components/admin/news-queue/source-embeddings-panel'
import { ViewItemDialog } from '@/components/admin/news-queue/view-item-dialog'
import {
  AddFilterTagDialog,
  BalancedSelectionDialog,
  DeselectConfirmDialog,
  ImportCandidatesDialog,
  ManualAddDialog,
} from '@/components/admin/news-queue/queue-dialogs'

export default function NewsQueuePage() {
  const [stats, setStats] = useState<QueueStats | null>(null)
  const [distribution, setDistribution] = useState<SourceDistribution[]>([])
  const [items, setItems] = useState<QueueItem[]>([])
  const [totalItems, setTotalItems] = useState(0)
  const [currentPage, setCurrentPage] = useState(0)
  const [balancedSelection, setBalancedSelection] = useState<BalancedSelection[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set())
  const lastSelectedIdRef = useRef<string | null>(null)
  const masterCheckboxRef = useRef<HTMLInputElement>(null)
  const [statusFilter, setStatusFilter] = useState<string>('pending')
  // Day pager for pending: null = live (rolling 72h, last three days),
  // otherwise a YYYY-MM-DD string for a single calendar day in the past.
  const [viewDay, setViewDay] = useState<string | null>(null)
  const [viewingItem, setViewingItem] = useState<QueueItem | null>(null)
  const [loadingContent, setLoadingContent] = useState(false)
  const [showSidebar, setShowSidebar] = useState(false)
  // Assistiertes-Ranking-Vorschläge sind standardmäßig ausgeblendet; per
  // Toggle in der Top-Leiste (neben "Quellen & Embeddings") einblendbar.
  const [showRankingSuggestions, setShowRankingSuggestions] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [rescoreNotice, setRescoreNotice] = useState<string | null>(null)
  const [showDeselectConfirm, setShowDeselectConfirm] = useState(false)
  const [showBalancedDialog, setShowBalancedDialog] = useState(false)
  const [showImportDialog, setShowImportDialog] = useState(false)
  const [importDate, setImportDate] = useState<string>(new Date().toISOString().split('T')[0])
  const [candidateItems, setCandidateItems] = useState<SynthesisCandidateItem[]>([])
  const [selectedCandidates, setSelectedCandidates] = useState<Set<string>>(new Set())
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [minContentLength, setMinContentLength] = useState(1000)

  // Manual add dialog
  const [showManualAddDialog, setShowManualAddDialog] = useState(false)
  const [manualUrl, setManualUrl] = useState('')
  const [manualTitle, setManualTitle] = useState('')
  const [manualText, setManualText] = useState('')
  // Zähler und Fehler der laufenden Erfassungs-Sitzung. Der Dialog bleibt nach
  // dem Speichern offen (Betreiber-Wunsch 2026-08-07), damit mehrere Artikel
  // hintereinander eingetragen werden können — beide Werte gelten deshalb für
  // die Sitzung, nicht für einen einzelnen Artikel, und werden beim Schließen
  // zurückgesetzt.
  const [manualAddedCount, setManualAddedCount] = useState(0)
  const [manualError, setManualError] = useState<string | null>(null)
  const manualUrlRef = useRef<HTMLInputElement>(null)

  // Filter tags
  const [filterTags, setFilterTags] = useState<FilterTag[]>([])
  const [activeTagId, setActiveTagId] = useState<string | null>(null)
  // Schwarze „All"-Pille: hebt den Rest-Modus auf, Pending zeigt alles.
  const [showAllItems, setShowAllItems] = useState(false)
  const [tagDeleteMode, setTagDeleteMode] = useState(false)
  const [showAddTagDialog, setShowAddTagDialog] = useState(false)
  const [newTagLabel, setNewTagLabel] = useState('')
  const [tagSaving, setTagSaving] = useState(false)

  // Embedding status
  const [embeddingStatus, setEmbeddingStatus] = useState<{
    total: number
    withEmbeddings: number
    missingEmbeddings: number
    percentComplete: number
  } | null>(null)
  const [embeddingLoading, setEmbeddingLoading] = useState(true)
  const [backfillRunning, setBackfillRunning] = useState(false)
  const [backfillResult, setBackfillResult] = useState<{
    success: boolean
    message: string
    processed?: number
    remaining?: number
  } | null>(null)

  const fetchData = useCallback(async (page = currentPage) => {
    setLoading(true)
    try {
      // For pending: fetch all items (72h window or single-day pager
      // keeps the count manageable). For other statuses: paginate normally.
      // Cap sized for the rolling 3-day window: a single Cron run can
      // queue ~530 items per day (article + newsletter + webcrawl), so
      // three days ≈ 1600 items at peak (measured ~1324 for 72h). 2000
      // (the server's limit ceiling in route.ts) leaves headroom above
      // that so no day is silently dropped.
      const isPending = statusFilter === 'pending'
      const fetchLimit = isPending ? 2000 : PAGE_SIZE
      const offset = isPending ? 0 : page * PAGE_SIZE
      // Day pager → compute from/to as ISO timestamps in the browser's
      // local timezone. Sending UTC dates would mis-align with the
      // local-time day-grouping in the UI and hide items queued
      // around local midnight.
      let dayQuery = ''
      if (isPending && viewDay) {
        const [y, m, d] = viewDay.split('-').map(Number)
        const localStart = new Date(y, m - 1, d, 0, 0, 0, 0)
        const localEnd = new Date(y, m - 1, d + 1, 0, 0, 0, 0)
        dayQuery = `&from=${encodeURIComponent(localStart.toISOString())}&to=${encodeURIComponent(localEnd.toISOString())}`
      }
      const [statsRes, distRes, itemsRes] = await Promise.all([
        fetch('/api/admin/news-queue?action=stats'),
        fetch('/api/admin/news-queue?action=distribution'),
        fetch(`/api/admin/news-queue?action=list&status=${statusFilter}&limit=${fetchLimit}&offset=${offset}${dayQuery}`)
      ])

      if (statsRes.ok) setStats(await statsRes.json())
      if (distRes.ok) setDistribution(await distRes.json())
      if (itemsRes.ok) {
        const data = await itemsRes.json()
        setItems(data.items || [])
        setTotalItems(data.total || 0)
      }
    } catch (error) {
      console.error('Failed to fetch queue data:', error)
    }
    setLoading(false)
  }, [statusFilter, currentPage, viewDay])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  useEffect(() => {
    fetchEmbeddingStatus()
    fetchFilterTags()
  }, [])

  async function fetchFilterTags() {
    try {
      const res = await fetch('/api/admin/news-queue/filter-tags')
      if (res.ok) {
        const data = await res.json()
        setFilterTags(data.tags || [])
      }
    } catch (error) {
      console.error('Failed to fetch filter tags:', error)
    }
  }

  async function handleAddTag() {
    const label = newTagLabel.trim()
    if (!label) return
    setTagSaving(true)
    try {
      const res = await fetch('/api/admin/news-queue/filter-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      })
      if (res.ok) {
        const data = await res.json()
        if (data.tag) setFilterTags(prev => [...prev, data.tag])
        setNewTagLabel('')
        setShowAddTagDialog(false)
      }
    } catch (error) {
      console.error('Failed to add tag:', error)
    } finally {
      setTagSaving(false)
    }
  }

  async function handleDeleteTag(id: string) {
    try {
      const res = await fetch(`/api/admin/news-queue/filter-tags?id=${id}`, { method: 'DELETE' })
      if (res.ok) {
        setFilterTags(prev => prev.filter(t => t.id !== id))
        if (activeTagId === id) setActiveTagId(null)
      }
    } catch (error) {
      console.error('Failed to delete tag:', error)
    }
  }

  // Reset page and selection when filter changes
  useEffect(() => {
    setCurrentPage(0)
    setSelectedItems(new Set())
    lastSelectedIdRef.current = null
    // Leaving the pending tab also exits the day pager — the date
    // navigator only makes sense for pending items.
    if (statusFilter !== 'pending') setViewDay(null)
  }, [statusFilter])

  useEffect(() => {
    setSelectedItems(new Set())
    lastSelectedIdRef.current = null
  }, [viewDay, currentPage])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (
        viewingItem ||
        showImportDialog ||
        showManualAddDialog ||
        showAddTagDialog ||
        showDeselectConfirm ||
        showBalancedDialog
      ) {
        return
      }
      if (selectedItems.size > 0) {
        setSelectedItems(new Set())
        lastSelectedIdRef.current = null
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    selectedItems.size,
    viewingItem,
    showImportDialog,
    showManualAddDialog,
    showAddTagDialog,
    showDeselectConfirm,
    showBalancedDialog,
  ])

  // Fetch content from daily_repo when preview dialog opens and content is missing
  useEffect(() => {
    if (!viewingItem || viewingItem.content || !viewingItem.daily_repo_id) return

    setLoadingContent(true)
    fetch(`/api/admin/news-queue?action=get-content&id=${viewingItem.id}`)
      .then(res => res.json())
      .then(data => {
        if (data.content) {
          setViewingItem(prev => prev ? { ...prev, content: data.content } : null)
        }
      })
      .catch(err => console.error('Failed to fetch content:', err))
      .finally(() => setLoadingContent(false))
  }, [viewingItem?.id])

  async function fetchEmbeddingStatus() {
    setEmbeddingLoading(true)
    try {
      const response = await fetch('/api/admin/backfill-embeddings')
      if (response.ok) {
        const data = await response.json()
        setEmbeddingStatus(data)
      }
    } catch (error) {
      console.error('Failed to fetch embedding status:', error)
    } finally {
      setEmbeddingLoading(false)
    }
  }

  async function runBackfill() {
    setBackfillRunning(true)
    setBackfillResult(null)
    try {
      const response = await fetch('/api/admin/backfill-embeddings?batchSize=200', { method: 'POST' })
      const data = await response.json()
      setBackfillResult({
        success: data.success,
        message: data.message,
        processed: data.processed,
        remaining: data.remaining,
      })
      // Refresh status after backfill
      fetchEmbeddingStatus()
    } catch (error) {
      setBackfillResult({
        success: false,
        message: 'Netzwerkfehler beim Backfill',
      })
    } finally {
      setBackfillRunning(false)
    }
  }

  const fetchBalancedSelection = async () => {
    try {
      const res = await fetch('/api/admin/news-queue?action=balanced&max=10')
      if (res.ok) {
        const data = await res.json()
        setBalancedSelection(data)
        setShowBalancedDialog(true)
      }
    } catch (error) {
      console.error('Failed to fetch balanced selection:', error)
    }
  }

  const handleRescoreLastDay = async () => {
    setActionLoading('rescore-pending')
    setRescoreNotice(null)
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rescore-pending', days: 1, onlyUnscored: true, limit: 1000 }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setRescoreNotice(`Fehler beim Neubewerten (HTTP ${res.status}): ${data.error || 'Unbekannt'}`)
      } else {
        setRescoreNotice(
          `24h neu bewertet: ${data.rescored ?? 0}, Junk entfernt: ${data.junkSkipped ?? 0}${data.errors ? `, Fehler: ${data.errors}` : ''}`
        )
        await fetchData()
      }
    } catch (error) {
      console.error('Rescore failed:', error)
      setRescoreNotice('Netzwerkfehler beim Neubewerten.')
    }
    setActionLoading(null)
  }

  const fetchCandidates = async (date: string) => {
    setLoadingCandidates(true)
    setSelectedCandidates(new Set())
    try {
      const res = await fetch(`/api/admin/synthesis-candidates?date=${date}`)
      if (res.ok) {
        const data = await res.json()
        setCandidateItems(data.items || [])
      } else {
        setCandidateItems([])
      }
    } catch (error) {
      console.error('Failed to fetch synthesis candidates:', error)
      setCandidateItems([])
    }
    setLoadingCandidates(false)
  }

  const handleImportToQueue = async () => {
    if (selectedCandidates.size === 0) return
    setActionLoading('import')
    try {
      // Get selected candidates with their scores
      const selected = candidateItems.filter(c => selectedCandidates.has(c.id))
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add-from-synthesis',
          candidates: selected.map(c => ({
            source_item_id: c.source_item_id,
            title: c.title,
            source_identifier: c.source_email || c.source_url || 'unknown',
            source_url: c.source_url,
            originality_score: c.originality_score,
            relevance_score: c.relevance_score
          }))
        })
      })
      if (res.ok) {
        const data = await res.json()
        toast.success(`${data.added} Items hinzugefügt, ${data.skipped} übersprungen`)
        setShowImportDialog(false)
        setSelectedCandidates(new Set())
        fetchData()
      }
    } catch (error) {
      console.error('Import failed:', error)
    }
    setActionLoading(null)
  }

  const toggleCandidateSelect = (id: string) => {
    const newSelected = new Set(selectedCandidates)
    if (newSelected.has(id)) {
      newSelected.delete(id)
    } else {
      newSelected.add(id)
    }
    setSelectedCandidates(newSelected)
  }

  const selectAllCandidates = () => {
    if (selectedCandidates.size === candidateItems.length) {
      setSelectedCandidates(new Set())
    } else {
      setSelectedCandidates(new Set(candidateItems.map(i => i.id)))
    }
  }

  const handleManualAdd = async () => {
    if (!manualUrl || !manualTitle || !manualText) return
    setActionLoading('manual-add')
    try {
      let sourceEmail: string
      try {
        sourceEmail = new URL(manualUrl).hostname
      } catch {
        sourceEmail = manualUrl
      }
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add',
          items: [{
            title: manualTitle,
            content: manualText,
            excerpt: manualText.slice(0, 200),
            sourceUrl: manualUrl,
            sourceEmail,
            // Manually added items get a flat total_score of ~20 — well
            // above the normal ceiling (~11) so they sit at the top of
            // the pending list. total_score is GENERATED ALWAYS as
            //   source_pub_rate*17.5 + relevance*0.82 + synthesis*0.31
            //   + min(content_length/10000,1)*0.31
            // → with all axes maxed + source_pub_rate=0.48 we land at
            //   0.48*17.5 + 10*0.82 + 10*0.31 + 1*0.31 ≈ 20.05.
            synthesisScore: 10,
            relevanceScore: 10,
            uniquenessScore: 10,
            sourcePubRate: 0.48,
            // Marker for the UI badge + downstream filtering.
            metadata: { manual: true },
          }]
        })
      })
      if (res.ok) {
        const data = await res.json()
        // Kein alert und kein Schliessen mehr: der Dialog IST der Arbeitsplatz
        // fuer eine Serie von Artikeln. Frueher unterbrach ein Bestaetigungs-
        // Popup nach jedem einzelnen, und der Dialog musste danach neu geoeffnet
        // werden — drei Klicks je Artikel, von denen keiner etwas beitrug.
        // Stattdessen Felder leeren und den Fokus zurueck in die URL: der
        // naechste Artikel laesst sich sofort einfuegen.
        setManualUrl('')
        setManualTitle('')
        setManualText('')
        setManualAddedCount((n) => n + (data.added ?? 1))
        manualUrlRef.current?.focus()
        fetchData()
      } else {
        // OHNE Erfolgsmeldung MUSS der Fehlerfall sichtbar sein, sonst sieht ein
        // Fehlschlag genauso aus wie ein Erfolg — nur dass der eingefuegte Text
        // noch im Formular steht. Die Felder bleiben hier absichtlich gefuellt,
        // damit nichts verloren geht und der Knopf erneut gedrueckt werden kann.
        setManualError(`Nicht gespeichert (HTTP ${res.status}). Der Text bleibt stehen.`)
      }
    } catch (error) {
      console.error('Manual add failed:', error)
      setManualError('Nicht gespeichert (Netzwerkfehler). Der Text bleibt stehen.')
    }
    setActionLoading(null)
  }

  const handleDeselectAll = async () => {
    setShowDeselectConfirm(false)
    setActionLoading('deselect-all')
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset-selected' })
      })
      if (res.ok) {
        const data = await res.json()
        toast.success(`${data.reset} Items zurück auf pending gesetzt`)
        fetchData()
      }
    } catch (error) {
      console.error('Deselect all failed:', error)
    }
    setActionLoading(null)
  }

  const handleExpire = async () => {
    setActionLoading('expire')
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'expire' })
      })
      if (res.ok) {
        const data = await res.json()
        toast.info(`${data.expired} Items abgelaufen`)
        fetchData()
      }
    } catch (error) {
      console.error('Expire failed:', error)
    }
    setActionLoading(null)
  }

  const clearSelection = () => {
    setSelectedItems(new Set())
    lastSelectedIdRef.current = null
  }

  const handleSkip = async (reason: string) => {
    if (visibleSelectedIds.length === 0) return
    setActionLoading('skip')
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'skip',
          itemIds: visibleSelectedIds,
          reason
        })
      })
      if (res.ok) {
        clearSelection()
        fetchData()
      }
    } catch (error) {
      console.error('Skip failed:', error)
    }
    setActionLoading(null)
  }

  const handleSelect = async () => {
    if (visibleSelectedIds.length === 0) return
    setActionLoading('select')
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'select',
          itemIds: visibleSelectedIds
        })
      })
      if (res.ok) {
        const data = await res.json()
        if (data.error) {
          toast.error(`Fehler: ${data.error}`)
        } else {
          clearSelection()
          fetchData()
        }
      }
    } catch (error) {
      console.error('Select failed:', error)
    }
    setActionLoading(null)
  }

  const handleBulkBundleType = async (tag: BundleType | null) => {
    const targetIds = visibleSelectedIds
    if (targetIds.length === 0) return
    if (statusFilter === 'pending' && tag === null) return

    setActionLoading('bulk-bundle')
    const targetSet = new Set(targetIds)

    try {
      if (statusFilter === 'pending' && tag !== null) {
        const selectRes = await fetch('/api/admin/news-queue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'select', itemIds: targetIds }),
        })
        const selectData = await selectRes.json().catch(() => ({}))
        if (!selectRes.ok || selectData.error) {
          toast.error(`Fehler beim Auswählen: ${selectData.error || `HTTP ${selectRes.status}`}`)
          setActionLoading(null)
          return
        }

        const labelRes = await fetch('/api/admin/news-queue/bundle-type', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: targetIds, bundle_type: tag }),
        })
        const labelData = await labelRes.json().catch(() => ({}))
        if (!labelRes.ok || !labelData.ok) {
          toast.error(`Fehler beim Setzen des Labels: ${labelData.error || `HTTP ${labelRes.status}`}`)
        } else {
          setItems(prev => prev.filter(item => !targetSet.has(item.id)))
          clearSelection()
        }
        await fetchData()
        setActionLoading(null)
        return
      }

      // Selected view: optimistic batch relabel
      const previousTypes = new Map<string, BundleType | null>()
      for (const item of items) {
        if (targetSet.has(item.id)) {
          previousTypes.set(item.id, item.bundle_type ?? null)
        }
      }
      setItems(prev =>
        prev.map(item => (targetSet.has(item.id) ? { ...item, bundle_type: tag } : item)),
      )

      const res = await fetch('/api/admin/news-queue/bundle-type', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: targetIds, bundle_type: tag }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        setItems(prev =>
          prev.map(item =>
            previousTypes.has(item.id)
              ? { ...item, bundle_type: previousTypes.get(item.id) ?? null }
              : item,
          ),
        )
        toast.error(`Fehler: ${data.error || 'Unbekannter Fehler'}`)
      } else {
        clearSelection()
      }
    } catch (error) {
      console.error('Bulk bundle type update failed:', error)
      toast.error('Netzwerkfehler beim Setzen des Labels')
    }
    setActionLoading(null)
  }

  const handleBulkDelete = async () => {
    const targetIds = visibleSelectedIds
    if (targetIds.length === 0) return

    setActionLoading('bulk-delete')
    const targetSet = new Set(targetIds)

    try {
      const payload =
        statusFilter === 'pending'
          ? { action: 'skip', itemIds: targetIds, reason: 'manual_remove' }
          : { action: 'reset-items', itemIds: targetIds, source: 'queue' }

      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && !data.error) {
        setItems(prev => prev.filter(item => !targetSet.has(item.id)))
        clearSelection()
        await fetchData()
      } else {
        toast.error(`Fehler: ${data.error || `HTTP ${res.status}`}`)
      }
    } catch (error) {
      console.error('Bulk delete failed:', error)
      toast.error('Netzwerkfehler beim Löschen')
    }
    setActionLoading(null)
  }

  const handleUnselect = async (itemId: string) => {
    setActionLoading(`unselect-${itemId}`)
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reset-item',
          itemId,
          // Abwaehlen in der Queue-Ansicht kenntlich machen (Vertrag 2.4,
          // source 'queue'): Die Route leitet daraus reason 'queue_remove' ab.
          // Ohne source saehe dieses Abwaehlen im Event aus wie ein Aufruf
          // eines alten Clients (reason null) und waere vom Final Cut im Draft
          // ('draft_remove') nicht zu trennen.
          source: 'queue'
        })
      })
      const data = await res.json()
      if (res.ok && data.success) {
        // Remove item from local state immediately for better UX
        setItems(prev => prev.filter(item => item.id !== itemId))
        // Then refresh to get accurate data
        await fetchData()
      } else {
        console.error('Unselect failed:', data.error)
        toast.error(`Fehler: ${data.error || 'Unbekannter Fehler'}`)
      }
    } catch (error) {
      console.error('Unselect failed:', error)
      toast.error('Netzwerkfehler beim Zurücksetzen')
    }
    setActionLoading(null)
  }

  // Toggle a bundle tag ("Thema des Tages" / "Nachlese") on a selected item.
  // Exclusive: clicking the active tag clears it, clicking the other tag switches.
  const handleBundleType = async (itemId: string, tag: BundleType) => {
    const current = items.find(item => item.id === itemId)?.bundle_type ?? null
    const nextValue = current === tag ? null : tag
    setActionLoading(`bundle-${itemId}`)
    setItems(prev => prev.map(item => item.id === itemId ? { ...item, bundle_type: nextValue } : item))
    try {
      const res = await fetch('/api/admin/news-queue/bundle-type', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: itemId, bundle_type: nextValue })
      })
      const data = await res.json()
      if (!res.ok || !data.ok) {
        // Revert optimistic update on failure
        setItems(prev => prev.map(item => item.id === itemId ? { ...item, bundle_type: current } : item))
        toast.error(`Fehler: ${data.error || 'Unbekannter Fehler'}`)
      }
    } catch (error) {
      console.error('Bundle type update failed:', error)
      setItems(prev => prev.map(item => item.id === itemId ? { ...item, bundle_type: current } : item))
      toast.error('Netzwerkfehler beim Setzen des Tags')
    }
    setActionLoading(null)
  }

  // Select a single item immediately (moves from pending to selected)
  const handleSelectSingle = async (itemId: string) => {
    setActionLoading(`select-${itemId}`)
    try {
      const res = await fetch('/api/admin/news-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'select',
          itemIds: [itemId]
        })
      })
      const data = await res.json()
      if (res.ok && !data.error) {
        // Remove item from local state immediately for better UX
        setItems(prev => prev.filter(item => item.id !== itemId))
        // Update stats locally
        if (stats) {
          setStats({ ...stats, pending: Math.max(0, stats.pending - 1), selected: stats.selected + 1 })
        }
      } else {
        toast.error(`Fehler: ${data.error || 'Unbekannter Fehler'}`)
      }
    } catch (error) {
      console.error('Select failed:', error)
      toast.error('Netzwerkfehler beim Auswählen')
    }
    setActionLoading(null)
  }

  // A suggestion "Behalten" in the ranking panel moved the item to the selected
  // queue server-side (status='selected'); reflect it in the page right away so
  // it leaves the pending list and bumps the selected count.
  const handleSuggestionAccepted = (queueItemId: string) => {
    setItems((prev) => prev.filter((item) => item.id !== queueItemId))
    setStats((prev) => (prev ? { ...prev, pending: Math.max(0, prev.pending - 1), selected: prev.selected + 1 } : prev))
  }

  const handleToggleSelect = (id: string, shiftKey: boolean = false) => {
    const next = applyMultiSelect({
      visibleIds: visibleItemIds,
      selected: selectedItems,
      anchorId: lastSelectedIdRef.current,
      clickedId: id,
      shiftKey,
    })
    setSelectedItems(next.selected)
    lastSelectedIdRef.current = next.anchorId
  }

  const selectAll = () => {
    if (visibleItemIds.length > 0 && visibleSelectedIds.length === visibleItemIds.length) {
      clearSelection()
    } else {
      setSelectedItems(new Set(visibleItemIds))
      lastSelectedIdRef.current = null
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'pending': return <Clock className="h-3 w-3" />
      case 'selected': return <Play className="h-3 w-3" />
      case 'used': return <CheckCircle2 className="h-3 w-3" />
      case 'expired': return <XCircle className="h-3 w-3" />
      case 'skipped': return <SkipForward className="h-3 w-3" />
      default: return null
    }
  }

  // Get synthesis score gradient color: cyan (low) → neon yellow (mid) → neon orange (high)
  const getSynthesisScoreColor = (score: number, minScore: number, maxScore: number, hasScores: boolean) => {
    if (!hasScores) return 'transparent'

    if (minScore === maxScore) return '#CCFF00' // neon yellow if all same

    // Normalize to 0-1 range
    const normalized = (score - minScore) / (maxScore - minScore)

    // Three-stop gradient: cyan (0) → neon yellow (0.5) → neon orange (1)
    // Cyan: #00FFFF, Neon Yellow: #CCFF00, Neon Orange: #FF6B00
    if (normalized <= 0.5) {
      // Interpolate from cyan to neon yellow
      const t = normalized * 2 // 0 to 1
      const r = Math.round(0 + t * 204)    // 0 → 204
      const g = Math.round(255 - t * 0)     // 255 → 255
      const b = Math.round(255 - t * 255)   // 255 → 0
      return `rgb(${r}, ${g}, ${b})`
    } else {
      // Interpolate from neon yellow to neon orange
      const t = (normalized - 0.5) * 2 // 0 to 1
      const r = Math.round(204 + t * 51)   // 204 → 255
      const g = Math.round(255 - t * 148)  // 255 → 107
      const b = Math.round(0)              // 0 → 0
      return `rgb(${r}, ${g}, ${b})`
    }
  }

  // Filter items by minimum content length and tag pills (lib/news-queue/tag-filter.ts).
  // Ohne aktive Pille zeigt „Pending" nur den Rest, den keine Pille trifft —
  // außer die schwarze „All"-Pille ist aktiv.
  const activeTag = useMemo(
    () => (activeTagId ? filterTags.find(t => t.id === activeTagId) ?? null : null),
    [activeTagId, filterTags],
  )
  const tagRestMode = isTagRestMode({ status: statusFilter, hasActiveTag: !!activeTag, showAll: showAllItems, tagCount: filterTags.length })
  const filteredItems = useMemo(
    () =>
      filterByTags(
        items.filter(item => {
          const len = item.content_length ?? item.content?.length
          return !(len !== undefined && len !== null && len < minContentLength)
        }),
        {
          activeLabel: activeTag?.label ?? null,
          allLabels: filterTags.map(t => t.label),
          restMode: tagRestMode,
          // Die Herkunft gehört mit in die Suche: Sonst findet ein Filter-Tag
          // „Techmeme" nichts, obwohl das Badge daneben sichtbar „Techmeme" sagt.
          // Gilt für alle Herkünfte gleichermaßen — auch „Web" und „Manual" sind
          // damit filterbar.
          haystackOf: item => `${item.title ?? ''} ${item.excerpt ?? ''} ${item.source_identifier ?? ''} ${item.source_display_name ?? ''} ${herkunftOf(item)?.label ?? ''}`,
        },
      ),
    [items, minContentLength, activeTag, filterTags, tagRestMode],
  )

  // Compute min/max total score once in O(n) instead of Math.min/max(...allScores) per row
  const scoreBounds = useMemo(() => {
    if (filteredItems.length === 0) {
      return { min: 0, max: 0, hasScores: false }
    }
    let min = Infinity
    let max = -Infinity
    for (const item of filteredItems) {
      if (item.total_score < min) min = item.total_score
      if (item.total_score > max) max = item.total_score
    }
    return { min, max, hasScores: true }
  }, [filteredItems])

  // Group items by calendar day (newest day first), sorted by score within each day,
  // computing buildStoryBlocks() once per bucket.
  const dayGroups = useMemo(() => {
    const groups = new Map<string, { dateMs: number; items: QueueItem[] }>()
    for (const item of filteredItems) {
      const d = new Date(item.queued_at)
      const dayKey = DAY_HEADER_FORMATTER.format(d)
      const dayMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      let bucket = groups.get(dayKey)
      if (!bucket) {
        bucket = { dateMs: dayMidnight, items: [] }
        groups.set(dayKey, bucket)
      }
      bucket.items.push(item)
    }
    return Array.from(groups.entries())
      .sort(([, a], [, b]) => b.dateMs - a.dateMs)
      .map(([key, { items: bucketItems }]) => {
        const blocks = buildStoryBlocks(bucketItems)
        return { key, items: blocks.map((e) => e.item), blocks }
      })
  }, [filteredItems])

  const nonPendingBlocks = useMemo(
    () => (statusFilter === 'pending' ? [] : buildStoryBlocks(filteredItems)),
    [statusFilter, filteredItems],
  )

  const visibleItemIds = useMemo(
    () =>
      statusFilter === 'pending'
        ? dayGroups.flatMap((g) => g.blocks.map((b) => b.item.id))
        : nonPendingBlocks.map((b) => b.item.id),
    [statusFilter, dayGroups, nonPendingBlocks],
  )
  const visibleSelectedIds = visibleItemIds.filter((id) => selectedItems.has(id))

  useEffect(() => {
    if (masterCheckboxRef.current) {
      masterCheckboxRef.current.indeterminate =
        visibleSelectedIds.length > 0 && visibleSelectedIds.length < visibleItemIds.length
    }
  }, [visibleSelectedIds.length, visibleItemIds.length])

  return (
    <Collapsible open={showSidebar} onOpenChange={setShowSidebar}>
    <div className="p-4 md:p-6 lg:p-8 max-w-full overflow-x-hidden">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-card text-foreground shadow-xs">
            <ListTodo className="h-5 w-5" />
          </span>
          News Queue
        </h1>
        {/* Action Toolbar — 2 Zonen: Primäraktionen links, Filter & Ansichten rechts */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-card p-2.5 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="text-xs font-semibold bg-[#CCFF00] text-black border-[#CCFF00] hover:bg-[#CCFF00]/90 hover:text-black shadow-xs"
              onClick={() => setShowManualAddDialog(true)}
            >
              <Link className="h-3 w-3 mr-1" />
              Artikel hinzufügen
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-xs"
              onClick={() => {
                setShowImportDialog(true)
                fetchCandidates(importDate)
              }}
            >
              <Plus className="h-3 w-3 mr-1" />
              Manuell nachimportieren
            </Button>
            {statusFilter === 'pending' && (
              <Select
                value={viewDay ?? 'current'}
                onValueChange={(value) => setViewDay(value === 'current' ? null : value)}
              >
                <SelectTrigger className="h-8 text-xs w-[210px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="current">Aktuell (letzte 3 Tage)</SelectItem>
                  {[3, 4, 5].map((daysAgo) => {
                    const d = new Date()
                    d.setDate(d.getDate() - daysAgo)
                    d.setHours(0, 0, 0, 0)
                    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                    const label = d.toLocaleDateString('de-DE', {
                      weekday: 'short',
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                    })
                    return (
                      <SelectItem key={iso} value={iso}>
                        {label}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {stats && stats.selected > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="text-xs text-blue-600 border-blue-300 hover:bg-blue-50 dark:text-blue-400 dark:border-blue-500/40 dark:hover:bg-blue-950/40"
                onClick={() => setShowDeselectConfirm(true)}
                disabled={actionLoading === 'deselect-all'}
              >
                {actionLoading === 'deselect-all' ? (
                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                ) : (
                  <X className="h-3 w-3 mr-1" />
                )}
                Alle deselectieren ({stats.selected})
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className={`text-xs ${showRankingSuggestions ? 'bg-secondary border-foreground/20' : ''}`}
              onClick={() => setShowRankingSuggestions((v) => !v)}
              title="Assistiertes-Ranking-Vorschläge ein-/ausblenden"
            >
              <Sparkles className="h-3 w-3 mr-1" />
              Ranking-Vorschläge
            </Button>
            <CollapsibleTrigger asChild>
              <Button variant="outline" size="sm" className="text-xs">
                <PieChart className="h-3 w-3 mr-1" />
                Quellen & Embeddings
                {distribution.some(d => d.percentage_of_total > 30) && (
                  <Badge variant="destructive" className="text-[9px] px-1 py-0 ml-1">!</Badge>
                )}
                <ChevronDown className={`h-3 w-3 ml-1 transition-transform ${showSidebar ? 'rotate-180' : ''}`} />
              </Button>
            </CollapsibleTrigger>
            <Button
              variant="outline"
              size="sm"
              className="text-xs"
              onClick={handleRescoreLastDay}
              disabled={actionLoading === 'rescore-pending'}
              title="Unbewertete (3/3) Artikel der letzten 24 Stunden mit dem neuen Kriterienkatalog neu bewerten"
            >
              {actionLoading === 'rescore-pending' ? (
                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3 mr-1" />
              )}
              24h neu bewerten
            </Button>
          </div>
        </div>
      </div>

      {rescoreNotice && (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
          <span>{rescoreNotice}</span>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setRescoreNotice(null)}
            aria-label="Hinweis schließen"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Stats Cards / Tab Navigation */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6 min-w-0 overflow-hidden">
          <Card
            className={`cursor-pointer transition-all min-w-0 overflow-hidden ${statusFilter === 'pending' ? 'ring-2 ring-yellow-500 bg-yellow-500/5' : 'hover:bg-muted/50'}`}
            onClick={() => setStatusFilter('pending')}
          >
            <CardContent className="p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Clock className="h-3.5 w-3.5 text-yellow-500 shrink-0" />
                  <div className={`text-xs truncate ${statusFilter === 'pending' ? 'text-yellow-600 font-medium' : 'text-muted-foreground'}`}>Pending</div>
                </div>
                <div className="text-base font-bold">{stats.pending}</div>
              </div>
            </CardContent>
          </Card>
          <Card
            className={`cursor-pointer transition-all min-w-0 overflow-hidden ${statusFilter === 'selected' ? 'ring-2 ring-blue-500 bg-blue-500/5' : 'hover:bg-muted/50'}`}
            onClick={() => setStatusFilter('selected')}
          >
            <CardContent className="p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Play className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                  <div className={`text-xs truncate ${statusFilter === 'selected' ? 'text-blue-600 font-medium' : 'text-muted-foreground'}`}>Selected</div>
                </div>
                <div className="text-base font-bold">{stats.selected}</div>
              </div>
            </CardContent>
          </Card>
          <Card
            className={`cursor-pointer transition-all min-w-0 overflow-hidden ${statusFilter === 'used' ? 'ring-2 ring-green-500 bg-green-500/5' : 'hover:bg-muted/50'}`}
            onClick={() => setStatusFilter('used')}
          >
            <CardContent className="p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-500 shrink-0" />
                  <div className={`text-xs truncate ${statusFilter === 'used' ? 'text-green-600 font-medium' : 'text-muted-foreground'}`}>Used</div>
                </div>
                <div className="text-base font-bold">{stats.used}</div>
              </div>
            </CardContent>
          </Card>
          <Card
            className={`cursor-pointer transition-all min-w-0 overflow-hidden ${statusFilter === 'expired' ? 'ring-2 ring-gray-500 bg-gray-500/5' : 'hover:bg-muted/50'}`}
            onClick={() => setStatusFilter('expired')}
          >
            <CardContent className="p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <XCircle className="h-3.5 w-3.5 text-gray-500 shrink-0" />
                  <div className={`text-xs truncate ${statusFilter === 'expired' ? 'text-gray-600 font-medium' : 'text-muted-foreground'}`}>Expired</div>
                </div>
                <div className="text-base font-bold">{stats.expired}</div>
              </div>
            </CardContent>
          </Card>
          <Card
            className={`cursor-pointer transition-all min-w-0 overflow-hidden ${statusFilter === 'skipped' ? 'ring-2 ring-orange-500 bg-orange-500/5' : 'hover:bg-muted/50'}`}
            onClick={() => setStatusFilter('skipped')}
          >
            <CardContent className="p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <SkipForward className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                  <div className={`text-xs truncate ${statusFilter === 'skipped' ? 'text-orange-600 font-medium' : 'text-muted-foreground'}`}>Skipped</div>
                </div>
                <div className="text-base font-bold">{stats.skipped}</div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Collapsible Content: Source Distribution & Embeddings */}
      <SourceEmbeddingsPanel
        distribution={distribution}
        embeddingLoading={embeddingLoading}
        embeddingStatus={embeddingStatus}
        backfillRunning={backfillRunning}
        backfillResult={backfillResult}
        onRunBackfill={runBackfill}
      />

      {/* Filter Tags */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {/* „All": fest, nicht löschbar — im Lösch-Modus ausgeblendet. */}
        {!tagDeleteMode && (
          <button
            type="button"
            onClick={() => {
              setShowAllItems(prev => !prev)
              setActiveTagId(null)
            }}
            className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium transition-all border bg-zinc-900 text-white ${
              showAllItems ? 'ring-2 ring-offset-1 ring-zinc-900 border-zinc-900' : 'border-transparent hover:opacity-80'
            }`}
            title="Alle Meldungen zeigen, ohne Filter"
          >
            All
          </button>
        )}
        {filterTags.map(tag => {
          const isActive = activeTagId === tag.id
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => {
                if (tagDeleteMode) {
                  handleDeleteTag(tag.id)
                } else {
                  setActiveTagId(isActive ? null : tag.id)
                  setShowAllItems(false)
                }
              }}
              className={`group inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-all border ${
                tagDeleteMode
                  ? 'border-red-500 hover:bg-red-500/10 cursor-pointer ring-1 ring-red-500/40'
                  : isActive
                  ? 'ring-2 ring-offset-1 ring-zinc-900'
                  : 'border-transparent hover:opacity-80'
              }`}
              style={{
                backgroundColor: tagDeleteMode ? 'transparent' : tag.color,
                color: tagDeleteMode ? '#dc2626' : '#0a0a0a',
              }}
              title={tagDeleteMode ? `Tag "${tag.label}" löschen` : `Filtern nach "${tag.label}"`}
            >
              {tagDeleteMode && <X className="h-3 w-3" />}
              <span>{tag.label}</span>
            </button>
          )
        })}
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          onClick={() => setShowAddTagDialog(true)}
          title="Tag hinzufügen"
        >
          <Plus className="h-3 w-3" />
        </Button>
        {filterTags.length > 0 && (
          <Button
            size="sm"
            variant={tagDeleteMode ? 'destructive' : 'outline'}
            className="h-7 px-2 text-xs"
            onClick={() => setTagDeleteMode(prev => !prev)}
            title={tagDeleteMode ? 'Lösch-Modus beenden' : 'Lösch-Modus für Tags'}
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        )}
        {(activeTag || showAllItems) && !tagDeleteMode && (
          <button
            type="button"
            onClick={() => { setActiveTagId(null); setShowAllItems(false) }}
            className="text-[10px] text-muted-foreground hover:text-foreground underline"
          >
            Filter zurücksetzen
          </button>
        )}
      </div>

      {/* Min Content Length Filter */}
      {!loading && items.length > 0 && (
        <div className="flex items-center gap-4 mb-4">
          <label className="text-xs text-muted-foreground whitespace-nowrap">
            Min. Artikellänge
          </label>
          <Slider
            value={[minContentLength]}
            onValueChange={([v]) => setMinContentLength(v)}
            min={250}
            max={30000}
            step={250}
            className="flex-1 max-w-xs"
          />
          <span className="text-xs font-mono font-medium w-20 text-right">
            {minContentLength.toLocaleString('de-DE')} Z.
          </span>
          {filteredItems.length !== items.length && (
            <span className="text-[10px] text-muted-foreground">
              {filteredItems.length}/{items.length} Items
              {tagRestMode && ' · Rest: ohne Treffer in den Filtern'}
            </span>
          )}
        </div>
      )}

      {showRankingSuggestions && (
        <div className="mb-6">
          <RankingSuggestionsPanel onAccepted={handleSuggestionAccepted} />
        </div>
      )}

      {/* Queue Items - Full Width */}
      <div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : filteredItems.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <ListTodo className="h-8 w-8 mx-auto mb-3 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">
                  {items.length > 0
                    ? `Keine Items mit mindestens ${minContentLength.toLocaleString('de-DE')} Zeichen (${items.length} Items ausgeblendet)`
                    : `Keine Items mit Status "${statusFilter}"`}
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="p-0">
                {/* Selection & Bulk Action Header */}
                <div
                  className={`flex flex-wrap items-center gap-2 px-3 py-2 border-b text-xs transition-colors ${
                    visibleSelectedIds.length > 0
                      ? 'bg-lime-50/90 dark:bg-lime-950/30 border-lime-300/60 dark:border-lime-800/60'
                      : 'bg-muted/30'
                  }`}
                >
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      ref={masterCheckboxRef}
                      type="checkbox"
                      checked={visibleItemIds.length > 0 && visibleSelectedIds.length === visibleItemIds.length}
                      onChange={selectAll}
                      aria-label="Alle sichtbaren Artikel auswählen"
                      className="h-3.5 w-3.5 rounded border-muted-foreground/40 accent-zinc-900 dark:accent-lime-400 cursor-pointer"
                    />
                    {visibleSelectedIds.length === 0 ? (
                      <span className="text-muted-foreground">
                        Alle auswählen ({visibleItemIds.length})
                      </span>
                    ) : (
                      <span className="font-semibold text-foreground">
                        {visibleSelectedIds.length} ausgewählt
                      </span>
                    )}
                  </label>

                  {visibleSelectedIds.length === 0 ? (
                    <span className="ml-auto text-[11px] text-muted-foreground hidden sm:inline">
                      Checkbox oder Shift+Klick zum Mehrfach-Auswählen
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={clearSelection}
                        className="text-muted-foreground hover:text-foreground p-0.5 rounded"
                        title="Auswahl aufheben (Esc)"
                        aria-label="Auswahl aufheben"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5 ml-1">
                        {statusFilter === 'pending' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[11px] px-2 bg-background"
                            onClick={handleSelect}
                            disabled={actionLoading !== null}
                          >
                            {actionLoading === 'select' ? (
                              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                            ) : (
                              <Play className="h-3 w-3 mr-1" />
                            )}
                            Select ({visibleSelectedIds.length})
                          </Button>
                        )}

                        {(statusFilter === 'pending' || statusFilter === 'selected') && (
                          <div className="flex flex-wrap items-center gap-1">
                            {BULK_BUNDLE_PILLS.map(({ tag, label, cls }) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => handleBulkBundleType(tag)}
                                disabled={actionLoading !== null}
                                title={
                                  statusFilter === 'pending'
                                    ? `Auswählen & als „${label}" labeln`
                                    : `Alle ${visibleSelectedIds.length} als „${label}" labeln`
                                }
                                className={`text-[10px] px-2 h-6 rounded-full border font-medium whitespace-nowrap transition-opacity disabled:opacity-50 ${cls}`}
                              >
                                {actionLoading === 'bulk-bundle' ? '…' : label}
                              </button>
                            ))}
                            {statusFilter === 'selected' && (
                              <button
                                type="button"
                                onClick={() => handleBulkBundleType(null)}
                                disabled={actionLoading !== null}
                                title="Label bei allen ausgewählten Artikeln entfernen"
                                className="text-[10px] px-2 h-6 rounded-full border border-muted-foreground/40 bg-background text-muted-foreground hover:text-foreground whitespace-nowrap transition-colors disabled:opacity-50"
                              >
                                Ohne Label
                              </button>
                            )}
                          </div>
                        )}

                        {statusFilter === 'pending' && (
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-6 text-[11px] px-2"
                            onClick={handleBulkDelete}
                            disabled={actionLoading !== null}
                          >
                            {actionLoading === 'bulk-delete' ? (
                              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3 mr-1" />
                            )}
                            Löschen ({visibleSelectedIds.length})
                          </Button>
                        )}

                        {statusFilter === 'selected' && (
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-6 text-[11px] px-2"
                            onClick={handleBulkDelete}
                            disabled={actionLoading !== null}
                          >
                            {actionLoading === 'bulk-delete' ? (
                              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3 mr-1" />
                            )}
                            Aus Auswahl entfernen ({visibleSelectedIds.length})
                          </Button>
                        )}

                        {(statusFilter === 'skipped' || statusFilter === 'expired') && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[11px] px-2 bg-background"
                            onClick={handleBulkDelete}
                            disabled={actionLoading !== null}
                          >
                            {actionLoading === 'bulk-delete' ? (
                              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3 w-3 mr-1" />
                            )}
                            Zurück auf Pending ({visibleSelectedIds.length})
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="max-h-[60vh] overflow-y-auto">
                  {(statusFilter === 'pending'
                    ? dayGroups
                    : [{ key: '', items: filteredItems, blocks: nonPendingBlocks }]
                  ).map(({ key: dayKey, items: dayItems, blocks }, groupIdx) => {
                    // Calculate rank offset: count items in previous day groups
                    const rankOffset = statusFilter === 'pending'
                      ? dayGroups.slice(0, groupIdx).reduce((sum, g) => sum + g.items.length, 0)
                      : currentPage * PAGE_SIZE
                    return (
                    <div key={dayKey || 'all'}>
                      {/* Day header (only for pending with day grouping) */}
                      {statusFilter === 'pending' && dayKey && (
                        <div className="sticky top-0 bg-zinc-800 px-3 py-1.5 border-b border-zinc-700 text-xs font-medium text-white flex items-center justify-between">
                          <span>{dayKey}</span>
                          <span className="text-zinc-400">{dayItems.length} Items</span>
                        </div>
                      )}
                      <div className="divide-y">
                        {blocks.map(({ item, blockStart, blockSize, headline }, idx) => {
                          const isRowSelected = selectedItems.has(item.id)
                          return (
                          <Fragment key={item.id}>
                            {/* Kopfzeile eines Techmeme-Bündels: Diese Quellen
                                ergeben im Artikel EINEN Abschnitt. */}
                            {blockStart && (
                              <div className="flex items-center gap-2 bg-rose-50 dark:bg-rose-950/20 px-3 py-1 border-l-2 border-rose-400">
                                <span className="text-[9px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400 shrink-0">
                                  Gebündelt
                                </span>
                                {/* Groesser und fett als die Quellzeilen darunter
                                    (Betreiber-Vorgabe 2026-09-21): die Bündel-
                                    Überschrift ist das, was im Artikel EIN
                                    Abschnitt wird — sie führt den Block an. */}
                                <span className="text-sm font-bold text-rose-900/80 dark:text-rose-200/80 truncate">
                                  {headline}
                                </span>
                                <span className="text-[10px] text-rose-600 dark:text-rose-400 shrink-0 ml-auto">
                                  {blockSize} Quellen
                                </span>
                                {item.bundle_type === 'topic' && (
                                  <Badge className="text-[9px] px-1 h-4 border-0 shrink-0 bg-lime-400 text-black">
                                    Thema des Tages
                                  </Badge>
                                )}
                                {item.bundle_type === 'cover_story' && (
                                  <Badge className="text-[9px] px-1 h-4 border-0 shrink-0 bg-violet-400 text-black">
                                    Cover Story
                                  </Badge>
                                )}
                                {item.bundle_type === 'long_read' && (
                                  <Badge className="text-[9px] px-1 h-4 border-0 shrink-0 bg-orange-400 text-black">
                                    Long Read
                                  </Badge>
                                )}
                              </div>
                            )}
                          <div
                            onMouseDown={(e) => {
                              if (e.shiftKey) e.preventDefault()
                            }}
                            className={`flex items-center gap-2 px-3 py-2 transition-colors ${blockSize > 1 ? 'border-l-2 border-rose-400 ' : ''}${
                              isRowSelected
                                ? 'bg-lime-100/70 dark:bg-lime-950/30 ring-1 ring-inset ring-lime-500/40'
                                : item.via_ranking
                                ? 'bg-lime-50 hover:bg-lime-100'
                                : 'hover:bg-muted/50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isRowSelected}
                              onClick={(e) => {
                                e.stopPropagation()
                                handleToggleSelect(item.id, e.shiftKey)
                              }}
                              onChange={() => {}}
                              aria-label={`Artikel auswählen: ${item.title}`}
                              className="h-3.5 w-3.5 rounded border-muted-foreground/40 accent-zinc-900 dark:accent-lime-400 cursor-pointer shrink-0"
                            />
                            {/* Rank number within day */}
                            <span className="text-[10px] font-mono text-muted-foreground w-6 text-right shrink-0">
                              {rankOffset + idx + 1}.
                            </span>
                            {/* Action button on the left */}
                            {statusFilter === 'pending' && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 text-[10px] px-2 shrink-0"
                                onClick={() => handleSelectSingle(item.id)}
                                disabled={actionLoading === `select-${item.id}`}
                              >
                                {actionLoading === `select-${item.id}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <>
                                    <Play className="h-3 w-3 mr-1" />
                                    Select
                                  </>
                                )}
                              </Button>
                            )}
                            {statusFilter === 'selected' && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 w-6 p-0 shrink-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                                  onClick={() => handleUnselect(item.id)}
                                  disabled={actionLoading === `unselect-${item.id}`}
                                  title="Aus Auswahl entfernen"
                                >
                                  {actionLoading === `unselect-${item.id}` ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                                <button
                                  type="button"
                                  onClick={() => handleBundleType(item.id, 'cover_story')}
                                  disabled={actionLoading === `bundle-${item.id}`}
                                  title="Cover Story"
                                  className={`text-[9px] px-1.5 h-[18px] rounded-full border font-medium whitespace-nowrap shrink-0 transition-colors ${
                                    item.bundle_type === 'cover_story'
                                      ? 'bg-violet-400 text-black border-violet-500'
                                      : 'bg-transparent text-muted-foreground border-muted-foreground/30 hover:border-violet-500 hover:text-violet-600'
                                  }`}
                                >
                                  Cover Story
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleBundleType(item.id, 'topic')}
                                  disabled={actionLoading === `bundle-${item.id}`}
                                  title="Thema des Tages"
                                  className={`text-[9px] px-1.5 h-[18px] rounded-full border font-medium whitespace-nowrap shrink-0 transition-colors ${
                                    item.bundle_type === 'topic'
                                      ? 'bg-lime-400 text-black border-lime-500'
                                      : 'bg-transparent text-muted-foreground border-muted-foreground/30 hover:border-lime-500 hover:text-lime-600'
                                  }`}
                                >
                                  Thema des Tages
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleBundleType(item.id, 'deep_dive')}
                                  disabled={actionLoading === `bundle-${item.id}`}
                                  title="Deep Dive"
                                  className={`text-[9px] px-1.5 h-[18px] rounded-full border font-medium whitespace-nowrap shrink-0 transition-colors ${
                                    item.bundle_type === 'deep_dive'
                                      ? 'bg-rose-400 text-black border-rose-500'
                                      : 'bg-transparent text-muted-foreground border-muted-foreground/30 hover:border-rose-500 hover:text-rose-600'
                                  }`}
                                >
                                  Deep Dive
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleBundleType(item.id, 'long_read')}
                                  disabled={actionLoading === `bundle-${item.id}`}
                                  title="Long Read (5.000 Zeichen)"
                                  className={`text-[9px] px-1.5 h-[18px] rounded-full border font-medium whitespace-nowrap shrink-0 transition-colors ${
                                    item.bundle_type === 'long_read'
                                      ? 'bg-orange-400 text-black border-orange-500'
                                      : 'bg-transparent text-muted-foreground border-muted-foreground/30 hover:border-orange-500 hover:text-orange-600'
                                  }`}
                                >
                                  Long Read
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleBundleType(item.id, 'recap')}
                                  disabled={actionLoading === `bundle-${item.id}`}
                                  title="Nachlese"
                                  className={`text-[9px] px-1.5 h-[18px] rounded-full border font-medium whitespace-nowrap shrink-0 transition-colors ${
                                    item.bundle_type === 'recap'
                                      ? 'bg-cyan-400 text-black border-cyan-500'
                                      : 'bg-transparent text-muted-foreground border-muted-foreground/30 hover:border-cyan-500 hover:text-cyan-600'
                                  }`}
                                >
                                  Nachlese
                                </button>
                              </>
                            )}
                            <div
                              className="min-w-0 flex-1 cursor-pointer"
                              onClick={(e) => {
                                if (e.shiftKey || e.metaKey || e.ctrlKey) {
                                  e.preventDefault()
                                  window.getSelection()?.removeAllRanges()
                                  handleToggleSelect(item.id, e.shiftKey)
                                  return
                                }
                                setViewingItem(item)
                              }}
                            >
                              <div className="text-sm font-medium truncate hover:text-primary flex items-center gap-1.5">
                                {(() => {
                                  // Herkunft: Manual (amber), Techmeme (rose), Web (purple),
                                  // Art (emerald), NL (blue). Definition in herkunftOf() —
                                  // dieselbe Quelle speist den Tag-Filter oben.
                                  const herkunft = herkunftOf(item)
                                  if (!herkunft) return null
                                  return (
                                    <Badge className={`text-[9px] px-1 h-4 font-medium border-0 shrink-0 ${herkunft.cls}`}>
                                      {herkunft.label}
                                    </Badge>
                                  )
                                })()}
                                <span className="truncate">{truncateTitle(item.title)}</span>
                              </div>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <span className="truncate max-w-[180px]">
                                  {item.source_display_name || item.source_identifier}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 h-[18px] font-mono font-bold border-0"
                                style={{
                                  backgroundColor: getSynthesisScoreColor(
                                    item.total_score,
                                    scoreBounds.min,
                                    scoreBounds.max,
                                    scoreBounds.hasScores,
                                  ),
                                  color: '#000'
                                }}
                                title={`Total: ${item.total_score.toFixed(1)} = (S:${item.synthesis_score.toFixed(1)}×0.4 + R:${item.relevance_score.toFixed(1)}×0.3 + U:${item.uniqueness_score.toFixed(1)}×0.3)${(item as any).source_bonus ? ` × ${(1 + (item as any).source_bonus / 10).toFixed(2)} [Tier-Bonus]` : ''}`}
                              >
                                {item.total_score.toFixed(1)}
                              </Badge>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => setViewingItem(item)}
                              >
                                <Eye className="h-3 w-3" />
                              </Button>
                            </div>
                          </div>
                          </Fragment>
                          )
                        })}
                      </div>
                    </div>
                  )})}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Pagination - only for non-pending statuses (pending uses 72h fetch-all) */}
          {totalItems > 0 && statusFilter !== 'pending' && (
            <div className="flex items-center justify-between mt-3 text-xs">
              <div className="text-muted-foreground">
                Zeige {currentPage * PAGE_SIZE + 1}-{Math.min((currentPage + 1) * PAGE_SIZE, totalItems)} von {totalItems}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 w-7 p-0"
                  onClick={() => setCurrentPage(p => Math.max(0, p - 1))}
                  disabled={currentPage === 0 || loading}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="px-2 text-muted-foreground">
                  Seite {currentPage + 1} / {Math.ceil(totalItems / PAGE_SIZE)}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 w-7 p-0"
                  onClick={() => setCurrentPage(p => p + 1)}
                  disabled={(currentPage + 1) * PAGE_SIZE >= totalItems || loading}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          {/* Item count for pending (no pagination) */}
          {totalItems > 0 && statusFilter === 'pending' && (
            <div className="mt-3 text-xs text-muted-foreground">
              {filteredItems.length !== items.length
                ? `${filteredItems.length} von ${totalItems} Items (letzte 3 Tage, ≥${minContentLength.toLocaleString('de-DE')} Zeichen)`
                : `${totalItems} Items (letzte 3 Tage)`}
            </div>
          )}
        </div>

      <ViewItemDialog
        item={viewingItem}
        loadingContent={loadingContent}
        onClose={() => setViewingItem(null)}
      />

      <BalancedSelectionDialog
        open={showBalancedDialog}
        onOpenChange={setShowBalancedDialog}
        balancedSelection={balancedSelection}
        onSuccess={() => fetchData()}
      />

      <ManualAddDialog
        open={showManualAddDialog}
        onOpenChange={setShowManualAddDialog}
        manualAddedCount={manualAddedCount}
        manualError={manualError}
        manualUrlRef={manualUrlRef}
        manualUrl={manualUrl}
        setManualUrl={setManualUrl}
        manualTitle={manualTitle}
        setManualTitle={setManualTitle}
        manualText={manualText}
        setManualText={setManualText}
        actionLoading={actionLoading}
        onResetSession={() => {
          setManualAddedCount(0)
          setManualError(null)
        }}
        onManualAdd={handleManualAdd}
      />

      <ImportCandidatesDialog
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
        importDate={importDate}
        setImportDate={setImportDate}
        onFetchCandidates={fetchCandidates}
        loadingCandidates={loadingCandidates}
        candidateItems={candidateItems}
        selectedCandidates={selectedCandidates}
        onSelectAllCandidates={selectAllCandidates}
        onToggleCandidateSelect={toggleCandidateSelect}
        actionLoading={actionLoading}
        onImportToQueue={handleImportToQueue}
      />

      <AddFilterTagDialog
        open={showAddTagDialog}
        onOpenChange={setShowAddTagDialog}
        newTagLabel={newTagLabel}
        setNewTagLabel={setNewTagLabel}
        tagSaving={tagSaving}
        onAddTag={handleAddTag}
      />

      <DeselectConfirmDialog
        open={showDeselectConfirm}
        onOpenChange={setShowDeselectConfirm}
        selectedCount={stats?.selected ?? 0}
        onConfirm={handleDeselectAll}
      />
    </div>
    </Collapsible>
  )
}
