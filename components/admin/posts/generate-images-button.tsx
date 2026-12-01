'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { ImageIcon, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function GenerateImagesButton({ postId, currentImageModel }: { postId: string; currentImageModel: string | null }) {
  const [generating, setGenerating] = useState(false)

  async function generateImages() {
    setGenerating(true)
    try {
      const postRes = await fetch(
        `/api/admin/generated-posts?id=${postId}&select=${encodeURIComponent('content')}`,
        { credentials: 'include' }
      )
      const post = postRes.ok ? await postRes.json() : null

      if (!post?.content) {
        toast.error('Kein Post-Inhalt gefunden.')
        return
      }

      let textContent = ''
      const extractedSections: Array<{ title: string; content: string }> = []

      try {
        const content = typeof post.content === 'string' ? JSON.parse(post.content) : post.content

        let currentHeading = ''
        let currentContent = ''

        const processNode = (node: Record<string, unknown>) => {
          if (node.type === 'heading') {
            if (currentHeading && currentContent.trim().length > 50) {
              extractedSections.push({ title: currentHeading, content: currentContent.trim() })
            }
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

        if (currentHeading && currentContent.trim().length > 50) {
          extractedSections.push({ title: currentHeading, content: currentContent.trim() })
        }
      } catch {
        toast.error('Fehler beim Parsen des Inhalts.')
        return
      }

      let sectionsToProcess: Array<{ title: string; content: string }> = []

      if (extractedSections.length > 0) {
        sectionsToProcess = extractedSections.slice(0, 3)
      } else {
        const paragraphs = textContent
          .split(/\n{2,}/)
          .map(s => s.trim())
          .filter(s => s.length > 50)
          .slice(0, 3)

        sectionsToProcess = paragraphs.map((p, i) => ({
          title: `Abschnitt ${i + 1}`,
          content: p,
        }))
      }

      if (sectionsToProcess.length === 0) {
        toast.warning('Keine ausreichenden Textabschnitte für Bildgenerierung gefunden.')
        return
      }

      console.log(`[ImageGen] Found ${sectionsToProcess.length} sections for image generation`)

      await fetch('/api/admin/post-images', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ postId, statuses: ['pending', 'generating', 'failed'] }),
      })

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
