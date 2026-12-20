// A large, slow-revolving Nucleus atom behind the auth card — the brand mark
// as living background. Three orbits with electrons (the agents) travelling the
// rings, a breathing core, expanding ripples. Pure SVG/SMIL, so it renders in a
// Server Component with no JS and no dependencies.
export function AuthOrbit() {
  return (
    <div
      aria-hidden
      className="auth-orbit pointer-events-none fixed inset-0 -z-[5] grid place-items-center overflow-hidden"
    >
      <svg width="880" height="880" viewBox="0 0 200 200" className="max-w-[135vw] opacity-60">
        <defs>
          <linearGradient id="ao-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#5A024E" />
            <stop offset="0.55" stopColor="#880939" />
            <stop offset="1" stopColor="#C2364A" />
          </linearGradient>
          <filter id="ao-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="1.6" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <radialGradient id="ao-core" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#C2364A" stopOpacity="0.5" />
            <stop offset="1" stopColor="#C2364A" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* expanding ripple rings */}
        <circle cx="100" cy="100" r="50" fill="none" stroke="url(#ao-g)" strokeWidth="0.5" strokeOpacity="0.3">
          <animate attributeName="r" values="42;74;42" dur="7.5s" repeatCount="indefinite" />
          <animate attributeName="stroke-opacity" values="0.3;0;0.3" dur="7.5s" repeatCount="indefinite" />
        </circle>
        <circle cx="100" cy="100" r="50" fill="none" stroke="url(#ao-g)" strokeWidth="0.5" strokeOpacity="0.3">
          <animate attributeName="r" values="42;74;42" dur="7.5s" begin="-3.75s" repeatCount="indefinite" />
          <animate attributeName="stroke-opacity" values="0.3;0;0.3" dur="7.5s" begin="-3.75s" repeatCount="indefinite" />
        </circle>

        {/* rotating orbit set with electrons (the agents) */}
        <g opacity="0.8">
          <animateTransform attributeName="transform" type="rotate" from="0 100 100" to="360 100 100" dur="68s" repeatCount="indefinite" />
          {[0, 60, 120].map((deg, i) => (
            <g key={deg} transform={`rotate(${deg} 100 100)`}>
              <path id={`ao-orb${i}`} d="M8,100 a92,32 0 1,0 184,0 a92,32 0 1,0 -184,0"
                fill="none" stroke="url(#ao-g)" strokeWidth="0.6" strokeOpacity="0.5" />
              <circle r="2.2" fill="url(#ao-g)" filter="url(#ao-glow)">
                <animateMotion dur={`${9 + i * 2}s`} begin={`${-i * 1.5}s`} repeatCount="indefinite">
                  <mpath href={`#ao-orb${i}`} />
                </animateMotion>
              </circle>
            </g>
          ))}
        </g>

        {/* breathing core */}
        <circle cx="100" cy="100" r="26" fill="url(#ao-core)">
          <animate attributeName="r" values="24;31;24" dur="5s" repeatCount="indefinite" />
        </circle>
        <circle cx="100" cy="100" r="4.5" fill="url(#ao-g)" filter="url(#ao-glow)">
          <animate attributeName="r" values="4;5.6;4" dur="3s" repeatCount="indefinite" />
        </circle>
      </svg>
    </div>
  );
}
