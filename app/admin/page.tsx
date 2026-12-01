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
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  ListPlus,
  ClipboardEdit,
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
import { TiptapEditor } from '@/components/tiptap-editor'
import { TiptapRenderer } from '@/components/tiptap-renderer'
import { PostImageGallery } from '@/components/post-image-gallery'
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

interface CombinedPost {
  id: string
  title: string
  slug: string
  excerpt: string | null
  content: Record<string, unknown>
  category: string
  status: 'draft' | 'published' | 'archived'
  created_at: string
  source: 'manual' | 'ai'
  word_count?: number | null
  ai_model?: string | null
  urlsClean?: boolean
  urlIssueCount?: number
}

const AI_MODEL_LABELS: Record<string, { label: string; color: string }> = {
  // Short names (legacy)
  'claude-opus-4': { label: 'Claude Opus 4', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' },
  'claude-sonnet-4': { label: 'Claude Sonnet 4', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
  'gemini-2.5-pro': { label: 'Gemini 2.5 Pro', color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  'gemini-2.0-flash': { label: 'Gemini 2.0 Flash', color: 'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200' },
  'gpt-5.2': { label: 'GPT-5.2', color: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200' },
  'gpt-5.2-mini': { label: 'GPT-5.2 Mini', color: 'bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
  // Full provider IDs (from settings)
  'claude-opus-4-20250514': { label: 'Claude Opus 4', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' },
  'claude-sonnet-4-20250514': { label: 'Claude Sonnet 4', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
  'claude-haiku-4-5-20251001': { label: 'Claude Haiku 4.5', color: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200' },
  // Variant IDs (from external tools)
  'claude-opus-4-6': { label: 'Claude Opus 4.6', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' },
  'claude-sonnet-4-6': { label: 'Claude Sonnet 4.6', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
}

/** Resolve ai_model string to a badge label via exact or prefix match */
function getModelBadge(aiModel: string): { label: string; color: string } {
  if (AI_MODEL_LABELS[aiModel]) return AI_MODEL_LABELS[aiModel]
  for (const [key, value] of Object.entries(AI_MODEL_LABELS)) {
    if (aiModel.startsWith(key) || key.startsWith(aiModel)) return value
  }
  // Provider-based color for any new model variant
  if (aiModel.startsWith('claude')) return { label: aiModel, color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' }
  if (aiModel.startsWith('gpt')) return { label: aiModel, color: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200' }
  if (aiModel.startsWith('gemini')) return { label: aiModel, color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' }
  return { label: aiModel, color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200' }
}

const CATEGORIES = ['AI & Tech', 'Marketing', 'Design', 'Business', 'Code', 'Synthese', 'general']

// Extract plain text from TipTap JSON for preview
function extractTextPreview(content: Record<string, unknown>, maxLength = 200): string {
  const extractText = (node: Record<string, unknown>): string => {
    if (node.text) return node.text as string
    if (node.content && Array.isArray(node.content)) {
      return node.content.map(extractText).join(' ')
    }
    return ''
  }
  const text = extractText(content).replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? text.slice(0, maxLength) + '...' : text
}

// Generate slug from title
function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
}

// Count words in TipTap content
function countWords(content: Record<string, unknown>): number {
  const text = extractTextPreview(content, 100000)
  return text.split(/\s+/).filter(Boolean).length
}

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
  const [articleThumbnails, setArticleThumbnails] = useState<Array<{ id: string; article_index: number; generation_status: string; image_url?: string; source_text?: string; generation_model?: string }>>([])
  const [articleCount, setArticleCount] = useState(0)
  const [generatingThumbnails, setGeneratingThumbnails] = useState(false)
  const [regeneratingThumbnailIndex, setRegeneratingThumbnailIndex] = useState<number | null>(null)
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
        setArticleThumbnails(data.thumbnails || [])
      }
    } catch (err) {
      console.error('[Thumbnails] Failed to fetch:', err)
    }
  }

  // Regenerate a single article thumbnail
  async function regenerateSingleThumbnail(postId: string, articleIndex: number, headline: string) {
    setRegeneratingThumbnailIndex(articleIndex)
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
        body: JSON.stringify({
          postId,
          articles: [{ index: articleIndex, text: headline.slice(0, 300), vote: null }],
        }),
      })
      if (res.ok) {
        const data = await res.json().catch(() => null)
        await fetchArticleThumbnails(postId)
        // Merge transient generation_model from the response into the
        // freshly fetched thumbnails so the admin can see which provider
        // produced this regeneration.
        const usedModel = data?.results?.find((r: { index: number; model?: string }) => r.index === articleIndex)?.model
        if (usedModel) {
          setArticleThumbnails(prev =>
            prev.map(t => t.article_index === articleIndex ? { ...t, generation_model: usedModel } : t)
          )
          setLastThumbnailModel(usedModel)
        }
      }
    } catch (err) {
      console.error('[Thumbnails] Regenerate single failed:', err)
    } finally {
      setRegeneratingThumbnailIndex(null)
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
        setArticleThumbnails([])
      }
    } catch (err) {
      console.error('[Thumbnails] Delete failed:', err)
    }
  }

  // Generate article thumbnails — one HTTP request per article so a
  // single hanging connection never exceeds the Vercel edge-proxy idle
  // timeout (~60-90s). Sequential to respect provider rate limits.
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
    // rows and skip them. (The single-batch path used to do this implicitly.)
    try {
      await fetch(`/api/generate-article-thumbnails?postId=${postId}`, {
        method: 'DELETE',
        credentials: 'include',
      })
    } catch (err) {
      console.error('[Thumbnails] Pre-clean failed (continuing):', err)
    }

    const MAX_ATTEMPTS = 3
    setThumbnailProgress({ current: 0, total: articles.length })
    try {
      let done = 0
      for (const article of articles) {
        // Small breather between images so we don't hammer OpenAI's
        // image endpoint and trigger 429s on retry.
        if (done > 0) await new Promise(resolve => setTimeout(resolve, 800))
        console.log(`[Thumbnails] Starting article ${done + 1}/${articles.length} (index ${article.index})`)
        let succeeded = false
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
              body: JSON.stringify({ postId, articles: [article] }),
            })
            const data = await res.json().catch(() => null)
            const r = data?.results?.[0] as { success?: boolean; model?: string; imageUrl?: string } | undefined

            if (res.ok && r?.success && r?.imageUrl) {
              succeeded = true
              await fetchArticleThumbnails(postId)
              if (r.model) {
                setArticleThumbnails(prev =>
                  prev.map(t => t.article_index === article.index
                    ? { ...t, generation_model: r.model }
                    : t
                  )
                )
                setLastThumbnailModel(r.model)
              }
            } else {
              console.warn(`[Thumbnails] Article ${article.index} attempt ${attempt}/${MAX_ATTEMPTS} did not return an image, retrying…`)
            }
          } catch (err) {
            console.error(`[Thumbnails] Article ${article.index} attempt ${attempt}/${MAX_ATTEMPTS} failed:`, err)
          }

          // Backoff before next attempt (skip after the last)
          if (!succeeded && attempt < MAX_ATTEMPTS) {
            await new Promise(resolve => setTimeout(resolve, attempt * 1500))
          }
        }
        if (!succeeded) {
          console.error(`[Thumbnails] Article ${article.index} gave up after ${MAX_ATTEMPTS} attempts`)
          // Refresh anyway so the failed-state row shows in the grid
          await fetchArticleThumbnails(postId).catch(() => {})
        }
        done++
        setThumbnailProgress({ current: done, total: articles.length })
      }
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

    // Fetch manual posts
    const manualPostsRes = await fetch(
      `/api/admin/posts?select=${encodeURIComponent('id, title, slug, excerpt, content, category, status, created_at')}`,
      { credentials: 'include' }
    )
    const manualPosts: Array<{
      id: string; title: string; slug: string; excerpt: string | null
      content: string | Record<string, unknown>; category: string | null; status: string | null; created_at: string
    }> = manualPostsRes.ok ? await manualPostsRes.json() : []

    // Fetch AI-generated posts
    const aiPostsRes = await fetch(
      `/api/admin/generated-posts?select=${encodeURIComponent('id, title, slug, excerpt, content, category, status, created_at, word_count, ai_model')}`,
      { credentials: 'include' }
    )
    const aiPosts: Array<{
      id: string; title: string; slug: string | null; excerpt: string | null
      content: string | Record<string, unknown>; category: string | null; status: string; created_at: string
      word_count: number | null; ai_model: string | null
    }> = aiPostsRes.ok ? await aiPostsRes.json() : []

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
    if (post.source === 'ai') {
      const count = countArticles(post.content)
      setArticleCount(count)
      fetchArticleThumbnails(post.id)
    } else {
      setArticleCount(0)
      setArticleThumbnails([])
    }
  }

  // Cheap deep-compare via JSON.stringify — TipTap content is plain JSON
  // without functions/dates, so no need for a fuzzy-equal lib.
  const isEditFormDirty = !!editFormSnapshot && JSON.stringify(editForm) !== JSON.stringify(editFormSnapshot)

  function tryCloseEditDialog() {
    if (isEditFormDirty) {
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
              className={isSelected ? MULTI_SELECT_ROW_CLASS : undefined}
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
      <Dialog open={!!viewingPost} onOpenChange={() => setViewingPost(null)}>
        <DialogContent className="w-[90vw] max-w-[90vw] sm:max-w-[90vw] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {viewingPost?.title}
              {viewingPost?.source === 'ai' && (
                <Badge variant="secondary" className="text-xs gap-1">
                  <Sparkles className="h-3 w-3" /> AI
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {viewingPost?.word_count} Wörter • {viewingPost?.category} • Erstellt am{' '}
              {viewingPost && new Date(viewingPost.created_at).toLocaleDateString('de-DE')}
            </DialogDescription>
          </DialogHeader>
          <div className="prose prose-sm max-w-none dark:prose-invert">
            {viewingPost && <TiptapRenderer content={viewingPost.content} />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewingPost(null)}>
              Schließen
            </Button>
            <Button onClick={() => {
              if (viewingPost) {
                openEditDialog(viewingPost)
                setViewingPost(null)
              }
            }}>
              <Edit2 className="h-4 w-4 mr-2" />
              Bearbeiten
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
                {editingPost?.source === 'ai' ? (
                  <div className="space-y-6">
                    {/* Article Thumbnails Section */}
                    {articleCount > 0 && (
                      <div className="border rounded-lg p-4 bg-muted/10">
                        <div className="flex items-center justify-between mb-4">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-[#CCFF00] flex items-center justify-center">
                              <span className="text-xs font-bold text-black">●</span>
                            </div>
                            <div>
                              <h3 className="font-semibold text-sm">Artikel-Thumbnails</h3>
                              <p className="text-xs text-muted-foreground">
                                Runde Icons für jede News • {articleThumbnails.filter(t => t.generation_status === 'completed').length} von {articleCount} generiert
                              </p>
                              {(lastThumbnailModel || currentImageModel) && (
                                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono mt-0.5">
                                  {generatingThumbnails || regeneratingThumbnailIndex !== null
                                    ? thumbnailProgress
                                      ? `Generiere ${thumbnailProgress.current + 1}/${thumbnailProgress.total} mit: ${lastThumbnailModel || currentImageModel}…`
                                      : `Generiere mit: ${lastThumbnailModel || currentImageModel}…`
                                    : lastThumbnailModel
                                      ? `Letzte Generierung: ${lastThumbnailModel}`
                                      : `Modell: ${currentImageModel}`}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {articleThumbnails.filter(t => t.generation_status === 'completed').length > 0 && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => deleteArticleThumbnails(editingPost.id)}
                                className="gap-1.5 text-destructive hover:text-destructive"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Löschen
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => generateArticleThumbnails(editingPost.id, editForm.content)}
                              disabled={generatingThumbnails}
                              className="gap-1.5"
                            >
                              {generatingThumbnails ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  Generiere...
                                </>
                              ) : (
                                <>
                                  <Sparkles className="h-3.5 w-3.5" />
                                  {articleThumbnails.filter(t => t.generation_status === 'completed').length > 0 ? 'Neu generieren' : 'Generieren'}
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                        {/* Thumbnail Grid with Headlines */}
                        {articleThumbnails.filter(t => t.generation_status === 'completed').length > 0 ? (
                          <div className="grid grid-cols-3 gap-4">
                            {getArticleHeadlines(editForm.content).map((headline, idx) => {
                              const thumbnail = articleThumbnails.find(t => t.article_index === idx)
                              const isRegenerating = regeneratingThumbnailIndex === idx
                              return (
                                <div key={idx} className="border rounded-lg p-3 bg-background group relative">
                                  <div className="aspect-square rounded-full overflow-hidden bg-[#CCFF00] mb-3 mx-auto w-24 relative">
                                    {thumbnail?.image_url ? (
                                      <img
                                        src={thumbnail.image_url}
                                        alt={`Thumbnail ${idx + 1}`}
                                        className="w-full h-full object-cover"
                                        style={{ imageRendering: 'pixelated' }}
                                      />
                                    ) : (
                                      <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
                                        {thumbnail?.generation_status === 'generating' || isRegenerating ? (
                                          <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : '—'}
                                      </div>
                                    )}
                                  </div>
                                  <p className="text-xs text-center line-clamp-2 text-muted-foreground mb-2">
                                    {headline.slice(0, 80)}{headline.length > 80 ? '...' : ''}
                                  </p>
                                  {thumbnail?.generation_model && (
                                    <p className="text-[10px] text-center text-muted-foreground/70 font-mono mb-2 truncate" title={thumbnail.generation_model}>
                                      {thumbnail.generation_model}
                                    </p>
                                  )}
                                  {/* Regenerate button - always visible */}
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full h-7 text-xs"
                                    disabled={isRegenerating || generatingThumbnails}
                                    onClick={() => regenerateSingleThumbnail(editingPost!.id, idx, headline)}
                                  >
                                    {isRegenerating ? (
                                      <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                                    ) : (
                                      <RefreshCw className="h-3 w-3 mr-1" />
                                    )}
                                    {thumbnail?.image_url ? 'Neu' : 'Generieren'}
                                  </Button>
                                </div>
                              )
                            })}
                          </div>
                        ) : (
                          <div className="text-center py-6 text-muted-foreground text-sm border border-dashed rounded-lg">
                            Noch keine Thumbnails generiert
                          </div>
                        )}
                      </div>
                    )}

                    {/* Cover Images Section */}
                    <div className="border rounded-lg p-4 bg-muted/10">
                      <div className="flex items-center gap-2 mb-4">
                        <div className="w-8 h-8 rounded bg-[#CCFF00] flex items-center justify-center">
                          <span className="text-xs font-bold text-black">▢</span>
                        </div>
                        <div>
                          <h3 className="font-semibold text-sm">Cover-Bilder</h3>
                          <p className="text-xs text-muted-foreground">Rechteckige Bilder für Artikelvorschau</p>
                        </div>
                      </div>
                      <PostImageGallery postId={editingPost.id} />
                      <div className="mt-3">
                        <GenerateImagesButton postId={editingPost.id} currentImageModel={currentImageModel} />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-center py-12 text-muted-foreground">
                    <p>Bildergalerie nur für AI-generierte Artikel verfügbar</p>
                  </div>
                )}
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

// Component to manually trigger image generation for a post
function GenerateImagesButton({ postId, currentImageModel }: { postId: string; currentImageModel: string | null }) {
  const [generating, setGenerating] = useState(false)

  async function generateImages() {
    setGenerating(true)
    try {
      // Get the post content
      const postRes = await fetch(
        `/api/admin/generated-posts?id=${postId}&select=${encodeURIComponent('content')}`,
        { credentials: 'include' }
      )
      const post = postRes.ok ? await postRes.json() : null

      if (!post?.content) {
        toast.error('Kein Post-Inhalt gefunden.')
        return
      }

      // Parse TipTap content to extract text with headings
      let textContent = ''
      const extractedSections: Array<{ title: string; content: string }> = []

      try {
        const content = typeof post.content === 'string' ? JSON.parse(post.content) : post.content

        // Extract text with structure awareness
        let currentHeading = ''
        let currentContent = ''

        const processNode = (node: Record<string, unknown>) => {
          if (node.type === 'heading') {
            // Save previous section if exists
            if (currentHeading && currentContent.trim().length > 50) {
              extractedSections.push({ title: currentHeading, content: currentContent.trim() })
            }
            // Start new section
            currentHeading = ''
            if (node.content && Array.isArray(node.content)) {
              currentHeading = node.content.map((n: Record<string, unknown>) => n.text || '').join('')
            }
            currentContent = ''
          } else if (node.text) {
            currentContent += node.text + ' '
            textContent += node.text + ' '
          } else if (node.content && Array.isArray(node.content)) {
            node.content.forEach(processNode)
            if (node.type === 'paragraph') currentContent += '\n'
          }
        }

        processNode(content)

        // Don't forget the last section
        if (currentHeading && currentContent.trim().length > 50) {
          extractedSections.push({ title: currentHeading, content: currentContent.trim() })
        }
      } catch {
        toast.error('Fehler beim Parsen des Inhalts.')
        return
      }

      // Use extracted sections, or fall back to text splitting
      let sectionsToProcess: Array<{ title: string; content: string }> = []

      if (extractedSections.length > 0) {
        sectionsToProcess = extractedSections.slice(0, 3)
      } else {
        // Fallback: split by paragraphs
        const paragraphs = textContent
          .split(/\n{2,}/)
          .map(s => s.trim())
          .filter(s => s.length > 50)
          .slice(0, 3)

        sectionsToProcess = paragraphs.map((p, i) => ({
          title: `Abschnitt ${i + 1}`,
          content: p
        }))
      }

      if (sectionsToProcess.length === 0) {
        toast.warning('Keine ausreichenden Textabschnitte für Bildgenerierung gefunden.')
        return
      }

      console.log(`[ImageGen] Found ${sectionsToProcess.length} sections for image generation`)

      // Delete any existing failed/generating images for this post
      await fetch('/api/admin/post-images', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ postId, statuses: ['pending', 'generating', 'failed'] }),
      })

      // Trigger image generation from post content sections
      const response = await fetch('/api/generate-image', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId,
          newsItems: sectionsToProcess.map(s => ({
            text: `${s.title}\n\n${s.content.slice(0, 2000)}`,
          })),
        }),
      })

      if (response.ok) {
        // Also trigger article thumbnail generation
        const content = typeof post.content === 'string' ? JSON.parse(post.content) : post.content
        const articles: Array<{ index: number; text: string; vote: null }> = []
        let articleIndex = 0

        const extractH2Headings = (node: Record<string, unknown>) => {
          if (node.type === 'heading' && (node.attrs as Record<string, unknown>)?.level === 2) {
            const headingText = (node.content as Array<{ text?: string }>)
              ?.map(c => c.text || '').join('') || ''
            const lowerText = headingText.toLowerCase()
            if (!lowerText.includes('synthszr take') && !lowerText.includes('mattes synthese')) {
              articles.push({ index: articleIndex++, text: headingText.slice(0, 300), vote: null })
            }
          }
          if (node.content && Array.isArray(node.content)) {
            node.content.forEach(extractH2Headings)
          }
        }
        extractH2Headings(content)

        if (articles.length > 0) {
          console.log(`[ImageGen] Triggering ${articles.length} article thumbnails`)
          fetch('/api/generate-article-thumbnails', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ postId, articles }),
          }).catch(err => console.error('[Thumbnails] Error:', err))
        }

        window.location.reload()
      } else {
        const error = await response.json()
        throw new Error(error.error || 'Unbekannter Fehler')
      }
    } catch (error) {
      console.error('Error generating images:', error)
      toast.error('Fehler: ' + (error instanceof Error ? error.message : 'Unbekannter Fehler'))
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="border-t pt-4">
      <Button
        variant="outline"
        size="sm"
        onClick={generateImages}
        disabled={generating}
        className="w-full"
      >
        {generating ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            Generiere Bilder...
          </>
        ) : (
          <>
            <ImageIcon className="h-4 w-4 mr-2" />
            Neue Bilder generieren
          </>
        )}
      </Button>
      {currentImageModel && (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono mt-2 text-center">
          {generating ? `Generiere mit: ${currentImageModel}…` : `Modell: ${currentImageModel}`}
        </p>
      )}
      <p className="text-xs text-muted-foreground mt-2 text-center">
        Visualisiert bis zu 5 News-Snippets aus dem Blogpost
      </p>
    </div>
  )
}
