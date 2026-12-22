// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import AudioPage from '@/app/admin/audio/page'

vi.mock('next/navigation', () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

let root: Root
afterEach(() => {
  act(() => root.unmount())
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const script = 'HOST: Did you see that bakery robot?\nGUEST: It took my croissant.'
function studioJob(status: string, studio_phase: string, progress: number, id = 'job1') {
  return { status, studio_phase, progress, id, current_line: 1, total_lines: progress >= 32 ? 2 : 0,
    created_at: '2026-11-10T10:00:00Z', script_request: { postId: 'post1', locale: 'en', smalltalkTopic: 'Roboter beim Bäcker' },
    error_message: status === 'failed' ? 'Smalltalk fehlt' : null }
}

async function openStudio(scriptResponse = () => Response.json({ script }), failStart = false,
  initial: ReturnType<typeof studioJob> | null = null) {
  let job = initial
  let keepalive = false
  let offline = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  let deliverEmail!: (res: Response) => void
  const email = new Promise<Response>(resolve => { deliverEmail = resolve })
  const calls: { url: string; body: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') calls.push({ url, body: JSON.parse(String(init.body)) })
    if (url === '/api/admin/smalltalk-topic') return email
    if (url.startsWith('/api/admin/posts?')) return Response.json({ posts: [{ id: 'post1', title: 'News', created_at: '2026-11-10' }] })
    if (url === '/api/podcast/generate-script') return scriptResponse()
    if (url === '/api/podcast/jobs/studio') return offline ? Response.json({}, { status: 503 }) : Response.json({ job })
    if (url === '/api/podcast/jobs') {
      const studio = JSON.parse(String(init?.body)).studio
      keepalive = !!init?.keepalive
      if (studio) job = studioJob('processing', 'writing', 10, studio.id)
      return Response.json({ jobId: job?.id ?? 'job1', totalLines: 2 })
    }
    if (job && url === '/api/podcast/jobs/' + job.id) return Response.json({
      script, status: job.status, audioUrl: job.status === 'completed' ? '/episode.mp3' : null, durationSeconds: 12,
    })
    if (url === '/api/podcast/jobs/process' && failStart) return Response.json({ error: 'Start abgelehnt' }, { status: 403 })
    if (url === '/api/podcast/jobs/job1' && failStart) return Response.json({ status: 'pending' })
    if (url === '/api/podcast/jobs/job1') return Response.json({ status: 'completed', audioUrl: '/episode.mp3', durationSeconds: 12 })
    return Response.json({})
  })
  const container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root.render(createElement(AudioPage)))
  const topic = container.querySelector<HTMLTextAreaElement>('#smalltalk-topic')!
  const button = (text: string) => Array.from(container.querySelectorAll('button')).find(b => b.textContent === text)!
  return { calls, deliverEmail, container, topic, button, keepalive: () => keepalive,
    update: (next: ReturnType<typeof studioJob>) => { job = next },
    offline: (value: boolean) => { offline = value },
  }
}

it('submits exactly one keepalive request with the edited topic, even on double click', async () => {
  const { calls, deliverEmail, topic, button, container, keepalive } = await openStudio()
  const update = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    update.call(topic, '  Roboter beim Bäcker  ')
    topic.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => deliverEmail(Response.json({ topic: 'Eine ältere Mail' })))
  expect(topic.value.trim()).toBe('Roboter beim Bäcker')
  expect(calls).toEqual([])
  const start = button('Script + Audio generieren')
  await act(async () => { start.click(); start.click() })
  expect(keepalive()).toBe(true)
  expect(calls).toEqual([{ url: '/api/podcast/jobs', body: expect.objectContaining({
    studio: { id: expect.any(String), smalltalkTopic: 'Roboter beim Bäcker', postId: 'post1', locale: 'en', durationMinutes: 15, testRun: false },
    provider: 'openai', hostVoiceId: expect.any(String), guestVoiceId: expect.any(String),
  }) }])
  expect(container.textContent).toContain('Dialog schreiben')
  expect(container.textContent).toContain('Tab schließen')
})

