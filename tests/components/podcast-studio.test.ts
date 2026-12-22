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
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openStudio(scriptResponse: () => Response, failStart = false) {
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
    if (url === '/api/podcast/jobs') return Response.json({ jobId: 'job1', totalLines: 2 })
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
  return { calls, deliverEmail, container, topic, button }
}

it('keeps the typed topic over a late mail and records exactly the freshly edited script on click', async () => {
  const script = 'HOST: Did you see that bakery robot?\nGUEST: It took my croissant.'
  const { calls, deliverEmail, topic, button, container } = await openStudio(() => Response.json({ script }))
  const update = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    update.call(topic, '  Roboter beim Bäcker  ')
    topic.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => deliverEmail(Response.json({ topic: 'Eine ältere Mail' })))
  expect(topic.value.trim()).toBe('Roboter beim Bäcker')
  expect(calls).toEqual([])
  await act(async () => button('Script + Audio generieren').click())
  expect(calls).toEqual([
    { url: '/api/podcast/generate-script', body: { smalltalkTopic: 'Roboter beim Bäcker', postId: 'post1', locale: 'en', durationMinutes: 15 } },
    { url: '/api/podcast/jobs', body: expect.objectContaining({ script, postId: 'post1', sourceLocale: 'en' }) },
    { url: '/api/podcast/jobs/process', body: { jobId: 'job1' } },
  ])
  await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
  expect(container.querySelector('audio')?.getAttribute('src')).toBe('/episode.mp3')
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
  await act(async () => button('Script + Audio generieren').click())
  await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
  expect(container.textContent).toContain('Start abgelehnt')
  expect(button('Script + Audio generieren').disabled).toBe(false)
})

it('shows an editorial failure without sending an old script to the audio worker', async () => {
  const { calls, button, container } = await openStudio(() => Response.json({ error: 'Smalltalk fehlt' }, { status: 422 }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await act(async () => button('Script + Audio generieren').click())
  expect(calls.map(c => c.url)).toEqual(['/api/podcast/generate-script'])
  expect(container.textContent).toContain('Smalltalk fehlt')
  expect(button('Script + Audio generieren').disabled).toBe(false)
})
