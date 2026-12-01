'use client'

import { Edit2, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { TiptapRenderer } from '@/components/tiptap-renderer'
import type { CombinedPost } from './helpers'

export function ViewPostDialog({
  post,
  onClose,
  onEdit,
}: {
  post: CombinedPost | null
  onClose: () => void
  onEdit: (post: CombinedPost) => void
}) {
  return (
    <Dialog open={!!post} onOpenChange={onClose}>
      <DialogContent className="w-[90vw] max-w-[90vw] sm:max-w-[90vw] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {post?.title}
            {post?.source === 'ai' && (
              <Badge variant="secondary" className="text-xs gap-1">
                <Sparkles className="h-3 w-3" /> AI
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            {post?.word_count} Wörter • {post?.category} • Erstellt am{' '}
            {post && new Date(post.created_at).toLocaleDateString('de-DE')}
          </DialogDescription>
        </DialogHeader>
        <div className="prose prose-sm max-w-none dark:prose-invert">
          {post && <TiptapRenderer content={post.content} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Schließen
          </Button>
          <Button
            onClick={() => {
              if (post) {
                onEdit(post)
                onClose()
              }
            }}
          >
            <Edit2 className="h-4 w-4 mr-2" />
            Bearbeiten
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
