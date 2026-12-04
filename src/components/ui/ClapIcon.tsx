/**
 * The Log in symbol (user, 2026-12-04: a clapperboard, in place of the scissors): a clapper with its striped arm
 * open. When its button is pointed at, the arm claps shut with a little bounce and a "clap" flashes at its tip
 * (styles: globals.css, "Log in clap"). Used by the landing bar's Log in and the Plans page's (wide screens).
 */
export function ClapIcon({ className }: { className?: string }) {
  return (
    <svg
      className={`clap${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      {/* the arm: open at rest (the inner turn); the outer group is what claps it shut */}
      <g className="clap-arm">
        <g transform="rotate(-26 3 11)">
          <path d="M3 7.2h18V11H3z" />
          <path d="M8.5 7.2 6.6 11M13.5 7.2 11.6 11M18.5 7.2 16.6 11" />
        </g>
      </g>
      <g className="clap-pop" opacity="0">
        <path d="M21.2 5.6 22.6 4.4M19.4 4.4l.5-1.7M22.5 8.1l1.3.1" />
      </g>
    </svg>
  )
}
