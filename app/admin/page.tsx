'use client'

import { useEffect, useState, useRef, useMemo } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { useConfirm } from '@/components/admin/admin-feedback'
import {
  FileText,
  Loader2,
  Trash2,
  Eye,
  Calendar,
  Hash,
  Edit2,
  BookOpen,
  Link2,
  Tag,
  AlignLeft,
  Type,
  Send,
  Archive,
  FileEdit,
  Plus,
  Sparkles,
  ExternalLink,
  ImageIcon,
  Bot,
  Brain,
  FlaskConical,
  ShieldCheck,
  ShieldAlert,
  ListPlus,
  ClipboardEdit,
  Newspaper,
  Check,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { AdminStatusStrip } from '@/components/admin/admin-status-strip'
import dynamic from 'next/dynamic'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { verifyContentUrls } from '@/lib/utils/url-verifier'
import { applySectionResult } from '@/lib/enrich/sections'
import { parseTiptapContent } from '@/lib/utils/tiptap-to-markdown'
import { runEnrichOnTiptap } from '@/lib/enrich/run-stream'
import {
  useMultiSelect,
  MultiSelectBar,
  MultiSelectCheckbox,
  MULTI_SELECT_ROW_CLASS,
} from '@/components/admin/multi-select'
import { runBatched } from '@/lib/admin/run-batched'
import { cn } from '@/lib/utils'
import {
  CATEGORIES,
  countWords,
  extractTextPreview,
  generateSlug,
  getModelBadge,
  isLeitartikelMattesPost,
  isLeitartikelPost,
  type ArticleThumbnailItem,
  type CombinedPost,
} from '@/components/admin/posts/helpers'

const TiptapEditor = dynamic(
  () => import('@/components/tiptap-editor').then((m) => m.TiptapEditor),
  { ssr: false },
)
const ViewPostDialog = dynamic(
  () => import('@/components/admin/posts/view-post-dialog').then((m) => m.ViewPostDialog),
  { ssr: false },
)
const EditPostImagesTab = dynamic(
  () => import('@/components/admin/posts/edit-post-images-tab').then((m) => m.EditPostImagesTab),
  { ssr: false },
)

export default function AdminPage() {
  const confirmDialog = useConfirm()
  const [posts, setPosts] = useState<CombinedPost[]>([])
  const [loading, setLoading] = useState(true)
  const [currentPage, setCurrentPage] = useState(0)
  const [viewingPost, setViewingPost] = useState<CombinedPost | null>(null)
  const [editingPost, setEditingPost] = useState<CombinedPost | null>(null)
  const [deletingPost, setDeletingPost] = useState<CombinedPost | null>(null)
  const [saving, setSaving] = useState(false)
  const [generatingExcerpt, setGeneratingExcerpt] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [changingStatus, setChangingStatus] = useState<string | null>(null)
  const [generatingLeitartikel, setGeneratingLeitartikel] = useState<string | null>(null)
  const [generatingLeitartikelMattes, setGeneratingLeitartikelMattes] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState<string | null>(null)

  const [editForm, setEditForm] = useState<{
    title: string
    slug: string
    excerpt: string
    category: string
    status: 'draft' | 'published' | 'archived'
    content: Record<string, unknown>
  }>({ title: '', slug: '', excerpt: '', category: 'AI & Tech', status: 'draft', content: {} })
  // Snapshot of editForm at the moment the dialog opened. Used to detect
  // unsaved changes before allowing a backdrop / ESC / cancel-driven close —
  // same pattern as in app/admin/generated-articles/page.tsx.
  const [editFormSnapshot, setEditFormSnapshot] = useState<typeof editForm | null>(null)
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)

  // Editor-in-Chief re-run state — only meaningful for AI-generated posts.
  const [enriching, setEnriching] = useState(false)
  // Ref zusaetzlich zum State: schliesst die Race-Luecke bei schnellem
  // Doppelklick, s. Kommentar bei runEnrich() in edit/[id]/page.tsx.
  const enrichingRef = useRef(false)
  const [enrichStatus, setEnrichStatus] = useState<string | null>(null)
  const [enrichError, setEnrichError] = useState<string | null>(null)

  // Article thumbnails state
  const [articleThumbnails, setArticleThumbnails] = useState<ArticleThumbnailItem[]>([])
  const [articleCount, setArticleCount] = useState(0)
  const [generatingThumbnails, setGeneratingThumbnails] = useState(false)
  const [regeneratingThumbnailIndices, setRegeneratingThumbnailIndices] = useState<Set<number>>(() => new Set())
  // Remember transient model id per article index across parallel fetchArticleThumbnails() refreshes
  const thumbnailModelsRef = useRef<Record<number, string>>({})
  // Live progress for the per-article batch loop. Null when idle.
  const [thumbnailProgress, setThumbnailProgress] = useState<{ current: number; total: number } | null>(null)
  // Last image-generation model used in this session (transient — shown
  // as a banner under "Artikel-Thumbnails" so admins can verify which
  // provider produced the latest run).
  const [lastThumbnailModel, setLastThumbnailModel] = useState<string | null>(null)
  // The model currently configured in /admin/settings → KI-Modelle →
  // Bildgenerierung. Loaded once on mount so we can display it instantly
  // when a generation starts (without waiting for the server round-trip).
  // Initialized to the hardcoded default in lib/ai/model-config.ts so
  // the banner is never empty even when the /api/admin/available-models
  // request hasn't returned yet (or fails silently).
  const [currentImageModel, setCurrentImageModel] = useState<string | null>('google/gemini-3-pro-image')

  // Extract H2 headings (articles) from TipTap content
  function getArticleHeadlines(content: Record<string, unknown>): string[] {
    const headlines: string[] = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const traverse = (node: any) => {
      if (!node) return
      if (node.type === 'heading' && node.attrs?.level === 2) {
        const headingText = node.content?.map((c: { text?: string }) => c.text || '').join('') || ''
        const lowerText = headingText.toLowerCase()
        if (!lowerText.includes('synthszr take') && !lowerText.includes('mattes synthese')) {
          headlines.push(headingText)
        }
      }
      if (node.content && Array.isArray(node.content)) {
        for (const child of node.content) traverse(child)
      }
    }
    traverse(content)
    return headlines
  }

  // Count H2 headings (articles) in TipTap content
  function countArticles(content: Record<string, unknown>): number {
    return getArticleHeadlines(content).length
  }

  // Fetch article thumbnails for a post
  async function fetchArticleThumbnails(postId: string) {
    try {
      const res = await fetch(`/api/generate-article-thumbnails?postId=${postId}`, { credentials: 'include' })
      if (res.ok) {
        const data = await res.json()
        const rows = (data.thumbnails || []) as ArticleThumbnailItem[]
        setArticleThumbnails(
          rows.map(t => ({
            ...t,
            generation_model: t.generation_model || thumbnailModelsRef.current[t.article_index],
          }))
        )
      }
    } catch (err) {
      console.error('[Thumbnails] Failed to fetch:', err)
    }
  }

  // Helper to mark/unmark an article index as actively regenerating
  function setThumbnailIndexActive(articleIndex: number, active: boolean) {
    setRegeneratingThumbnailIndices(prev => {
      const next = new Set(prev)
      if (active) next.add(articleIndex)
      else next.delete(articleIndex)
      return next
    })
  }

  // Regenerate a single article thumbnail (independent per-card state so multiple clicks run concurrently)
  async function regenerateSingleThumbnail(postId: string, articleIndex: number, headline: string) {
    setThumbnailIndexActive(articleIndex, true)
    if (currentImageModel) setLastThumbnailModel(currentImageModel)
    try {
      // Delete existing thumbnail for this index
      const existing = articleThumbnails.find(t => t.article_index === articleIndex)
      if (existing) {
        await fetch(`/api/generate-article-thumbnails?postId=${postId}&articleIndex=${articleIndex}`, {
          method: 'DELETE',
          credentials: 'include',
        })
      }

      // Generate new thumbnail for this single article
      const res = await fetch('/api/generate-article-thumbnails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({
          postId,
          articles: [{ index: articleIndex, text: headline.slice(0, 300), vote: null }],
        }),
      })
      const data = await res.json().catch(() => null)
      const r = data?.results?.find((item: { index: number }) => item.index === articleIndex) as
        | { index: number; success?: boolean; model?: string; error?: string }
        | undefined

      if (r?.model) {
        thumbnailModelsRef.current[articleIndex] = r.model
        setLastThumbnailModel(r.model)
      }

      await fetchArticleThumbnails(postId)

      if (!res.ok || !r?.success) {
        const errMsg = r?.error || data?.error || `HTTP ${res.status}`
        toast.error(`Thumbnail ${articleIndex + 1} fehlgeschlagen: ${errMsg}`)
      }
    } catch (err) {
      console.error('[Thumbnails] Regenerate single failed:', err)
      const errMsg = err instanceof Error ? err.message : 'Unbekannter Fehler'
      toast.error(`Thumbnail ${articleIndex + 1} fehlgeschlagen: ${errMsg}`)
      await fetchArticleThumbnails(postId).catch(() => {})
    } finally {
      setThumbnailIndexActive(articleIndex, false)
    }
  }

  // Delete all article thumbnails for a post
  async function deleteArticleThumbnails(postId: string) {
    if (!(await confirmDialog({ title: 'Alle Artikel-Thumbnails löschen?', confirmLabel: 'Löschen', destructive: true }))) return
    try {
      const res = await fetch(`/api/generate-article-thumbnails?postId=${postId}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      if (res.ok) {
        thumbnailModelsRef.current = {}
        setArticleThumbnails([])
      }
    } catch (err) {
      console.error('[Thumbnails] Delete failed:', err)
    }
  }

  // Generate article thumbnails — bounded concurrency pool (CONCURRENCY = 3)
  // so a 10-article batch finishes ~3x faster without hitting rate limits or
  // Vercel edge-proxy timeouts (~60-90s).
  async function generateArticleThumbnails(postId: string, content: Record<string, unknown>) {
    setGeneratingThumbnails(true)
    if (currentImageModel) setLastThumbnailModel(currentImageModel)

    const articles: Array<{ index: number; text: string; vote: null }> = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const extractArticles = (node: any, currentIndex = { value: 0 }) => {
      if (!node) return
      if (node.type === 'heading' && node.attrs?.level === 2) {
        const headingText = node.content?.map((c: { text?: string }) => c.text || '').join('') || ''
        const lowerText = headingText.toLowerCase()
        if (!lowerText.includes('synthszr take') && !lowerText.includes('mattes synthese')) {
          articles.push({
            index: currentIndex.value,
            text: headingText.slice(0, 300),
            vote: null,
          })
          currentIndex.value++
        }
      }
      if (node.content && Array.isArray(node.content)) {
        for (const child of node.content) extractArticles(child, currentIndex)
      }
    }
    extractArticles(content)

    if (articles.length === 0) {
      setGeneratingThumbnails(false)
      return
    }

    // Up-front clear so the per-request server doesn't see stale 'completed'
    // rows and skip them.
    try {
      await fetch(`/api/generate-article-thumbnails?postId=${postId}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      thumbnailModelsRef.current = {}
      setArticleThumbnails([])
    } catch (err) {
      console.error('[Thumbnails] Pre-clean failed (continuing):', err)
    }

    const CONCURRENCY = 3
    const MAX_ATTEMPTS = 2
    let nextCursor = 0
    let done = 0
    setThumbnailProgress({ current: 0, total: articles.length })

    const runOneArticle = async (article: { index: number; text: string; vote: null }) => {
      setThumbnailIndexActive(article.index, true)
      let succeeded = false
      let lastErr: string | undefined
      try {
        for (let attempt = 1; attempt <= MAX_ATTEMPTS && !succeeded; attempt++) {
          try {
            // Retry needs a clean slate: previous attempt may have left
            // a 'failed' row that the server would skip on next POST.
            if (attempt > 1) {
              await fetch(`/api/generate-article-thumbnails?postId=${postId}&articleIndex=${article.index}`, {
                method: 'DELETE',
                credentials: 'include',
              }).catch(() => {})
            }

            const res = await fetch('/api/generate-article-thumbnails', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              signal: AbortSignal.timeout(90_000),
              body: JSON.stringify({ postId, articles: [article] }),
            })
            const data = await res.json().catch(() => null)
            const r = data?.results?.[0] as
              | { success?: boolean; model?: string; imageUrl?: string; error?: string; nonRetryable?: boolean }
              | undefined

            if (r?.model) {
              thumbnailModelsRef.current[article.index] = r.model
              setLastThumbnailModel(r.model)
            }

            if (res.ok && r?.success && r?.imageUrl) {
              succeeded = true
              await fetchArticleThumbnails(postId)
              break
            }

            lastErr = r?.error || data?.error || `HTTP ${res.status}`
            if (r?.nonRetryable || res.status === 400 || res.status === 401 || res.status === 403) {
              console.warn(`[Thumbnails] Article ${article.index} non-retryable error: ${lastErr}`)
              break
            }
            console.warn(`[Thumbnails] Article ${article.index} attempt ${attempt}/${MAX_ATTEMPTS} failed (${lastErr})`)
          } catch (err) {
            lastErr = err instanceof Error ? err.message : 'Unbekannter Fehler'
            console.error(`[Thumbnails] Article ${article.index} attempt ${attempt}/${MAX_ATTEMPTS} threw:`, err)
          }

          if (!succeeded && attempt < MAX_ATTEMPTS) {
            await new Promise(resolve => setTimeout(resolve, attempt * 1200))
          }
        }

        if (!succeeded) {
          console.error(`[Thumbnails] Article ${article.index} failed: ${lastErr}`)
          await fetchArticleThumbnails(postId).catch(() => {})
        }
      } finally {
        setThumbnailIndexActive(article.index, false)
        done++
        setThumbnailProgress({ current: done, total: articles.length })
      }
    }

    try {
      const workerCount = Math.min(CONCURRENCY, articles.length)
      const workers = Array.from({ length: workerCount }, async (_, workerIdx) => {
        if (workerIdx > 0) {
          await new Promise(resolve => setTimeout(resolve, workerIdx * 250))
        }
        while (nextCursor < articles.length) {
          const article = articles[nextCursor++]
          if (!article) break
          await runOneArticle(article)
        }
      })
      await Promise.all(workers)
    } finally {
      setGeneratingThumbnails(false)
      setThumbnailProgress(null)
    }
  }

  useEffect(() => {
    fetchPosts()
    // Load the currently configured image-generation model so the
    // Bilder section can show it instantly when generation starts.
    fetch('/api/admin/available-models', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { config?: Record<string, string> } | null) => {
        const m = d?.config?.image_generation
        if (m) setCurrentImageModel(m)
      })
      .catch(() => {})
  }, [])

  async function fetchPosts() {
    setLoading(true)

    const [manualPostsRes, aiPostsRes, leitartikelRes, leitartikelMattesRes] = await Promise.all([
      fetch(
        `/api/admin/posts?select=${encodeURIComponent('id, title, slug, excerpt, content, category, status, created_at')}`,
        { credentials: 'include' }
      ),
      fetch(
        `/api/admin/generated-posts?select=${encodeURIComponent('id, title, slug, excerpt, content, category, status, created_at, word_count, ai_model')}`,
        { credentials: 'include' }
      ),
      fetch('/api/admin/leitartikel', { credentials: 'include' }),
      fetch('/api/admin/leitartikel-mattes', { credentials: 'include' }),
    ])

    const [manualPosts, aiPosts, leitartikelData, leitartikelMattesData]: [
      Array<{
        id: string; title: string; slug: string; excerpt: string | null
        content: string | Record<string, unknown>; category: string | null; status: string | null; created_at: string
      }>,
      Array<{
        id: string; title: string; slug: string | null; excerpt: string | null
        content: string | Record<string, unknown>; category: string | null; status: string; created_at: string
        word_count: number | null; ai_model: string | null
      }>,
      { postIds?: unknown },
      { postIds?: unknown },
    ] = await Promise.all([
      manualPostsRes.ok ? manualPostsRes.json() : Promise.resolve([]),
      aiPostsRes.ok ? aiPostsRes.json() : Promise.resolve([]),
      leitartikelRes.ok ? leitartikelRes.json().catch(() => ({})) : Promise.resolve({}),
      leitartikelMattesRes.ok ? leitartikelMattesRes.json().catch(() => ({})) : Promise.resolve({}),
    ])

    const leitartikelIdSet = new Set<string>(
      Array.isArray(leitartikelData?.postIds)
        ? leitartikelData.postIds.filter((id): id is string => typeof id === 'string')
        : []
    )
    const leitartikelMattesIdSet = new Set<string>(
      Array.isArray(leitartikelMattesData?.postIds)
        ? leitartikelMattesData.postIds.filter((id): id is string => typeof id === 'string')
        : []
    )

    // Combine and normalize
    const combined: CombinedPost[] = [
      ...(manualPosts || []).map(p => {
        let parsedContent = p.content
        if (typeof p.content === 'string') {
          try {
            parsedContent = JSON.parse(p.content)
          } catch {
            parsedContent = { type: 'doc', content: [] }
          }
        }
        const urlVerification = verifyContentUrls(parsedContent as Record<string, unknown>)
        return {
          id: p.id,
          title: p.title,
          slug: p.slug,
          excerpt: p.excerpt,
          content: parsedContent as Record<string, unknown>,
          category: p.category || 'general',
          status: (p.status || 'draft') as 'draft' | 'published' | 'archived',
          created_at: p.created_at,
          source: 'manual' as const,
          word_count: countWords(parsedContent as Record<string, unknown>),
          urlsClean: urlVerification.isClean,
          urlIssueCount: urlVerification.issues.length,
          isLeitartikel: isLeitartikelPost(
            {
              id: p.id,
              slug: p.slug || '',
              title: p.title,
              source: 'manual',
              content: parsedContent as Record<string, unknown>,
            },
            leitartikelIdSet,
            leitartikelMattesIdSet,
          ),
          isLeitartikelMattes: isLeitartikelMattesPost(
            { id: p.id, slug: p.slug || '', title: p.title },
            leitartikelMattesIdSet,
          ),
        }
      }),
      ...(aiPosts || []).map(p => {
        let parsedContent = p.content
        if (typeof p.content === 'string') {
          try {
            parsedContent = JSON.parse(p.content)
          } catch {
            parsedContent = { type: 'doc', content: [] }
          }
        }
        const urlVerification = verifyContentUrls(parsedContent as Record<string, unknown>)
        return {
          id: p.id,
          title: p.title,
          slug: p.slug || '',
          excerpt: p.excerpt,
          content: parsedContent as Record<string, unknown>,
          category: p.category || 'AI & Tech',
          status: p.status as 'draft' | 'published' | 'archived',
          created_at: p.created_at,
          source: 'ai' as const,
          word_count: p.word_count,
          ai_model: p.ai_model,
          urlsClean: urlVerification.isClean,
          urlIssueCount: urlVerification.issues.length,
          isLeitartikel: isLeitartikelPost(
            {
              id: p.id,
              slug: p.slug || '',
              title: p.title,
              source: 'ai',
              content: parsedContent as Record<string, unknown>,
            },
            leitartikelIdSet,
            leitartikelMattesIdSet,
          ),
          isLeitartikelMattes: isLeitartikelMattesPost(
            { id: p.id, slug: p.slug || '', title: p.title },
            leitartikelMattesIdSet,
          ),
        }
      })
    ]

    // Sort by created_at descending
    combined.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

    setPosts(combined)
    setLoading(false)
  }

  function openViewDialog(post: CombinedPost) {
    setViewingPost(post)
  }

  function openEditDialog(post: CombinedPost) {
    setEditingPost(post)
    const initialForm = {
      title: post.title,
      slug: post.slug || generateSlug(post.title),
      excerpt: post.excerpt || '',
      category: post.category || 'AI & Tech',
      status: post.status,
      content: post.content,
    }
    setEditForm(initialForm)
    setEditFormSnapshot(initialForm)
    // Fetch article thumbnails and count for AI posts
    thumbnailModelsRef.current = {}
    setLastThumbnailModel(null)
    if (post.source === 'ai') {
      const count = countArticles(post.content)
      setArticleCount(count)
      fetchArticleThumbnails(post.id)
    } else {
      setArticleCount(0)
      setArticleThumbnails([])
    }
  }

  function checkEditFormDirty(): boolean {
    if (!editFormSnapshot) return false
    if (
      editForm.title !== editFormSnapshot.title ||
      editForm.slug !== editFormSnapshot.slug ||
      editForm.excerpt !== editFormSnapshot.excerpt ||
      editForm.category !== editFormSnapshot.category ||
      editForm.status !== editFormSnapshot.status
    ) {
      return true
    }
    if (editForm.content === editFormSnapshot.content) return false
    return JSON.stringify(editForm.content) !== JSON.stringify(editFormSnapshot.content)
  }

  function tryCloseEditDialog() {
    if (checkEditFormDirty()) {
      setShowDiscardConfirm(true)
      return
    }
    closeEditDialog()
  }

  function closeEditDialog() {
    setEditingPost(null)
    setEditFormSnapshot(null)
    setShowDiscardConfirm(false)
    setEnrichStatus(null)
    setEnrichError(null)
  }

  // Enrich (ersetzt 2026-08-31 Editor-in-Chief). AI-Posts only — bei manuellen
  // Posts fehlt der queueItemId auf allen Abschnitten, applySectionResult
  // (Korrelation ueber queueItemId/isTake) kann dann mehrere gleichrangige
  // Abschnitte nicht auseinanderhalten und trifft immer nur den ersten. Jeder
  // fertige Abschnitt wird SOFORT per applySectionResult + funktionalem
  // setState eingesetzt, ein spaeter scheiternder Abschnitt kostet keine
  // bereits fertigen.
  async function runEnrichInDialog() {
    if (enrichingRef.current || !editingPost || editingPost.source !== 'ai') return
    enrichingRef.current = true
    setEnriching(true)
    setEnrichError(null)
    setEnrichStatus('Enrich startet…')

    try {
      const summary = await runEnrichOnTiptap(editForm.content, {
        onStatus: setEnrichStatus,
        onSectionDone: (result) => {
          setEditForm((prev) => {
            const doc = parseTiptapContent(prev.content)
            if (!doc) return prev
            const applied = applySectionResult(doc, result)
            if (!applied) return prev
            return { ...prev, content: applied as unknown as Record<string, unknown> }
          })
        },
        onSectionError: (err) => {
          console.error('[Enrich] Abschnitt fehlgeschlagen:', err.headingText, err.error)
        },
      })

      setEnrichStatus(
        `Enrich fertig: ${summary.processed} Abschnitt(e) überarbeitet` +
        (summary.errors ? `, ${summary.errors} fehlgeschlagen (unverändert gelassen)` : '') +
        '. Bitte prüfen und speichern.'
      )
      setTimeout(() => setEnrichStatus(null), 8000)
    } catch (err) {
      console.error('[Enrich /admin dialog] Error:', err)
      setEnrichError(err instanceof Error ? err.message : 'Unbekannter Fehler')
      setEnrichStatus(null)
    } finally {
      enrichingRef.current = false
      setEnriching(false)
    }
  }

  async function handleStatusChange(post: CombinedPost, newStatus: 'draft' | 'published' | 'archived') {
    setChangingStatus(post.id)
    try {
      if (post.source === 'manual') {
        const res = await fetch('/api/admin/posts', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: post.id, status: newStatus }),
          credentials: 'include',
        })
        if (!res.ok) {
          const error = await res.json()
          throw new Error(error.error || 'Fehler beim Statuswechsel')
        }
      } else {
        const res = await fetch('/api/admin/generated-posts', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: post.id, status: newStatus }),
          credentials: 'include',
        })
        if (!res.ok) {
          const error = await res.json()
          throw new Error(error.error || 'Fehler beim Statuswechsel')
        }
      }
      fetchPosts()
    } catch (error) {
      console.error('Error changing status:', error)
      toast.error(error instanceof Error ? error.message : 'Fehler beim Statuswechsel')
    } finally {
      setChangingStatus(null)
    }
  }

  async function handleGenerateLeitartikel(post: CombinedPost) {
    setGeneratingLeitartikel(post.id)
    const toastId = toast.loading(`Leitartikel für „${post.title}“ wird generiert…`)
    try {
      const res = await fetch('/api/admin/leitartikel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ postId: post.id, source: post.source }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`)
      }
      const warnSuffix = data.validation?.ok === false
        ? ` (${data.validation.errors?.length || 0} Prüfhinweis(e))`
        : ''
      toast.success(
        `Leitartikel-Entwurf erstellt (${data.wordCount} Wörter, ${data.model})${warnSuffix}`,
        { id: toastId },
      )
      await fetchPosts()
    } catch (error) {
      console.error('Error generating leitartikel:', error)
      toast.error(
        error instanceof Error ? error.message : 'Fehler bei der Leitartikel-Generierung',
        { id: toastId },
      )
    } finally {
      setGeneratingLeitartikel(null)
    }
  }

  async function handleGenerateLeitartikelMattes(post: CombinedPost) {
    setGeneratingLeitartikelMattes(post.id)
    const toastId = toast.loading(`Leitartikel-Mattes für „${post.title}“ wird generiert…`)
    try {
      const res = await fetch('/api/admin/leitartikel-mattes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ postId: post.id, source: post.source }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`)
      }
      const warnSuffix = data.validation?.ok === false
        ? ` (${data.validation.errors?.length || 0} Prüfhinweis(e))`
        : ''
      toast.success(
        `Leitartikel-Mattes-Entwurf erstellt (${data.wordCount} Wörter, ${data.model})${warnSuffix}`,
        { id: toastId },
      )
      await fetchPosts()
    } catch (error) {
      console.error('Error generating leitartikel-mattes:', error)
      toast.error(
        error instanceof Error ? error.message : 'Fehler bei der Leitartikel-Mattes-Generierung',
        { id: toastId },
      )
    } finally {
      setGeneratingLeitartikelMattes(null)
    }
  }

  async function handleSaveEdit() {
    if (!editingPost) return

    setSaving(true)
    try {
      if (editingPost.source === 'manual') {
        const res = await fetch('/api/admin/posts', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: editingPost.id,
            title: editForm.title,
            slug: editForm.slug,
            excerpt: editForm.excerpt || null,
            category: editForm.category,
            status: editForm.status,
            content: editForm.content,
          }),
          credentials: 'include',
        })
        if (!res.ok) {
          const error = await res.json()
          throw new Error(error.error || 'Fehler beim Speichern')
        }
      } else {
        const res = await fetch('/api/admin/generated-posts', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: editingPost.id,
            title: editForm.title,
            slug: editForm.slug,
            excerpt: editForm.excerpt,
            category: editForm.category,
            status: editForm.status,
            content: editForm.content,
          }),
          credentials: 'include',
        })
        if (!res.ok) {
          const error = await res.json()
          throw new Error(error.error || 'Fehler beim Speichern')
        }

        // NOTE: Thumbnails are NOT auto-generated on save
        // User must manually go to "Bilder" tab and click "Generieren"
        // This ensures intentional thumbnail creation after content is finalized
      }
      closeEditDialog()
      fetchPosts()
    } catch (error) {
      console.error('Error saving post:', error)
      toast.error(error instanceof Error ? error.message : 'Fehler beim Speichern')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!deletingPost) return

    setIsDeleting(true)
    try {
      if (deletingPost.source === 'manual') {
        const res = await fetch(`/api/admin/posts?id=${deletingPost.id}`, {
          method: 'DELETE',
          credentials: 'include',
        })
        if (!res.ok) {
          const error = await res.json()
          throw new Error(error.error || 'Fehler beim Löschen')
        }
      } else {
        const res = await fetch(`/api/admin/generated-posts?id=${deletingPost.id}`, {
          method: 'DELETE',
          credentials: 'include',
        })
        if (!res.ok) {
          const error = await res.json()
          throw new Error(error.error || 'Fehler beim Löschen')
        }
      }
      setDeletingPost(null)
      fetchPosts()
    } catch (error) {
      console.error('Error deleting post:', error)
      toast.error(error instanceof Error ? error.message : 'Fehler beim Löschen')
    } finally {
      setIsDeleting(false)
    }
  }

  const statusColors: Record<string, string> = {
    draft: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
    published: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
    archived: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200',
  }

  const statusLabels: Record<string, string> = {
    draft: 'Entwurf',
    published: 'Veröffentlicht',
    archived: 'Archiviert',
  }

  // Pagination: nur die neuesten 10 Posts pro Seite (Liste ist created_at DESC sortiert).
  const POSTS_PER_PAGE = 10
  const totalPages = Math.max(1, Math.ceil(posts.length / POSTS_PER_PAGE))
  const safePage = Math.min(currentPage, totalPages - 1)
  const pageStart = safePage * POSTS_PER_PAGE
  const paginatedPosts = useMemo(
    () => posts.slice(pageStart, pageStart + POSTS_PER_PAGE),
    [posts, pageStart],
  )
  const visiblePostKeys = useMemo(
    () => paginatedPosts.map((p) => `${p.source}:${p.id}`),
    [paginatedPosts],
  )
  const selection = useMultiSelect(visiblePostKeys, {
    resetKey: String(safePage),
    disableEscape: Boolean(editingPost) || Boolean(viewingPost) || Boolean(deletingPost),
  })
  const selectedPosts = useMemo(() => {
    const byKey = new Map(paginatedPosts.map((p) => [`${p.source}:${p.id}`, p]))
    return selection.visibleSelectedIds
      .map((key) => byKey.get(key))
      .filter((p): p is CombinedPost => Boolean(p))
  }, [paginatedPosts, selection.visibleSelectedIds])

  async function bulkChangePostStatus(newStatus: 'draft' | 'published' | 'archived') {
    const targets = selectedPosts.filter((p) => p.status !== newStatus)
    if (targets.length === 0) return
    setBulkBusy(newStatus)
    try {
      const result = await runBatched(targets, async (post) => {
        const res =
          post.source === 'manual'
            ? await fetch('/api/admin/posts', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: post.id, status: newStatus }),
                credentials: 'include',
              })
            : await fetch('/api/admin/generated-posts', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: post.id, status: newStatus }),
                credentials: 'include',
              })
        if (!res.ok) {
          const err = await res.json().catch(() => null)
          throw new Error(err?.error || `HTTP ${res.status}`)
        }
      })
      if (result.failed.length > 0) {
        toast.error(`${result.failed.length} von ${targets.length} Statuswechseln fehlgeschlagen: ${result.failed[0].error}`)
      }
      if (result.succeeded > 0) {
        selection.clear()
        await fetchPosts()
      }
    } finally {
      setBulkBusy(null)
    }
  }

  async function bulkDeletePosts() {
    const targets = selectedPosts
    if (targets.length === 0) return
    if (!(await confirmDialog({
      title: `${targets.length} Post${targets.length === 1 ? '' : 's'} wirklich endgültig löschen?`,
      confirmLabel: 'Löschen',
      destructive: true,
    }))) return
    setBulkBusy('delete')
    try {
      const result = await runBatched(targets, async (post) => {
        const url =
          post.source === 'manual'
            ? `/api/admin/posts?id=${encodeURIComponent(post.id)}`
            : `/api/admin/generated-posts?id=${encodeURIComponent(post.id)}`
        const res = await fetch(url, { method: 'DELETE', credentials: 'include' })
        if (!res.ok) {
          const err = await res.json().catch(() => null)
          throw new Error(err?.error || `HTTP ${res.status}`)
        }
      })
      if (result.failed.length > 0) {
        toast.error(`${result.failed.length} von ${targets.length} Löschungen fehlgeschlagen: ${result.failed[0].error}`)
      }
      if (result.succeeded > 0) {
        selection.clear()
        await fetchPosts()
      }
    } finally {
      setBulkBusy(null)
    }
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 mx-auto max-w-6xl overflow-x-hidden">
      <AdminStatusStrip />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-card text-foreground shadow-xs">
              <FileText className="h-5 w-5" />
            </span>
            Blog Posts
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/admin/analyze-edits"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-card px-3 text-xs font-medium text-muted-foreground shadow-xs hover:border-foreground/20 hover:text-foreground transition-colors"
          >
            <Brain className="h-3.5 w-3.5" />
            Analyze Edits
            <ExternalLink className="h-3 w-3 opacity-60" />
          </a>
          <a
            href="/api/cron/extract-patterns"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-card px-3 text-xs font-medium text-muted-foreground shadow-xs hover:border-foreground/20 hover:text-foreground transition-colors"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Extract Patterns
            <ExternalLink className="h-3 w-3 opacity-60" />
          </a>
          <Button asChild>
            <Link href="/admin/create-article" className="gap-2">
              <Plus className="h-4 w-4" />
              AI Artikel erstellen
            </Link>
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : posts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <FileText className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
            <p className="text-muted-foreground mb-4">Noch keine Posts vorhanden.</p>
            <Button asChild>
              <Link href="/admin/create-article">Ersten AI Artikel erstellen</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <MultiSelectBar
            selection={selection}
            totalVisible={paginatedPosts.length}
            busy={bulkBusy !== null}
          >
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkChangePostStatus('published')}
              disabled={bulkBusy !== null || selectedPosts.every((p) => p.status === 'published')}
            >
              {bulkBusy === 'published' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3 text-green-600" />}
              Veröffentlichen ({selectedPosts.filter((p) => p.status !== 'published').length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkChangePostStatus('draft')}
              disabled={bulkBusy !== null || selectedPosts.every((p) => p.status === 'draft')}
            >
              {bulkBusy === 'draft' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileEdit className="h-3 w-3 text-yellow-600" />}
              Als Entwurf ({selectedPosts.filter((p) => p.status !== 'draft').length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkChangePostStatus('archived')}
              disabled={bulkBusy !== null || selectedPosts.every((p) => p.status === 'archived')}
            >
              {bulkBusy === 'archived' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Archive className="h-3 w-3" />}
              Archivieren ({selectedPosts.filter((p) => p.status !== 'archived').length})
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkDeletePosts()}
              disabled={bulkBusy !== null || selectedPosts.length === 0}
            >
              {bulkBusy === 'delete' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
              Löschen ({selectedPosts.length})
            </Button>
          </MultiSelectBar>
          {paginatedPosts.map((post) => {
            const key = `${post.source}:${post.id}`
            const isSelected = selection.isSelected(key)
            return (
            <Card
              key={`${post.source}-${post.id}`}
              {...selection.rowSelectionProps(key)}
              className={cn(
                post.status === 'published' &&
                  !isSelected &&
                  'bg-[linear-gradient(135deg,#CCFF00_0%,#ffffff_33%)] dark:bg-[linear-gradient(135deg,rgba(204,255,0,0.25)_0%,transparent_33%)]',
                isSelected && MULTI_SELECT_ROW_CLASS,
              )}
            >
              <CardContent className="py-4">
                <div className="flex items-start justify-between gap-4">
                  <MultiSelectCheckbox
                    checked={isSelected}
                    onToggle={(shiftKey) => selection.toggle(key, shiftKey)}
                    ariaLabel={`Post auswählen: ${post.title}`}
                    className="mt-1"
                  />
                  <div className="flex-1 min-w-0 overflow-hidden">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <h3 className="font-medium">{post.title}</h3>
                      {post.source === 'ai' && (
                        <Badge variant="secondary" className="text-xs gap-1">
                          <Sparkles className="h-3 w-3" /> AI
                        </Badge>
                      )}
                      <Badge className={statusColors[post.status]}>
                        {statusLabels[post.status]}
                      </Badge>
                      {post.category && (
                        <Badge variant="outline" className="text-xs">
                          {post.category}
                        </Badge>
                      )}
                      {post.ai_model && (() => {
                        const badge = getModelBadge(post.ai_model)
                        return badge ? (
                          <Badge className={`text-xs ${badge.color}`}>
                            <Bot className="h-3 w-3 mr-1" />
                            {badge.label}
                          </Badge>
                        ) : null
                      })()}
                      {post.urlsClean ? (
                        <Badge variant="outline" className="text-xs bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800">
                          <ShieldCheck className="h-3 w-3 mr-1" />
                          URLs sauber
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-xs bg-red-50 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-800">
                          <ShieldAlert className="h-3 w-3 mr-1" />
                          {post.urlIssueCount} URL-Problem{post.urlIssueCount !== 1 ? 'e' : ''}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground line-clamp-2">
                      {post.excerpt || extractTextPreview(post.content)}
                    </p>
                    <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {new Date(post.created_at).toLocaleDateString('de-DE', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}{' '}
                        {new Date(post.created_at).toLocaleTimeString('de-DE', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      {post.word_count && (
                        <span className="flex items-center gap-1">
                          <Hash className="h-3 w-3" />
                          {post.word_count} Wörter
                        </span>
                      )}
                      {post.slug && (
                        <span className="flex items-center gap-1">
                          <Link2 className="h-3 w-3" />
                          /{post.slug}
                        </span>
                      )}
                      {post.status === 'published' && (
                        <Link
                          href={`/posts/${post.slug}`}
                          target="_blank"
                          className="flex items-center gap-1 hover:text-primary transition-colors"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Ansehen
                        </Link>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="icon" onClick={() => openViewDialog(post)} title="Vorschau">
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => openEditDialog(post)} title="Bearbeiten">
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleGenerateLeitartikel(post)}
                      disabled={generatingLeitartikel !== null || generatingLeitartikelMattes !== null}
                      title={
                        post.isLeitartikel
                          ? 'Leitartikel (bereits generiert — Klick zum erneuten Generieren)'
                          : 'Leitartikel generieren'
                      }
                      className={
                        post.isLeitartikel
                          ? 'text-orange-500 hover:text-orange-600'
                          : 'text-indigo-600 hover:text-indigo-700'
                      }
                    >
                      {generatingLeitartikel === post.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : post.isLeitartikel ? (
                        <span className="relative inline-flex items-center justify-center">
                          <Newspaper className="h-4 w-4" />
                          <Check
                            className="h-2.5 w-2.5 absolute -bottom-1 -right-1.5 rounded-full bg-background stroke-[3]"
                            aria-hidden="true"
                          />
                        </span>
                      ) : (
                        <Newspaper className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleGenerateLeitartikelMattes(post)}
                      disabled={generatingLeitartikel !== null || generatingLeitartikelMattes !== null}
                      title={
                        post.isLeitartikelMattes
                          ? 'Leitartikel-Mattes (bereits generiert — Klick zum erneuten Generieren)'
                          : 'Leitartikel-Mattes generieren (mattes-schreibe, sarkastisch & analytisch)'
                      }
                      className={
                        post.isLeitartikelMattes
                          ? 'text-orange-500 hover:text-orange-600'
                          : 'text-rose-600 hover:text-rose-700'
                      }
                    >
                      {generatingLeitartikelMattes === post.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : post.isLeitartikelMattes ? (
                        <span className="relative inline-flex items-center justify-center">
                          <span className="rounded border border-current px-0.5 font-mono text-[9px] font-bold leading-none tracking-tighter">
                            MS
                          </span>
                          <Check
                            className="h-2.5 w-2.5 absolute -bottom-1 -right-1.5 rounded-full bg-background stroke-[3]"
                            aria-hidden="true"
                          />
                        </span>
                      ) : (
                        <span className="rounded border border-current px-0.5 font-mono text-[9px] font-bold leading-none tracking-tighter">
                          MS
                        </span>
                      )}
                    </Button>
                    {post.status === 'draft' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleStatusChange(post, 'published')}
                        disabled={changingStatus === post.id}
                        title="Veröffentlichen"
                        className="text-green-600 hover:text-green-700"
                      >
                        {changingStatus === post.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="h-4 w-4" />
                        )}
                      </Button>
                    )}
                    {post.status === 'published' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleStatusChange(post, 'draft')}
                        disabled={changingStatus === post.id}
                        title="Zurück zu Entwurf"
                        className="text-yellow-600 hover:text-yellow-700"
                      >
                        {changingStatus === post.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <FileEdit className="h-4 w-4" />
                        )}
                      </Button>
                    )}
                    {post.status !== 'archived' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleStatusChange(post, 'archived')}
                        disabled={changingStatus === post.id}
                        title="Archivieren"
                        className="text-gray-500 hover:text-gray-700"
                      >
                        {changingStatus === post.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Archive className="h-4 w-4" />
                        )}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeletingPost(post)}
                      title="Löschen"
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
            )
          })}
        </div>
      )}

      {!loading && totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 mt-6">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
            disabled={safePage === 0}
          >
            Zurück
          </Button>
          <span className="text-sm text-muted-foreground">
            Seite {safePage + 1} von {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={safePage >= totalPages - 1}
          >
            Weiter
          </Button>
        </div>
      )}

      {/* View Dialog */}
      <ViewPostDialog
        post={viewingPost}
        onClose={() => setViewingPost(null)}
        onEdit={openEditDialog}
      />

      {/* Edit Dialog */}
      <Dialog open={!!editingPost} onOpenChange={(open) => { if (!open) tryCloseEditDialog() }}>
        <DialogContent className="w-[90vw] max-w-[90vw] sm:max-w-[90vw] max-h-[90vh] overflow-hidden flex flex-col">
          <div className="space-y-4 flex-1 overflow-y-auto py-4">
            {/* Header - scrolls with content */}
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                Artikel bearbeiten
                {editingPost?.source === 'ai' && (
                  <Badge variant="secondary" className="text-xs gap-1">
                    <Sparkles className="h-3 w-3" /> AI
                  </Badge>
                )}
              </DialogTitle>
              <DialogDescription>
                Bearbeite Metadaten und Inhalt des Artikels
              </DialogDescription>
            </DialogHeader>
            {/* Metadata Section */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-title" className="flex items-center gap-1.5 text-sm">
                  <Type className="h-3.5 w-3.5" />
                  Titel
                </Label>
                <Input
                  id="edit-title"
                  value={editForm.title}
                  onChange={(e) => setEditForm({
                    ...editForm,
                    title: e.target.value,
                    slug: generateSlug(e.target.value),
                  })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-slug" className="flex items-center gap-1.5 text-sm">
                  <Link2 className="h-3.5 w-3.5" />
                  Slug (URL)
                </Label>
                <Input
                  id="edit-slug"
                  value={editForm.slug}
                  onChange={(e) => setEditForm({ ...editForm, slug: e.target.value })}
                  placeholder="artikel-url-slug"
                />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="edit-excerpt" className="flex items-center gap-1.5 text-sm">
                  <AlignLeft className="h-3.5 w-3.5" />
                  Excerpt (SEO-Beschreibung)
                </Label>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                  disabled={generatingExcerpt}
                  onClick={async () => {
                    // Extract first 3 article sections (H2 heading + paragraph text) from TipTap JSON
                    const sections: { heading: string; text: string }[] = []
                    const nodes = (editForm.content.content as Record<string, unknown>[]) || []
                    let currentHeading = ''
                    let currentText = ''

                    function extractText(node: Record<string, unknown>): string {
                      if (node.text) return node.text as string
                      if (Array.isArray(node.content)) {
                        return (node.content as Record<string, unknown>[]).map(extractText).join('')
                      }
                      return ''
                    }

                    for (const node of nodes) {
                      if (node.type === 'heading' && (node.attrs as Record<string, unknown>)?.level === 2) {
                        // Save previous section
                        if (currentHeading && !currentHeading.toLowerCase().includes('synthszr')) {
                          sections.push({ heading: currentHeading, text: currentText.trim() })
                        }
                        currentHeading = extractText(node)
                        currentText = ''
                      } else if (currentHeading) {
                        currentText += extractText(node) + ' '
                      }
                    }
                    // Push last section
                    if (currentHeading && !currentHeading.toLowerCase().includes('synthszr')) {
                      sections.push({ heading: currentHeading, text: currentText.trim() })
                    }

                    if (sections.length < 3) return

                    setGeneratingExcerpt(true)
                    try {
                      const res = await fetch('/api/admin/generate-excerpt', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ sections: sections.slice(0, 3) }),
                      })
                      const data = await res.json()
                      if (data.excerpt) {
                        setEditForm({ ...editForm, excerpt: data.excerpt })
                      }
                    } catch (err) {
                      console.error('Excerpt generation failed:', err)
                    } finally {
                      setGeneratingExcerpt(false)
                    }
                  }}
                >
                  {generatingExcerpt ? (
                    <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                  ) : (
                    <ListPlus className="h-3 w-3 mr-1" />
                  )}
                  3 Bullets
                </Button>
              </div>
              <Textarea
                id="edit-excerpt"
                value={editForm.excerpt}
                onChange={(e) => setEditForm({ ...editForm, excerpt: e.target.value })}
                placeholder="Kurze Zusammenfassung für Vorschau und SEO..."
                className="h-24 resize-none"
                maxLength={800}
              />
              <p className="text-xs text-muted-foreground">{editForm.excerpt.length}/800 Zeichen</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="flex items-center gap-1.5 text-sm">
                  <Tag className="h-3.5 w-3.5" />
                  Kategorie
                </Label>
                <Select
                  value={editForm.category}
                  onValueChange={(value) => setEditForm({ ...editForm, category: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="flex items-center gap-1.5 text-sm">
                  <Send className="h-3.5 w-3.5" />
                  Status
                </Label>
                <Select
                  value={editForm.status}
                  onValueChange={(value: 'draft' | 'published' | 'archived') => setEditForm({ ...editForm, status: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">
                      <span className="flex items-center gap-2">
                        <FileEdit className="h-3.5 w-3.5" />
                        Entwurf
                      </span>
                    </SelectItem>
                    <SelectItem value="published">
                      <span className="flex items-center gap-2">
                        <Send className="h-3.5 w-3.5" />
                        Veröffentlicht
                      </span>
                    </SelectItem>
                    <SelectItem value="archived">
                      <span className="flex items-center gap-2">
                        <Archive className="h-3.5 w-3.5" />
                        Archiviert
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Content and Images Tabs */}
            <Tabs defaultValue="content">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="content" className="flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  Inhalt
                </TabsTrigger>
                <TabsTrigger value="images" className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4" />
                  Bilder
                  {articleCount > 0 && (
                    <Badge
                      variant={articleThumbnails.filter(t => t.generation_status === 'completed').length === articleCount ? 'secondary' : 'outline'}
                      className="ml-1 text-[10px] px-1.5"
                    >
                      {articleThumbnails.filter(t => t.generation_status === 'completed').length}/{articleCount}
                    </Badge>
                  )}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="content" className="mt-4 space-y-3">
                {/* Enrich — nur AI-Posts, manuelle haben keine
                    queueItemId/bundleType-Struktur zum Auswaehlen. */}
                {editingPost?.source === 'ai' && (
                  <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border bg-muted/30">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium flex items-center gap-1.5">
                        <ClipboardEdit className="h-3.5 w-3.5" />
                        Enrich
                      </div>
                      {enrichStatus && (
                        <p className="text-[11px] text-muted-foreground mt-0.5">{enrichStatus}</p>
                      )}
                      {enrichError && (
                        <p className="text-[11px] text-destructive mt-0.5">{enrichError}</p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={runEnrichInDialog}
                      disabled={enriching}
                      className="gap-1.5 shrink-0"
                    >
                      {enriching ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Läuft…
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          Enrich
                        </>
                      )}
                    </Button>
                  </div>
                )}
                <div className="min-h-[300px] border rounded-md">
                  <TiptapEditor
                    content={editForm.content}
                    onChange={(content) => setEditForm({ ...editForm, content })}
                  />
                </div>
              </TabsContent>

              <TabsContent value="images" className="mt-4">
                <EditPostImagesTab
                  post={editingPost}
                  content={editForm.content}
                  articleCount={articleCount}
                  articleThumbnails={articleThumbnails}
                  generatingThumbnails={generatingThumbnails}
                  regeneratingThumbnailIndices={regeneratingThumbnailIndices}
                  thumbnailProgress={thumbnailProgress}
                  lastThumbnailModel={lastThumbnailModel}
                  currentImageModel={currentImageModel}
                  getArticleHeadlines={getArticleHeadlines}
                  onDeleteThumbnails={deleteArticleThumbnails}
                  onGenerateThumbnails={generateArticleThumbnails}
                  onRegenerateSingleThumbnail={regenerateSingleThumbnail}
                />
              </TabsContent>
            </Tabs>
          </div>
          <DialogFooter className="border-t pt-4">
            <Button variant="outline" onClick={tryCloseEditDialog}>
              Abbrechen
            </Button>
            <Button onClick={handleSaveEdit} disabled={saving || !editForm.title}>
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Speichern
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      {/* Discard Changes Confirmation — fires when the user tries to close
          the edit dialog (backdrop click, ESC, Cancel) while there are
          unsaved changes. Mirrors the same pattern in
          app/admin/generated-articles/page.tsx. */}
      <AlertDialog open={showDiscardConfirm} onOpenChange={(open) => { if (!open) setShowDiscardConfirm(false) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Änderungen verwerfen?</AlertDialogTitle>
            <AlertDialogDescription>
              Du hast ungespeicherte Änderungen am Artikel. Beim Schließen
              gehen diese Änderungen verloren.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {/* Verwerfen left as the recoverable-by-mistake destructive
                action; "Bearbeitung fortsetzen" right with autoFocus +
                font-semibold so the safer choice is the default keyboard
                target. text-white is set explicitly because the project's
                --destructive-foreground token is the same oklch as
                --destructive (red on red) — until that's fixed globally
                we hardcode the contrast here. */}
            <AlertDialogAction
              onClick={closeEditDialog}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Verwerfen
            </AlertDialogAction>
            <AlertDialogCancel autoFocus className="font-semibold">
              Bearbeitung fortsetzen
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deletingPost} onOpenChange={() => setDeletingPost(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Post löschen?</AlertDialogTitle>
            <AlertDialogDescription>
              Möchtest du den Post &quot;{deletingPost?.title}&quot; wirklich löschen?
              {deletingPost?.status === 'published' && (
                <span className="block mt-2 text-destructive font-medium">
                  Achtung: Dieser Post ist bereits veröffentlicht!
                </span>
              )}
              Diese Aktion kann nicht rückgängig gemacht werden.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Löschen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
