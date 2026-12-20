import clsx from "clsx";

/* ==================================================================== *
 * The objects that float under the headline.
 *
 * They are the platform's own vocabulary rather than generic 3D props:
 * the ladder, the proficiency ring, the role target, the completion
 * mark. Each sits on an isometric tile so the group reads as a scene
 * with depth, and each keeps bobbing after it lands.
 * ==================================================================== */

function Tile({
  children,
  className,
  delay,
  bobDelay,
  dur,
  tilt,
}: {
  children: React.ReactNode;
  className?: string;
  delay: number;
  bobDelay: number;
  dur: number;
  tilt: string;
}) {
  return (
    <div className={clsx("absolute", className)} aria-hidden>
      <div className="float-in" style={{ ["--d" as string]: `calc(var(--intro-end) + ${delay}ms)` }}>
        <div
          className="bob"
          style={{
            ["--d" as string]: `${bobDelay}ms`,
            ["--dur" as string]: `${dur}s`,
            ["--tilt" as string]: tilt,
          }}
        >
          <div className="relative grid place-items-center">
            {/* The isometric plate the object rests on. */}
            <span
              className="absolute top-[38%] block rounded-[22%] bg-surface shadow-[0_18px_40px_-18px_rgb(13_13_20/0.28)]"
              style={{
                width: "clamp(84px, 9vw, 128px)",
                height: "clamp(84px, 9vw, 128px)",
                transform: "rotateX(58deg) rotateZ(45deg)",
              }}
            />
            <div className="relative">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The signature mark, drawn large and in the action colour. */
function LadderMark() {
  return (
    <svg width="72" height="60" viewBox="0 0 72 60" fill="none" className="drop-shadow-sm">
      {[0.4, 0.55, 0.7, 0.85, 1].map((h, i) => (
        <rect
          key={i}
          x={i * 14.4 + 1}
          y={60 - h * 54}
          width="11"
          height={h * 54}
          rx="3"
          fill={i < 3 ? "var(--brand)" : i === 3 ? "var(--rung-todo)" : "var(--brand-line)"}
        />
      ))}
    </svg>
  );
}

/** Measured against required — the ring the dashboard uses. */
function RingMark() {
  return (
    <svg width="66" height="66" viewBox="0 0 66 66" fill="none">
      <circle cx="33" cy="33" r="27" stroke="var(--accent-soft)" strokeWidth="10" />
      <circle
        cx="33"
        cy="33"
        r="27"
        stroke="var(--accent-vivid)"
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray="170"
        strokeDashoffset="58"
        transform="rotate(-90 33 33)"
      />
    </svg>
  );
}

/** The level a role expects. */
function TargetMark() {
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
      <circle cx="32" cy="32" r="27" fill="var(--highlight)" />
      <circle cx="32" cy="32" r="17" fill="var(--surface)" />
      <circle cx="32" cy="32" r="8" fill="var(--highlight-ink)" />
    </svg>
  );
}

/** Evidence arriving. */
function CheckMark() {
  return (
    <svg width="60" height="60" viewBox="0 0 60 60" fill="none">
      <rect width="60" height="60" rx="19" fill="var(--brand)" />
      <path
        d="M18 31.5 26.5 40 42 22"
        stroke="#fff"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function HeroObjects() {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 top-[42%] hidden select-none md:block"
      style={{ perspective: "1200px" }}
      aria-hidden
    >
      <Tile className="left-[4%] top-[6%]" delay={420} bobDelay={0} dur={6.5} tilt="-4deg">
        <RingMark />
      </Tile>
      <Tile className="left-[21%] top-[46%]" delay={550} bobDelay={700} dur={7.4} tilt="3deg">
        <LadderMark />
      </Tile>
      <Tile className="right-[22%] top-[52%]" delay={670} bobDelay={1400} dur={6.9} tilt="-3deg">
        <CheckMark />
      </Tile>
      <Tile className="right-[4%] top-[4%]" delay={790} bobDelay={400} dur={7.8} tilt="4deg">
        <TargetMark />
      </Tile>
    </div>
  );
}