it('closes before the server acknowledges the click and still discovers the accepted job', async () => {
  const first = await openStudio()
  let acknowledge!: (response: Response) => void
  const waiting = new Promise<Response>(resolve => { acknowledge = resolve })
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockReturnValue(waiting)
  vi.stubGlobal('fetch', send)
  act(() => first.button('Script + Audio generieren').click())
  expect(send).toHaveBeenCalledOnce()
  const [url, options] = send.mock.calls[0]
  expect(url).toBe('/api/podcast/jobs')
  expect(options.keepalive).toBe(true)
  const { id } = JSON.parse(String(options.body)).studio
  act(() => root.unmount())
  expect(options.signal?.aborted).not.toBe(true)
  await act(async () => acknowledge(Response.json({ jobId: id }, { status: 202 })))
  const reopened = await openStudio(undefined, false, studioJob('processing', 'directing', 5, id))
  expect(reopened.container.textContent).toContain('Tagesregie und Einstieg planen')
  expect(reopened.calls).toEqual([])
})

it('rejoins the job after closing the tab, recovers from offline status and loads the final player without a POST', async () => {
  const first = await openStudio()
  await act(async () => first.button('Script + Audio generieren').click())
  const id = (first.calls[0].body.studio as { id: string }).id
  act(() => root.unmount())
  const reopened = await openStudio(undefined, false, studioJob('processing', 'recording', 60, id))
  expect(reopened.topic.value).toBe('Roboter beim Bäcker')
  expect(reopened.container.textContent).toContain('1 von 2 Zeilen')
  expect(reopened.button('Nur Script').disabled).toBe(true)
  reopened.offline(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(2600) })
  expect(reopened.container.textContent).toContain('Letzter bekannter Stand')
  reopened.offline(false)
  reopened.update(studioJob('processing', 'mixing', 91, id))
  await act(async () => { await vi.advanceTimersByTimeAsync(4100) })
  expect(reopened.container.textContent).toContain('Outro mischen')
  reopened.update(studioJob('completed', 'done', 100, id))
  await act(async () => { await vi.advanceTimersByTimeAsync(2600) })
  expect(reopened.container.querySelector('audio')?.getAttribute('src')).toBe('/episode.mp3')
  expect(reopened.container.textContent).toContain('Podcast fertig')
  expect(reopened.button('Nur Script').disabled).toBe(false)
  expect(reopened.calls).toEqual([])
})

it('restores the result if the whole job finished while the Studio was closed', async () => {
  const first = await openStudio()
  await act(async () => first.button('Script + Audio generieren').click())
  const id = (first.calls[0].body.studio as { id: string }).id
  act(() => root.unmount())
  const reopened = await openStudio(undefined, false, studioJob('completed', 'done', 100, id))
  expect(reopened.container.querySelector('audio')?.getAttribute('src')).toBe('/episode.mp3')
  expect(reopened.calls).toEqual([])
})

it('uses the email suggestion for a script preview without starting a recording', async () => {
  const { calls, deliverEmail, button } = await openStudio(() => Response.json({ script: 'HOST: Preview.' }))
  await act(async () => deliverEmail(Response.json({ topic: 'Sommerferien' })))
  await act(async () => button('Nur Script').click())
  expect(calls).toEqual([{ url: '/api/podcast/generate-script', body: expect.objectContaining({ smalltalkTopic: 'Sommerferien' }) }])
})

it('ends polling when a rejected manual start leaves the job pending', async () => {
  const { button, container } = await openStudio(() => Response.json({ script: 'HOST: Hello.' }), true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await act(async () => button('Podcast generieren').click())
  await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
  expect(container.textContent).toContain('Start abgelehnt')
  expect(button('Script + Audio generieren').disabled).toBe(false)
})

it('shows a background editorial failure without sending an old script to the audio worker', async () => {
  const { calls, button, container, update } = await openStudio(undefined, false, studioJob('processing', 'reviewing', 28))
  update(studioJob('failed', 'reviewing', 28))
  await act(async () => { await vi.advanceTimersByTimeAsync(2600) })
  expect(calls).toEqual([])
  expect(container.textContent).toContain('Smalltalk fehlt')
  expect(button('Script + Audio generieren').disabled).toBe(false)
})
