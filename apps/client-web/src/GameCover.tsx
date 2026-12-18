/** Fallback illustration when the creator hasn't uploaded a cover. */
export function GameCover({ className }: { className: "game-hero" | "game-thumb" }) {
  return <span className={className} aria-hidden="true">
    <svg viewBox="0 0 320 180" fill="none" width="100%" height="100%" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <g opacity=".42">
        <ellipse cx="160" cy="90" rx="110" ry="42" transform="rotate(-16 160 90)" />
        <circle cx="160" cy="90" r="69" strokeDasharray="2 6" />
        <path d="M66 50h10m-5-5v10m149 75h8m-4-4v8m22-48h12m-6-6v12" />
      </g>
      <g strokeWidth="3" transform="rotate(-10 160 90)">
        <path d="M128 62c-13 0-19 12-23 30l-4 21c-3 19 14 23 23 12l15-18h42l15 18c9 11 26 7 23-12l-4-21c-4-18-10-30-23-30Z" fill="var(--z-header)" />
        <path d="M128 57c-13 0-19 12-23 30l-4 21c-3 19 14 23 23 12l15-18h42l15 18c9 11 26 7 23-12l-4-21c-4-18-10-30-23-30Z" fill="var(--z-panel)" />
        <path d="M122 81h18m-9-9v18" strokeWidth="6" />
        <path d="M156 90h8" />
        <circle cx="185" cy="85" r="4" fill="currentColor" />
        <circle cx="198" cy="75" r="4" fill="var(--z-text)" stroke="var(--z-text)" />
      </g>
      <path d="M227 28c0 7 3 10 10 10-7 0-10 3-10 10 0-7-3-10-10-10 7 0 10-3 10-10Z" fill="var(--z-text)" stroke="none" />
    </svg>
  </span>;
}
