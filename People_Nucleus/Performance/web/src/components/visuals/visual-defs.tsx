/**
 * Gradients shared by every ring and connector on the page, defined once in
 * the root layout and referenced as url(#jw-arc). Not display:none: some
 * browsers drop gradients defined inside a hidden SVG.
 */
export function VisualDefs() {
  return (
    <svg
      aria-hidden
      width="0"
      height="0"
      className="pointer-events-none absolute size-0 overflow-hidden"
      focusable="false"
    >
      <defs>
        <linearGradient id="jw-arc" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--arc-from)" }} />
          <stop offset="45%" style={{ stopColor: "var(--brand)" }} />
          <stop offset="100%" style={{ stopColor: "var(--arc-to)" }} />
        </linearGradient>
      </defs>
    </svg>
  );
}
