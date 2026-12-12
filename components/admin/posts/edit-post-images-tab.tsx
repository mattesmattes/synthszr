'use client'

import { Loader2, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PostImageGallery } from '@/components/post-image-gallery'
import { GenerateImagesButton } from './generate-images-button'
import type { ArticleThumbnailItem, CombinedPost } from './helpers'

interface EditPostImagesTabProps {
  post: CombinedPost | null
  content: Record<string, unknown>
  articleCount: number
  articleThumbnails: ArticleThumbnailItem[]
  generatingThumbnails: boolean
  regeneratingThumbnailIndices: Set<number>
  thumbnailProgress: { current: number; total: number } | null
  lastThumbnailModel: string | null
  currentImageModel: string | null
  getArticleHeadlines: (content: Record<string, unknown>) => string[]
  onDeleteThumbnails: (postId: string) => void
  onGenerateThumbnails: (postId: string, content: Record<string, unknown>) => void
  onRegenerateSingleThumbnail: (postId: string, articleIndex: number, headline: string) => void
}

export function EditPostImagesTab({
  post,
  content,
  articleCount,
  articleThumbnails,
  generatingThumbnails,
  regeneratingThumbnailIndices,
  thumbnailProgress,
  lastThumbnailModel,
  currentImageModel,
  getArticleHeadlines,
  onDeleteThumbnails,
  onGenerateThumbnails,
  onRegenerateSingleThumbnail,
}: EditPostImagesTabProps) {
  if (post?.source !== 'ai') {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <p>Bildergalerie nur für AI-generierte Artikel verfügbar</p>
      </div>
    )
  }

  return (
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
                    {generatingThumbnails || regeneratingThumbnailIndices.size > 0
                      ? thumbnailProgress
                        ? `Generiere ${Math.min(thumbnailProgress.current + 1, thumbnailProgress.total)}/${thumbnailProgress.total} mit: ${lastThumbnailModel || currentImageModel}…`
                        : `Generiere ${regeneratingThumbnailIndices.size > 1 ? `${regeneratingThumbnailIndices.size} parallel ` : ''}mit: ${lastThumbnailModel || currentImageModel}…`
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
                  onClick={() => onDeleteThumbnails(post.id)}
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
                onClick={() => onGenerateThumbnails(post.id, content)}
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
          {articleThumbnails.length > 0 || generatingThumbnails || regeneratingThumbnailIndices.size > 0 ? (
            <div className="grid grid-cols-3 gap-4">
              {getArticleHeadlines(content).map((headline, idx) => {
                const thumbnail = articleThumbnails.find(t => t.article_index === idx)
                const isRegenerating = regeneratingThumbnailIndices.has(idx)
                const isFailed = !isRegenerating && thumbnail?.generation_status === 'failed'
                return (
                  <div key={idx} className="border rounded-lg p-3 bg-background group relative">
                    <div className="aspect-square rounded-full overflow-hidden bg-[#CCFF00] mb-3 mx-auto w-24 relative">
                      {thumbnail?.image_url && !isRegenerating ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbnail.image_url}
                          alt={`Thumbnail ${idx + 1}`}
                          className="w-full h-full object-cover"
                          style={{ imageRendering: 'pixelated' }}
                        />
                      ) : (
                        <div
                          className={`w-full h-full flex items-center justify-center text-xs ${isFailed ? 'text-destructive font-semibold' : 'text-muted-foreground'}`}
                          title={isFailed ? (thumbnail?.error_message || 'Generierung fehlgeschlagen') : undefined}
                        >
                          {isRegenerating || thumbnail?.generation_status === 'generating' ? (
                            <Loader2 className="h-4 w-4 animate-spin text-black" />
                          ) : isFailed ? (
                            'Fehler'
                          ) : '—'}
                        </div>
                      )}
                    </div>
                    <p className="text-xs text-center line-clamp-2 text-muted-foreground mb-2">
                      {headline.slice(0, 80)}{headline.length > 80 ? '...' : ''}
                    </p>
                    {isFailed && thumbnail?.error_message && (
                      <p
                        className="text-[10px] text-center text-destructive mb-2 truncate"
                        title={thumbnail.error_message}
                      >
                        {thumbnail.error_message}
                      </p>
                    )}
                    {thumbnail?.generation_model && (
                      <p className="text-[10px] text-center text-muted-foreground/70 font-mono mb-2 truncate" title={thumbnail.generation_model}>
                        {thumbnail.generation_model}
                      </p>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full h-7 text-xs"
                      disabled={isRegenerating || generatingThumbnails}
                      onClick={() => onRegenerateSingleThumbnail(post.id, idx, headline)}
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
        <PostImageGallery postId={post.id} />
        <div className="mt-3">
          <GenerateImagesButton postId={post.id} currentImageModel={currentImageModel} />
        </div>
      </div>
    </div>
  )
}
