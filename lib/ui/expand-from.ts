interface Edges {
  top: number
  right: number
  bottom: number
  left: number
}

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max)

/**
 * clip-path, der von `panel` nur die Stelle zeigt, an der `trigger` steht.
 * Liegt der Auslöser außerhalb, bleibt ein Strich an der Kante, die ihm am
 * nächsten ist: das Fenster wächst dann von dort herein.
 */
export function expandFrom(trigger: Edges, panel: Edges): string {
  const width = panel.right - panel.left
  const height = panel.bottom - panel.top
  const top = clamp(trigger.top - panel.top, height)
  const right = clamp(panel.right - trigger.right, width)
  const bottom = clamp(panel.bottom - trigger.bottom, height)
  const left = clamp(trigger.left - panel.left, width)
  return `inset(${top}px ${right}px ${bottom}px ${left}px round 999px)`
}
