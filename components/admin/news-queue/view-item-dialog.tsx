'use client'

import { ExternalLink } from 'lucide-react'
import { htmlToPlainText } from '@/lib/utils/html-to-text'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { QueueItem } from './types'

interface ViewItemDialogProps {
  item: QueueItem | null
  loadingContent: boolean
  onClose: () => void
}

export function ViewItemDialog({ item, loadingContent, onClose }: ViewItemDialogProps) {
  return (
    <Dialog open={!!item} onOpenChange={onClose}>
      {/* Leseansicht im Stil des Quellen-Layers der Synthszr Charts:
          Datum · Quelle, große Überschrift, Zitat am gelben Balken, dann
          Fließtext. Die Scores sind Admin-Information und stehen deshalb
          dezent am Ende statt als graue Kästen über dem Text. */}
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader className="space-y-1">
          <DialogDescription className="text-xs font-bold text-foreground tabular-nums">
            {item && new Date(item.queued_at).toLocaleDateString('de-DE', {
              day: 'numeric', month: 'short', year: 'numeric',
            })}
            {item?.source_display_name || item?.source_identifier
              ? ` · ${item.source_display_name || item.source_identifier}`
              : ''}
          </DialogDescription>
          <DialogTitle className="text-lg font-bold leading-tight">
            {item?.title}
          </DialogTitle>
        </DialogHeader>
        {item && (
          <div className="space-y-4">
            {item.excerpt && (
              <p className="border-l-2 border-[#CCFF00] pl-3 text-sm font-semibold">
                „{item.excerpt}"
              </p>
            )}
            {item.content ? (
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {htmlToPlainText(item.content)}
              </div>
            ) : item.excerpt ? null : loadingContent ? (
              <div className="p-3 bg-muted/30 rounded text-center text-muted-foreground">
                <p className="text-sm">Content wird geladen...</p>
              </div>
            ) : (
              <div className="p-3 bg-muted/30 rounded text-center text-muted-foreground">
                <p className="text-sm">Kein Content verfügbar</p>
                {item.source_url && (
                  <a
                    href={item.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary hover:underline text-xs mt-1 inline-flex items-center gap-1"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Quelle öffnen
                  </a>
                )}
              </div>
            )}
            {item.source_url && (item.content || item.excerpt) && (
              <a
                href={item.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm font-semibold underline"
              >
                Zum Original <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            {item.skip_reason && (
              <div className="rounded bg-orange-500/10 p-2 text-xs">
                <div className="font-medium text-orange-600">Skip-Grund:</div>
                <p>{item.skip_reason}</p>
              </div>
            )}
            <div className="border-t pt-3 text-[11px] text-muted-foreground">
              <div className="font-mono">
                Total {item.total_score.toFixed(1)}
                {' · '}Synthesis {item.synthesis_score.toFixed(1)}
                {' · '}Relevance {item.relevance_score.toFixed(1)}
                {' · '}Uniqueness {item.uniqueness_score.toFixed(1)}
              </div>
              <div className="mt-1">
                Queued {new Date(item.queued_at).toLocaleString('de-DE')}
                {' · '}Expires {new Date(item.expires_at).toLocaleString('de-DE')}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
