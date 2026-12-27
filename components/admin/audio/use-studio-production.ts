'use client'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { SegmentMetadata } from '@/lib/audio/stereo-mixer'
import type { StudioPhase, StudioRequest } from '@/lib/podcast/studio-phases'
import type { ScriptRunInfo } from './types'

export interface StudioJob {
  id: string
  status: 'pending' | 'processing' | 'failed' | 'completed'
  studio_phase: StudioPhase
  progress: number
  current_line: number
  total_lines: number
  error_message: string | null
  created_at: string
  script_request: StudioRequest & {
    runInfo?: ScriptRunInfo
    metadata?: { title: string; subtitle: string; description: string } | null
  }
  host_voice_id: string
  guest_voice_id: string
}

type Details = {
  script: string
  audioUrl?: string
  durationSeconds?: number
  segmentUrls?: string[]
  segmentMetadata?: SegmentMetadata[]
}

export const running = (job: StudioJob) => job.status === 'pending' || job.status === 'processing'
const storageKey = 'synthszr:pending-studio-job'

function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(storageKey, id)
    else localStorage.removeItem(storageKey)
  } catch { /* Active jobs are also discoverable from the server. */ }
}

function remembered() {
  try { return localStorage.getItem(storageKey) } catch { return null }
}

export function useStudioProduction(
  onJoin: (job: StudioJob) => void,
  onResult: (job: StudioJob, details: Details) => void,
) {
  const [job, setJob] = useState<StudioJob | null>(null)
  const [checking, setChecking] = useState(true)
  const [starting, setStarting] = useState(false)
  const [resuming, setResuming] = useState(false)
  const [delayed, setDelayed] = useState(false)
  const [watch, setWatch] = useState(0)
  const [loaded, setLoaded] = useState<string | null>(null)
  const joined = useRef<string | null>(null)
  const scriptLoaded = useRef<string | null>(null)
  const submitting = useRef(false)
  const join = useEffectEvent(onJoin)
  const result = useEffectEvent(onResult)

  useEffect(() => {
    let closed = false
    let fetching = false
    let timer: ReturnType<typeof setTimeout>
    const cancel = new AbortController()
    const get = async (url: string) => {
      const response = await fetch(url, { cache: 'no-store', signal: cancel.signal })
      if (!response.ok) throw new Error('Status nicht verfügbar')
      return response.json()
    }
    async function refresh() {
      if (closed || fetching || submitting.current) return
      clearTimeout(timer)
      fetching = true
      let delay = 30_000
      try {
        const current: StudioJob | null = (await get('/api/podcast/jobs/studio')).job ?? null
        if (closed || submitting.current) return
        setJob(current)
        if (current && (running(current) || current.id === remembered() || current.id === joined.current)) {
          if (joined.current !== current.id) {
            joined.current = current.id
            remember(current.id)
            join(current)
          }
          const active = running(current)
          if (active) delay = 2500
          if ((current.total_lines > 0 && scriptLoaded.current !== current.id) || current.status === 'completed') {
            const details: Details = await get('/api/podcast/jobs/' + current.id)
            if (closed || submitting.current) return
            result(current, details)
            scriptLoaded.current = current.id
          }
          if (!active) {
            setLoaded(current.id)
            joined.current = null
            if (remembered() === current.id) remember(null)
          }
        }
        setDelayed(false)
        setChecking(false)
      } catch {
        if (!closed) {
          setDelayed(true)
          setChecking(false)
          delay = 4000
        }
      } finally {
        fetching = false
        if (!closed) timer = setTimeout(refresh, delay)
      }
    }
    const focus = () => { if (!document.hidden) void refresh() }
    void refresh()
    window.addEventListener('focus', focus)
    document.addEventListener('visibilitychange', focus)
    return () => {
      closed = true
      cancel.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', focus)
      document.removeEventListener('visibilitychange', focus)
    }
  }, [watch])

  async function start(request: StudioRequest, cast: object) {
    if (submitting.current) return
    const id = crypto.randomUUID()
    submitting.current = true
    setStarting(true)
    remember(id)
    try {
      // This request must be sent on the click, without awaiting anything else.
      const response = await fetch('/api/podcast/jobs', {
        method: 'POST', keepalive: true, credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...cast, studio: { ...request, id } }),
      })
      const data = await response.json()
      if (!response.ok || !data.jobId) {
        if (remembered() === id) remember(null)
        throw new Error(data.error || 'Studio-Auftrag konnte nicht gespeichert werden')
      }
      remember(data.jobId)
      setChecking(true)
      setLoaded(null)
    } finally {
      submitting.current = false
      setStarting(false)
      setWatch(n => n + 1)
    }
  }

  async function resume() {
    if (!job || resuming || submitting.current) return
    setResuming(true)
    try {
      const response = await fetch('/api/podcast/jobs/' + job.id + '/resume', {
        method: 'POST',
        credentials: 'include',
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.error || 'Auftrag konnte nicht fortgesetzt werden')
      }
      remember(job.id)
      setLoaded(null)
      setChecking(true)
      setWatch(n => n + 1)
    } finally {
      setResuming(false)
    }
  }

  function openResult() {
    if (!job) return
    remember(job.id)
    setChecking(true)
    setWatch(n => n + 1)
  }

  return { job, checking, starting, resuming, delayed, start, resume, openResult, loaded: loaded === job?.id,
    busy: checking || starting || resuming || !!(job && running(job)) }
}
