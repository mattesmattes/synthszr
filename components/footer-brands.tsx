/**
 * Partner-brand logo bar for the footer — matches the codecrash.ai footer,
 * where Code Crash is a switch between the book and the Circle.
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
        height: h,
        width: w,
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

/** One logo, two links: "Code Crash" leads to the book, "Circle" to the community. */
function CodeCrashLogo() {
  return (
    <span className="relative flex min-h-[44px] shrink-0 items-center text-foreground opacity-80 transition-opacity hover:opacity-100">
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
    <div className="flex flex-wrap items-center justify-center gap-x-7">
      {BRANDS.map((b) => (
        <BrandLogo key={b.name} {...b} />
      ))}
      <CodeCrashLogo />
    </div>
  )
}
