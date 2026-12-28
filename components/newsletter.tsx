"use client"

import type React from "react"
import { useState, useEffect, useRef } from "react"
import { AlertCircle } from "lucide-react"
import { SubscribeButton, type SubscribeStatus } from "@/components/subscribe-button"
import type { LanguageCode } from "@/lib/types"
import {
  getSignupLanguageOptions,
  getStoredRefCode,
} from "@/lib/newsletter/signup-language"

interface NewsletterProps {
  locale?: LanguageCode
}

export function Newsletter({ locale = 'de' }: NewsletterProps) {
  const [email, setEmail] = useState("")
  const [selectedLanguage, setSelectedLanguage] = useState<string>(locale)
  const userPickedLangRef = useRef(false)
  const [status, setStatus] = useState<SubscribeStatus>('idle')
  const [message, setMessage] = useState("")
  const languageOptions = getSignupLanguageOptions(locale)

  useEffect(() => {
    if (!userPickedLangRef.current) {
      setSelectedLanguage(locale)
    }
  }, [locale])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!email) return

    setStatus('loading')
    setMessage("")

    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, language: selectedLanguage, ref: getStoredRefCode() }),
      })

      const data = await res.json()

      if (res.ok) {
        setStatus('success')
        setMessage(data.message || 'Confirmation email sent!')
      } else {
        setStatus('error')
        setMessage(data.error || 'An error occurred')
      }
    } catch {
      setStatus('error')
      setMessage('Network error. Please try again.')
    }
  }

  return (
    <>
      <section className="mt-8">
      <div className="mx-auto max-w-2xl bg-cyan-vivid p-8 rounded-lg">
        {/* Keine eigene Schriftfarbe: .bg-cyan-vivid bestimmt sie und dreht im
            Dunkelmodus mit (Variante C). Ein festes text-black stand hier
            schwarz auf fast schwarzem Grund. Die Abstufung des Absatzes laeuft
            deshalb ueber opacity statt ueber einen zweiten Farbwert. */}
        <h2 className="font-mono text-2xl font-bold md:text-lg">Subscribe free. Unsubscribe the second it sucks.</h2>
        <p className="mt-4 opacity-75">
          High-signal news across AI, business, UX, and tech. Every morning.
        </p>

        <div className="mt-6 space-y-3">
          {/* Nach der Anmeldung tritt die Meldung an die Stelle der Sprachwahl,
              Adresse und Knopf bleiben stehen: das Formular springt nicht mehr
              weg, und man sieht noch, wohin die Mail geht. */}
          <div className="grid items-center">
            <div
              className={`[grid-area:1/1] flex flex-wrap items-center gap-1.5 transition-[opacity,visibility] duration-200 ${status === 'success' ? 'invisible opacity-0' : ''}`}
              role="group"
              aria-label="Newsletter language"
            >
              {languageOptions.map((opt) => {
                const isSelected = selectedLanguage === opt.code
                return (
                  <button
                    key={opt.code}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      userPickedLangRef.current = true
                      setSelectedLanguage(opt.code)
                    }}
                    className={`rounded-sm px-2.5 py-1 text-xs font-medium border transition-colors ${
                      isSelected
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background/80 text-foreground border-border hover:bg-background'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
            <p
              role="status"
              className={`[grid-area:1/1] self-center -my-2 text-sm leading-snug transition-opacity duration-200 ${status === 'success' ? '' : 'opacity-0 pointer-events-none'}`}
            >
              {status === 'success' && message}
            </p>
          </div>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="your@email.com"
              required
              disabled={status === 'loading' || status === 'success'}
              className="flex-1 rounded-sm border border-border bg-background px-4 py-3 text-sm focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
            />
            <SubscribeButton
              status={status}
              className="rounded-sm bg-primary px-6 py-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            />
          </form>
        </div>

        {status === 'error' && message && (
          <div className="mt-3 flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <p>{message}</p>
          </div>
        )}
      </div>
      </section>
    </>
  )
}
