/** Systemeinstellung „Bewegung reduzieren“. Nur im Browser aufrufen. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Für scrollIntoView: die Stylesheet-Regel greift bei Aufrufen aus JS nicht. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}
