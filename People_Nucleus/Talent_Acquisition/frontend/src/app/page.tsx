import Link from "next/link";

/**
 * Landing page: deep plum sky, a lit top-right ribbon, a soft left wave and the
 * glowing horizon Alex peeks over, with the headline on the ground below.
 *
 * The whole scene (background, Alex and the horizon) is ONE SVG with a fixed
 * 1440×900 coordinate system and preserveAspectRatio="slice", so Alex stays
 * exactly on the crest at every screen size; only the header and headline are
 * HTML on top.
 *
 * Motion: the three light lines slowly breathe (SMIL path morphs, each wave on
 * its own period so they never sync up; the horizon keeps its centre fixed so
 * Alex stays on it), Alex bobs, and the headline's second line rotates through
 * four endings. CSS motion stops under prefers-reduced-motion.
 */

// Each wave: its two shapes (same commands, so they can morph) and a period.
const HORIZON = {
  a: "M-20,566 C280,548 520,536 720,532 C960,527 1170,420 1470,290",
  b: "M-20,580 C280,558 520,540 720,532 C960,524 1190,446 1470,322",
  dur: "11s",
};
const RIBBON = {
  a: "M1080,-20 C1110,140 1260,250 1470,300",
  b: "M1048,-20 C1092,166 1250,286 1470,338",
  dur: "13s",
};
const LEFT = {
  a: "M-20,350 C200,372 430,455 650,528",
  b: "M-20,376 C214,392 440,462 650,528",
  dur: "9s",
};

const ENDINGS = ["stronger.", "better.", "keep growing.", "go further."];
const WORD_SECONDS = 3;

/** A path that slowly morphs between two shapes and back, forever. */
function Wave({ shape, tail = "", ...props }: { shape: { a: string; b: string; dur: string }; tail?: string } & React.SVGProps<SVGPathElement>) {
  const a = shape.a + tail;
  const b = shape.b + tail;
  return (
    <path d={a} {...props}>
      <animate attributeName="d" values={`${a};${b};${a}`} dur={shape.dur} repeatCount="indefinite"
        calcMode="spline" keyTimes="0;0.5;1" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" />
    </path>
  );
}

