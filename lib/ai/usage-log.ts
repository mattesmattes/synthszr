import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { computeCostUsd, extractUsage } from '@/lib/ai/usage-cost'

/**
 * Token- und Kostenprotokoll je Modellaufruf.
 *
 * WARUM (Betreiber-Frage 2026-09-20): Die Anthropic-Rechnung zeigt nur Kosten
 * je Modell und Tag. Welcher Job dahinter steckt — Ghostwriter, Glossar,
 * Podcast — liess sich nur schaetzen, weil jede Antwort ihr `usage`-Objekt
 * ungenutzt verwarf. Mit dieser Zeile je Aufruf ist die Frage eine Abfrage.
 *
 * FAIL-OPEN: Das Protokoll haengt an JEDEM Anthropic-Aufruf der Anwendung.
 * Weder ein DB-Fehler noch eine fehlende Tabelle darf einen Modellaufruf
 * scheitern lassen — im Zweifel fehlt eine Zeile in der Buchhaltung, nicht ein
 * Abschnitt im Artikel.
 */
export async function logLlmUsage(
  useCase: string,
  model: string,
  rawUsage: unknown,
  meta?: Record<string, unknown>,
): Promise<void> {
  const tokens = extractUsage(rawUsage)
  if (!tokens) return
  try {
    const { error } = await createAdminClient().from('llm_usage').insert({
      use_case: useCase,
      model,
      input_tokens: tokens.inputTokens,
      output_tokens: tokens.outputTokens,
      cache_write_tokens: tokens.cacheWriteTokens,
      cache_read_tokens: tokens.cacheReadTokens,
      cost_usd: computeCostUsd(model, tokens),
      meta: meta ?? null,
    })
    if (error) console.warn('[LlmUsage] Protokoll nicht geschrieben:', error.message)
  } catch (err) {
    console.warn('[LlmUsage] Protokoll nicht geschrieben:', err instanceof Error ? err.message : err)
  }
}

/**
 * Stoesst logLlmUsage an, ohne die Antwort zu verzoegern.
 *
 * `void logLlmUsage(...)` allein reicht auf Vercel NICHT: sobald der
 * umgebende Request-Handler zurueckkehrt, kann die Function-Instanz
 * einfrieren, bevor der Supabase-Insert (Netzwerk-Roundtrip) fertig ist —
 * die Anthropic-Kosten sind angefallen, die Buchungszeile fehlt trotzdem
 * (Befund 2026-09-22: Log-Summe lag ~33% unter der Anthropic-Rechnung,
 * am staerksten bei den Job-Kinds mit minimaler Nacharbeit nach dem letzten
 * Modellaufruf wie glossary_readability_qa/glossary_product_assignment).
 * `after()` haelt die Instanz bis zum Abschluss am Leben, ohne die an den
 * Aufrufer zurueckgegebene Antwort zu blockieren.
 *
 * `after()` wirft synchron, wenn es ausserhalb eines Request-Scopes laeuft
 * (z.B. ein Skript unter scripts/, das lib-Code direkt importiert) — dann
 * bleibt das alte Fire-and-forget als Fallback, statt den Aufruf scheitern
 * zu lassen.
 */
/** Scripts ausserhalb eines Request-Scopes haben kein after() — ihre Inserts
 *  liefen bisher fire-and-forget und gingen vor process.exit verloren
 *  (s. flushUsageLog unten). Hier gesammelt, damit ein Skript darauf warten kann. */
const pending = new Set<Promise<void>>()

function scheduleUsageLog(useCase: string, model: string, rawUsage: unknown, meta?: Record<string, unknown>): void {
  try {
    after(() => logLlmUsage(useCase, model, rawUsage, meta))
  } catch {
    const p: Promise<void> = logLlmUsage(useCase, model, rawUsage, meta).finally(() => { pending.delete(p) })
    pending.add(p)
  }
}

/**
 * Normalizes and schedules non-Anthropic token usage (e.g. Google GenAI or OpenAI)
 * through the same fail-open after() pipeline into `llm_usage`.
 */
