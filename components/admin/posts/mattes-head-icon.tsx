export function MattesHeadIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Hair: tall swept-back wavy quiff inspired by cc-box-mattes.png */}
      <path
        d="M9.6 10.7C9.1 8.8 9.2 6.6 10.2 5.0C11.3 3.2 13.6 1.8 16.4 1.8C18.2 1.8 19.8 2.4 20.9 3.4C21.8 4.2 22.8 5.2 23.1 6.7C23.5 6.8 23.8 6.8 24.0 6.7C23.4 7.4 22.9 8.2 22.6 9.5C22.5 9.9 22.5 10.3 22.4 10.7C22.0 8.5 21.0 7.1 19.6 6.3C18.6 5.7 17.5 5.4 16.3 5.5C15.1 5.6 13.9 6.0 12.8 6.0C11.2 6.0 10.2 7.6 9.9 10.7H9.6Z"
        fill="currentColor"
      />
      {/* Sideburn / hair crest accents */}
      <path
        d="M12.0 4.3C13.6 3.0 15.8 2.7 17.6 3.4"
        stroke="currentColor"
        strokeWidth="0.6"
        strokeLinecap="round"
        className="stroke-background"
        opacity="0.7"
      />
      <path
        d="M19.0 4.3C20.2 4.7 21.2 5.5 21.8 6.6"
        stroke="currentColor"
        strokeWidth="0.55"
        strokeLinecap="round"
        className="stroke-background"
        opacity="0.65"
      />

      {/* Ears */}
      <path
        d="M9.6 11.2C8.9 11.3 8.6 12.0 8.8 12.9C9.0 13.6 9.3 14.0 9.8 14.0"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <path
        d="M22.4 11.2C23.1 11.3 23.4 12.0 23.2 12.9C23.0 13.6 22.7 14.0 22.2 14.0"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinecap="round"
      />

      {/* Slimmer, editorial jawline */}
      <path
        d="M9.8 10.1C9.7 13.1 10.2 15.9 11.6 17.8C12.7 19.3 14.2 20.1 16.0 20.1C17.8 20.1 19.3 19.3 20.4 17.8C21.8 15.9 22.3 13.1 22.2 10.1"
        stroke="currentColor"
        strokeWidth="1.0"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Eyebrows (subtle, slight asymmetry for character) */}
      <path
        d="M11.6 9.3C12.4 8.9 13.5 8.9 14.3 9.2"
        stroke="currentColor"
        strokeWidth="0.7"
        strokeLinecap="round"
      />
      <path
        d="M17.7 9.15C18.5 8.85 19.6 8.85 20.4 9.25"
        stroke="currentColor"
        strokeWidth="0.7"
        strokeLinecap="round"
      />

      {/* Sleek thin round wire eyeglasses */}
      <circle cx="13.0" cy="11.8" r="2.25" stroke="currentColor" strokeWidth="0.78" />
      <circle cx="19.0" cy="11.8" r="2.25" stroke="currentColor" strokeWidth="0.78" />
      <path
        d="M15.25 11.5C15.65 11.15 16.35 11.15 16.75 11.5"
        stroke="currentColor"
        strokeWidth="0.75"
        strokeLinecap="round"
      />
      <path d="M10.75 11.45L9.75 11.2" stroke="currentColor" strokeWidth="0.72" strokeLinecap="round" />
      <path d="M21.25 11.45L22.25 11.2" stroke="currentColor" strokeWidth="0.72" strokeLinecap="round" />

      {/* Eyes */}
      <circle cx="13.05" cy="11.85" r="0.62" fill="currentColor" />
      <circle cx="18.95" cy="11.85" r="0.62" fill="currentColor" />

      {/* Minimal nose & wry dry smile */}
      <path
        d="M16.0 13.1L15.6 15.0C15.9 15.2 16.3 15.2 16.55 15.05"
        stroke="currentColor"
        strokeWidth="0.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 16.85C14.85 17.55 17.15 17.4 18.7 16.4"
        stroke="currentColor"
        strokeWidth="0.85"
        strokeLinecap="round"
      />

      {/* Crisp bold MS badge */}
      <rect x="5" y="21.6" width="22" height="9.0" rx="2.4" fill="currentColor" />
      <text
        x="16"
        y="28.55"
        textAnchor="middle"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        fontSize="7.4"
        fontWeight="900"
        letterSpacing="0.8"
        className="fill-background"
      >
        MS
      </text>
    </svg>
  )
}
