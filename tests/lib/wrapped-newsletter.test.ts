// @vitest-environment jsdom
/**
 * Newsletter-Anmeldung am Ende von /wrapped. Die Seite ist statisch und ohne
 * React, das Modul der Website ist dort nachgebaut. Diese Tests halten beide
 * Fassungen gleich: dieselbe Anfrage, dieselben Texte. fetch ist immer ersetzt,
 * es geht nie eine echte Anmeldung hinaus.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { Newsletter } from '@/components/newsletter'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const HTML = readFileSync('public/wrapped/index.html', 'utf8')
const EMAIL = 'reader@example.com'
const ACCEPTED = 'If this address can be subscribed, a confirmation email has been sent.'

const answer = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

const byText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!

function submit(root: ParentNode, email = EMAIL) {
  const input = root.querySelector<HTMLInputElement>('input[type="email"]')!
  // Am Setter von React vorbei, sonst sieht die Komponente die Eingabe nicht.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, email)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

async function wrapped() {
  document.body.innerHTML = new DOMParser().parseFromString(HTML, 'text/html').body.innerHTML
  vi.resetModules()
  // @ts-expect-error statisches Skript der Seite, ohne Typen
  await import('@/public/wrapped/newsletter.js')
  return document.querySelector<HTMLElement>('#newsletter')!
}

async function website() {
  const box = document.body.appendChild(document.createElement('div'))
  await act(async () => createRoot(box).render(h(Newsletter, { locale: 'en' })))
  return box
}

const sent = () => fetchMock.mock.calls.map(([url, init]) => ({ url, method: init.method, headers: init.headers, body: JSON.parse(String(init.body)) }))

beforeEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
  history.replaceState(null, '', '/wrapped')
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => answer({ success: true, message: ACCEPTED }, 202))
  vi.stubGlobal('fetch', fetchMock)
})

describe('wrapped-newsletter', () => {
  it('steht als letzter Bereich der Seite', () => {
    const page = new DOMParser().parseFromString(HTML, 'text/html')
    expect([...page.querySelectorAll('main > section')].at(-1)?.id).toBe('newsletter')
    expect(page.querySelector('script[src="/wrapped/newsletter.js"]')).not.toBeNull()
  })

  it('verlinkt Datenschutz und Impressum bei der Anmeldung', () => {
    const page = new DOMParser().parseFromString(HTML, 'text/html')
    const links = [...page.querySelectorAll('#newsletter a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toEqual([['Privacy', '/en/datenschutz'], ['Imprint', '/en/impressum']])
  })

  it('gibt den Knopf erst frei, wenn das Skript da ist', async () => {
    const page = new DOMParser().parseFromString(HTML, 'text/html')
    expect(page.querySelector<HTMLButtonElement>('#newsletter button[type="submit"]')!.disabled).toBe(true)
    const box = await wrapped()
    expect(box.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false)
  })

  it('schickt dieselbe Anfrage wie das Modul der Website', async () => {
    history.replaceState(null, '', '/wrapped?ref=abc123')
    submit(await wrapped())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const site = await website()
    await act(async () => submit(site))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    const [mine, theirs] = sent()
    expect(mine).toEqual(theirs)
    expect(mine.body).toEqual({ email: EMAIL, language: 'en', ref: 'abc123' })
  })

  it('zeigt dieselben Texte wie das Modul der Website', async () => {
    const mine = await wrapped()
    const theirs = await website()
    const read = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].map((el) => el.textContent?.trim())
    expect(read(mine, 'h2')).toEqual(read(theirs, 'h2'))
    expect(read(mine, '[role="group"] button')).toEqual(read(theirs, '[role="group"] button'))
    expect(mine.textContent).toContain(theirs.querySelector('h2 + p')!.textContent)
    expect(mine.querySelector('input')!.placeholder).toBe(theirs.querySelector('input')!.placeholder)
    const idle = (root: ParentNode) => root.querySelector('button[type="submit"] span')!.textContent
    expect(idle(mine)).toBe(idle(theirs))
  })

  it('nimmt die gewählte Sprache', async () => {
    const box = await wrapped()
    byText(box, 'Deutsch').click()
    expect(byText(box, 'Deutsch').getAttribute('aria-pressed')).toBe('true')
    expect(byText(box, 'English').getAttribute('aria-pressed')).toBe('false')
    submit(box)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(sent()[0].body.language).toBe('de')
  })

  it('meldet den Erfolg und nimmt keine zweite Anmeldung an', async () => {
    const box = await wrapped()
    submit(box)
    await vi.waitFor(() => expect(box.querySelector('[role="status"]')!.textContent).toBe(ACCEPTED))
    expect(box.querySelector('input')!.disabled).toBe(true)
    expect(box.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true)
    submit(box)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('zeigt einen Fehler und lässt es noch einmal versuchen', async () => {
    fetchMock.mockImplementationOnce(async () => answer({ error: 'Invalid email address' }, 400))
    const box = await wrapped()
    submit(box)
    await vi.waitFor(() => expect(box.querySelector('[role="alert"]')!.textContent).toBe('Invalid email address'))
    expect(box.querySelector('input')!.disabled).toBe(false)
    submit(box)
    await vi.waitFor(() => expect(box.querySelector('[role="status"]')!.textContent).toBe(ACCEPTED))
    expect(box.querySelector('[role="alert"]')!.textContent).toBe('')
  })

  // Ohne eigenen Text der Schnittstelle greifen die Ersatztexte; auch sie müssen gleich sein.
  it.each([
    ['Netzwerkfehler', () => Promise.reject(new TypeError('Failed to fetch')), 'Network error. Please try again.'],
    ['Fehler ohne Text', async () => answer({}, 500), 'An error occurred'],
    ['Erfolg ohne Text', async () => answer({}, 202), 'Confirmation email sent!'],
  ])('meldet dasselbe wie das Modul der Website: %s', async (_, reply, text) => {
    fetchMock.mockImplementation(reply)
    const mine = await wrapped()
    submit(mine)
    await vi.waitFor(() => expect(mine.textContent).toContain(text))
    const theirs = await website()
    await act(async () => submit(theirs))
    await vi.waitFor(() => expect(theirs.textContent).toContain(text))
  })
})
