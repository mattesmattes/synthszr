/**
 * Partner-brand logo bar for the footer — matches the codecrash.ai footer,
 * where Code Crash is a switch between the book and the Circle.
 *
 * The arrangement is `.footer-brands` in app/globals.css, ported value for
 * value from codecrash.ai: one row from 560 px up, below that a 2×2 grid with
 * a hairline cross. The grid counts on exactly four direct children.
 *
 * `h`/`w` are the OPTICAL box (px), tuned per logo so the marks read as visually
 * equal weight (not mathematically equal). Each logo is rendered as a CSS mask
 * filled with currentColor, so it inherits the footer's text colour and all
 * four marks read uniformly.
 */
const BRANDS = [
  { name: 'OH-SO', href: 'https://oh-so.com', logo: '/footer/logo-oh-so.png', h: 32, w: 41 },
  { name: 'RAIDAR', href: 'https://oh-so.com/raidar', logo: '/footer/logo-raidar.svg', h: 17, w: 82 },
  { name: 'SYNTHSZR', href: 'https://www.synthszr.com', logo: '/footer/logo-synthszr.svg', h: 18, w: 80 },
]

function Mark({ logo, h, w }: { logo: string; h: number; w: number }) {
  return (
    <span
      aria-hidden
      style={{
        display: 'inline-block',
        // --mark-scale lets an ancestor shrink a mark; the optical boxes above stay as tuned
        height: `calc(${h}px * var(--mark-scale, 1))`,
        width: `calc(${w}px * var(--mark-scale, 1))`,
        backgroundColor: 'currentColor',
        WebkitMaskImage: `url(${logo})`,
        maskImage: `url(${logo})`,
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
      }}
    />
  )
}

function BrandLogo({ name, href, logo, h, w }: { name: string; href: string; logo: string; h: number; w: number }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-[44px] shrink-0 items-center justify-center px-0 sm:px-1 text-foreground opacity-80 transition-opacity hover:opacity-100"
      aria-label={name}
    >
      <Mark logo={logo} h={h} w={w} />
    </a>
  )
}

/**
 * One logo, two links: "Code Crash" leads to the book, "Circle" to the community.
 * Below 360 px a grid cell is narrower than the switch (147 px). codecrash.ai
 * trims its inner padding there and lands at 131.2 px; this one is an image,
 * so it shrinks to the same width.
 */
function CodeCrashLogo() {
  return (
    <span className="relative flex min-h-[44px] shrink-0 items-center text-foreground opacity-80 transition-opacity hover:opacity-100 [@media(max-width:359px)]:[--mark-scale:0.8925]">
      <Mark logo="/footer/logo-code-crash.svg" h={26} w={147} />
      <a
        href="https://codecrash.ai"
        target="_blank"
        rel="noopener noreferrer"
        className="absolute inset-y-0 left-0 w-[62%]"
        aria-label="Code Crash"
      />
      <a
        href="https://codecrash.ai/circle"
        target="_blank"
        rel="noopener noreferrer"
        className="absolute inset-y-0 right-0 w-[38%]"
        aria-label="Code Crash Circle"
      />
    </span>
  )
}

export function FooterBrands() {
  return (
    <div className="footer-brands">
      {BRANDS.map((b) => (
        <BrandLogo key={b.name} {...b} />
      ))}
      <CodeCrashLogo />
    </div>
  )
}
