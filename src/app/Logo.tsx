/** The reel-to-wave mark. The full icon is assets/icon.svg. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="164 200 660 624" fill="url(#shine)">
      <linearGradient id="shine" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="212" y2="812">
        <stop offset="0" stopColor="var(--shine-1)" />
        <stop offset="0.48" stopColor="var(--shine-2)" />
        <stop offset="0.54" stopColor="var(--shine-3)" />
        <stop offset="1" stopColor="var(--shine-4)" />
      </linearGradient>
      <mask id="reel">
        <rect width="1024" height="1024" fill="#fff" />
        <circle cx="402.4" cy="342.9" r="51" />
        <circle cx="284" cy="512" r="51" />
        <circle cx="402.4" cy="681.1" r="51" />
        <path d="M464 467A45 45 0 0 0 464 557Z" />
      </mask>
      <path mask="url(#reel)" d="M464 212A300 300 0 0 0 464 812Z" />
      <rect x="494" y="233" width="42" height="558" rx="21" />
      <rect x="566" y="374" width="42" height="276" rx="21" />
      <rect x="638" y="290" width="42" height="444" rx="21" />
      <rect x="710" y="422" width="42" height="180" rx="21" />
      <rect x="782" y="356" width="42" height="312" rx="21" />
    </svg>
  );
}