export function scheduleProviderUsage(
  useCase: string,
  model: string,
  tokens: { inputTokens?: number | null; outputTokens?: number | null } | null | undefined,
  meta?: Record<string, unknown>,
): void {
  if (!tokens) return
  const inputTokens = typeof tokens.inputTokens === 'number' && Number.isFinite(tokens.inputTokens) ? tokens.inputTokens : 0
  const outputTokens = typeof tokens.outputTokens === 'number' && Number.isFinite(tokens.outputTokens) ? tokens.outputTokens : 0
  if (inputTokens === 0 && outputTokens === 0) return
  scheduleUsageLog(useCase, model, { input_tokens: inputTokens, output_tokens: outputTokens }, meta)
}

export function scheduleGoogleUsage(
  useCase: string,
  model: string,
  usageMetadata: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | null | undefined,
  meta?: Record<string, unknown>,
): void {
  if (!usageMetadata) return
  const inputTokens = usageMetadata.promptTokenCount ?? 0
  const outputTokens = (usageMetadata.candidatesTokenCount ?? 0) + (usageMetadata.thoughtsTokenCount ?? 0)
  scheduleProviderUsage(useCase, model, { inputTokens, outputTokens }, meta)
}

export function scheduleOpenAIUsage(
  useCase: string,
  model: string,
  usage: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number } | null | undefined,
  meta?: Record<string, unknown>,
): void {
  if (!usage) return
  const inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? 0
  const outputTokens = usage.completion_tokens ?? usage.output_tokens ?? 0
  scheduleProviderUsage(useCase, model, { inputTokens, outputTokens }, meta)
}

/** Minimalform des Anthropic-Clients, die hier gebraucht wird. */
interface MessagesClient {
  messages: {
    create: (...args: never[]) => Promise<unknown>
    stream?: (...args: never[]) => unknown
  }
}

/**
 * Legt das Protokoll um einen Anthropic-Client: `messages.create` schreibt das
 * `usage` der Antwort mit, `messages.stream` haengt sich an `finalMessage`.
 *
 * Am Client statt an jeder Aufrufstelle, damit ein neuer Aufruf im selben
 * Modul automatisch mitzaehlt — vergessene Aufrufe sind sonst die Regel.
 */
export function withUsageLogging<T extends MessagesClient>(
  client: T,
  useCase: string,
  meta?: Record<string, unknown>,
): T {
  const modelOf = (params: unknown, response: unknown): string =>
    (params as { model?: string })?.model ?? (response as { model?: string })?.model ?? 'unbekannt'

  const messages = new Proxy(client.messages, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (prop === 'create' && typeof value === 'function') {
        return async (params: unknown, ...rest: never[]) => {
          const response = await (value as (...a: unknown[]) => Promise<unknown>).call(target, params, ...rest)
          scheduleUsageLog(useCase, modelOf(params, response), (response as { usage?: unknown })?.usage, meta)
          return response
        }
      }
      if (prop === 'stream' && typeof value === 'function') {
        return (params: unknown, ...rest: never[]) => {
          const stream = (value as (...a: unknown[]) => unknown).call(target, params, ...rest)
          const on = (stream as { on?: (e: string, cb: (m: unknown) => void) => unknown })?.on
          // Nur mitschreiben, wenn der Stream das Event kennt; sonst bleibt der
          // Aufruf unprotokolliert statt zu scheitern.
          if (typeof on === 'function') {
            try {
              on.call(stream, 'finalMessage', (message: unknown) => {
                scheduleUsageLog(useCase, modelOf(params, message), (message as { usage?: unknown })?.usage, meta)
              })
            } catch { /* s.o. — fail-open */ }
          }
          return stream
        }
      }
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })

  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'messages') return messages
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
}

/** Scripts warten hiermit vor process.exit auf offene Kosten-Inserts (BEFUND 2026-10-14: fire-and-forget verliert sie sonst). */
export async function flushUsageLog(): Promise<void> { await Promise.allSettled([...pending]) }
