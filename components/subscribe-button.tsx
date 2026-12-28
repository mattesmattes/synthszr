import { Loader2 } from 'lucide-react'

export type SubscribeStatus = 'idle' | 'loading' | 'success' | 'error'

/**
 * Anmelde-Knopf, der selbst zeigt, was passiert: Text → Kreis → Haken.
 *
 * Alle drei Zustände liegen in derselben Grid-Zelle. Der Knopf behält so seine
 * Breite, das Formular drumherum bleibt stehen. Bewusst kein Fortschritt in
 * Prozent: die Anmeldung meldet keinen, jede Zahl wäre erfunden.
 */
export function SubscribeButton({ status, className }: { status: SubscribeStatus; className: string }) {
  // Nach einem Fehler ist der Knopf wieder bereit.
  const shown = status === 'error' ? 'idle' : status

  const layer = (name: typeof shown) =>
    `[grid-area:1/1] flex items-center transition-[opacity,scale,filter,visibility] duration-200 ease-snap motion-reduce:scale-100 motion-reduce:blur-none ${
      shown === name ? '' : 'invisible scale-90 opacity-0 blur-[2px]'
    }`

  return (
    <button
      type="submit"
      disabled={shown !== 'idle'}
      className={`grid place-items-center transition-[background-color,scale] duration-150 ease-snap active:scale-[0.97] motion-reduce:active:scale-100 ${className}`}
    >
      <span className={layer('idle')}>Subscribe</span>
      <span className={layer('loading')}>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        <span className="sr-only">Sending...</span>
      </span>
      <span className={layer('success')}>
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path
            d="M5 12.5l4.5 4.5L19 7.5"
            pathLength={1}
            className={`transition-[stroke-dashoffset] delay-75 duration-300 ease-snap [stroke-dasharray:1] motion-reduce:transition-none ${
              shown === 'success' ? '[stroke-dashoffset:0]' : '[stroke-dashoffset:1]'
            }`}
          />
        </svg>
        <span className="sr-only">Done</span>
      </span>
    </button>
  )
}