export default function LandingPage() {
  const cycle = ENDINGS.length * WORD_SECONDS;
  return (
    <main className="relative h-[100svh] overflow-hidden text-white" style={{ background: "#16030f" }}>
      <style>{`
        .lp-peek { animation: lpPeek 3.2s ease-in-out infinite; transform-box: fill-box; transform-origin: center bottom; }
        @keyframes lpPeek { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-12px); } }
        .lp-word { grid-area: 1 / 1; justify-self: center; text-align: center; opacity: 0;
                   animation: lpWord ${cycle}s ease-in-out infinite both; }
        @keyframes lpWord {
          0%   { opacity: 0; transform: translateY(0.3em); }
          4%   { opacity: 1; transform: translateY(0); }
          23%  { opacity: 1; transform: translateY(0); }
          27%  { opacity: 0; transform: translateY(-0.3em); }
          100% { opacity: 0; transform: translateY(-0.3em); }
        }
        @media (prefers-reduced-motion: reduce) {
          .lp-peek, .lp-word { animation: none; }
          .lp-word:first-child { opacity: 1; }
        }
      `}</style>

      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full"
        viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
        <defs>
          <radialGradient id="lp-sky" cx="50%" cy="38%" r="75%">
            <stop offset="0%" stopColor="#3a0a33" />
            <stop offset="55%" stopColor="#22051d" />
            <stop offset="100%" stopColor="#120210" />
          </radialGradient>
          <radialGradient id="lp-halo" cx="720" cy="470" r="330" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff3fa4" stopOpacity="0.75" />
            <stop offset="40%" stopColor="#d81b8a" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#d81b8a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lp-cornerTR" cx="1440" cy="0" r="620" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#b5398f" stopOpacity="0.85" />
            <stop offset="60%" stopColor="#6b1f68" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#6b1f68" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lp-leftHaze" cx="0" cy="430" r="520" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7a2c86" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#7a2c86" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lp-cornerBL" cx="0" cy="900" r="420" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff2f9c" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#ff2f9c" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lp-cornerBR" cx="1440" cy="900" r="480" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff2f9c" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#ff2f9c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="lp-ground" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3e0b38" />
            <stop offset="45%" stopColor="#2a0726" />
            <stop offset="100%" stopColor="#150312" />
          </linearGradient>
          <linearGradient id="lp-rim" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#c2307f" stopOpacity="0.25" />
            <stop offset="42%" stopColor="#ff5cb3" stopOpacity="1" />
            <stop offset="58%" stopColor="#ff5cb3" stopOpacity="1" />
            <stop offset="100%" stopColor="#ff3fa4" stopOpacity="0.85" />
          </linearGradient>
          <linearGradient id="lp-trRim" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ff79c4" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#ff3fa4" stopOpacity="0.5" />
          </linearGradient>
          <linearGradient id="lp-leftLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#e9a6e4" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#ff7cc4" stopOpacity="0.15" />
          </linearGradient>
          <filter id="lp-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <filter id="lp-soft" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="28" />
          </filter>
        </defs>

        {/* sky */}
        <rect width="1440" height="900" fill="url(#lp-sky)" />
        <rect width="1440" height="900" fill="url(#lp-leftHaze)" />

        {/* top-right sweeping ribbon: lit corner, bright rim, dark band inside */}
        <Wave shape={RIBBON} tail=" L1470,-20 Z" fill="url(#lp-cornerTR)" />
        <path d="M960,-20 C1000,190 1180,320 1470,380" stroke="#0d010b" strokeOpacity="0.55" strokeWidth="120" filter="url(#lp-soft)" />
        <Wave shape={RIBBON} stroke="url(#lp-trRim)" strokeWidth="10" filter="url(#lp-glow)" opacity="0.8" />
        <Wave shape={RIBBON} stroke="url(#lp-trRim)" strokeWidth="2.2" />

        {/* soft glow behind Alex */}
        <rect width="1440" height="900" fill="url(#lp-halo)" />

        {/* left wave, behind the main horizon */}
        <Wave shape={LEFT} tail=" L650,900 L-20,900 Z" fill="#4a1550" opacity="0.55" />
        <Wave shape={LEFT} stroke="url(#lp-leftLine)" strokeWidth="6" filter="url(#lp-glow)" opacity="0.6" />
        <Wave shape={LEFT} stroke="url(#lp-leftLine)" strokeWidth="1.6" />

        {/* Alex, peeking over the crest (the ground below hides his body) */}
        <g className="lp-peek">
          <image href="/alex.png" x="570" y="338" width="300" height="240" />
        </g>

        {/* main horizon: ground + glowing rim (its centre stays put under Alex) */}
        <Wave shape={HORIZON} tail=" L1470,920 L-20,920 Z" fill="url(#lp-ground)" />
        <Wave shape={HORIZON} stroke="url(#lp-rim)" strokeWidth="16" filter="url(#lp-glow)" opacity="0.75" />
        <Wave shape={HORIZON} stroke="url(#lp-rim)" strokeWidth="2.6" />

        {/* warm corners at the bottom */}
        <rect width="1440" height="900" fill="url(#lp-cornerBL)" />
        <rect width="1440" height="900" fill="url(#lp-cornerBR)" />
      </svg>

      {/* ── Top bar ─────────────────────────────────────────────────────── */}
      <header className="relative z-10 flex items-center justify-between gap-4 px-4 py-5 sm:px-10">
        <div className="flex min-w-0 items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/jazzworld_logo.jpeg" alt="JazzWorld" className="h-10 w-10 shrink-0 rounded-full object-cover"
            style={{ boxShadow: "0 2px 14px -2px rgba(0,0,0,0.55)" }} />
          <span className="flex min-w-0 flex-col leading-none">
            <span className="truncate text-[19px] font-extrabold tracking-tight sm:text-[20px]">People Nucleus</span>
            <span className="mt-1 text-[12px] text-white/70">By JazzWorld</span>
          </span>
        </div>
        <Link href="/login"
          className="shrink-0 rounded-full border-[1.5px] border-white/55 px-[18px] py-2 text-[15px] font-semibold text-white transition-colors hover:bg-white/10">
          Sign in →
        </Link>
      </header>

      {/* ── Headline, on the ground below the horizon; line 2 rotates ───── */}
      <h1 className="absolute inset-x-0 bottom-[11vh] z-10 px-6 text-center font-extrabold leading-[1.06] tracking-[-0.025em]"
        style={{ fontSize: "clamp(1.9rem, 5.2vw, 5rem)" }}>
        <span className="sr-only">People make JazzWorld {ENDINGS[0]}</span>
        <span aria-hidden>
          People make<br />
          <span className="inline-grid">
            {ENDINGS.map((ending, i) => (
              <span key={ending} className="lp-word" style={{ animationDelay: `${i * WORD_SECONDS}s` }}>
                <span style={{ color: "#FF3FA4" }}>JazzWorld</span> {ending}
              </span>
            ))}
          </span>
        </span>
      </h1>
    </main>
  );
}
