'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SystemAlert {
  provider: string
  message: string
  created_at: string
}

export function SystemAlertBanner({ className }: { className?: string }) {
  const [alert, setAlert] = useState<SystemAlert | null>(null)
  const [dismissedId, setDismissedId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let lastFetchAt = 0
    let activeController: AbortController | null = null

    const load = async () => {
      if (typeof document !== 'undefined' && document.hidden) return
      lastFetchAt = Date.now()
      activeController?.abort()
      const controller = new AbortController()
      activeController = controller
      try {
        const res = await fetch('/api/admin/system-alert', { signal: controller.signal })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled) setAlert(data.alert ?? null)
      } catch {
        /* ignore */
      }
    }

    const onVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastFetchAt >= 30_000) {
        void load()
      }
    }

    void load()
    const interval = setInterval(() => { void load() }, 60000)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      cancelled = true
      activeController?.abort()
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  const handleDismiss = async () => {
    if (!alert) return
    setDismissedId(alert.created_at)
    try {
      await fetch('/api/admin/system-alert', { method: 'DELETE' })
    } catch {
      /* ignore */
    }
  }

  if (!alert || alert.created_at === dismissedId) return null

  return (
    <div
      className={cn(
        'mb-4 flex items-start gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200',
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
      <div className="flex-1 min-w-0">
        <div className="font-semibold">{alert.provider} — Credit-Guthaben aufgebraucht</div>
        <div className="text-sm mt-0.5 break-words">{alert.message}</div>
        <div className="text-xs text-red-700/70 dark:text-red-300/70 mt-1">
          {new Date(alert.created_at).toLocaleString('de-DE')}
        </div>
      </div>
      <button
        onClick={handleDismiss}
        className="shrink-0 rounded p-1 hover:bg-red-100 dark:hover:bg-red-500/20"
        aria-label="Alert schließen"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
