import { Award, BookOpen, FlaskConical, GraduationCap, Laptop, PlayCircle } from "lucide-react";

/* ==================================================================== *
 * The learning globe.
 *
 * A real sphere rather than a flat disc: dots are placed at spherical
 * coordinates inside a `preserve-3d` container that rotates on its Y
 * axis, so the field wraps and the silhouette reads as a globe. Pure
 * CSS — one animated transform on the parent, every dot a static
 * transform, nothing per-frame in JS.
 *
 * Educational marks orbit it on two counter-turning rings, each mark
 * counter-rotating so it never tips over. They are what says the subject
 * is learning rather than networking or shipping.
 * ==================================================================== */

const RADIUS = 150;

/** Latitudes, evenly spaced, poles left open so the sphere has a horizon. */
const LATITUDES = [-72, -58, -44, -30, -16, 0, 16, 30, 44, 58, 72];

/** Dots per latitude, thinned by cos so density stays even toward the poles. */
const ringCount = (lat: number) => Math.max(4, Math.round(26 * Math.cos((lat * Math.PI) / 180)));

function dots() {
  const out: { lat: number; lon: number; key: string; dim: boolean }[] = [];
  for (const lat of LATITUDES) {
    const n = ringCount(lat);
    for (let i = 0; i < n; i++) {
      const lon = (i * 360) / n;
      out.push({
        lat,
        lon,
        key: `${lat}-${i}`,
        // Every third dot is quieter, which stops the grid reading as graph
        // paper and gives the surface some texture.
        dim: (i + LATITUDES.indexOf(lat)) % 3 === 0,
      });
    }
  }
  return out;
}

const DOTS = dots();

const ORBIT_A = [
  { icon: BookOpen, tone: "bg-brand text-onbrand", angle: 0 },
  { icon: Laptop, tone: "bg-accent-vivid text-on-accent", angle: 120 },
  { icon: GraduationCap, tone: "bg-highlight text-highlight-ink", angle: 240 },
] as const;

const ORBIT_B = [
  { icon: PlayCircle, tone: "bg-highlight text-highlight-ink", angle: 60 },
  { icon: FlaskConical, tone: "bg-brand text-onbrand", angle: 190 },
  { icon: Award, tone: "bg-accent-vivid text-on-accent", angle: 300 },
] as const;

function Orbit({
  marks,
  radius,
  seconds,
  reverse,
}: {
  marks: typeof ORBIT_A | typeof ORBIT_B;
  /** Percent of the container's width, measured from the centre. Fixed pixel
   *  radii pushed the outer marks past the panel edge on narrow viewports. */
  radius: number;
  seconds: number;
  reverse?: boolean;
}) {
  const spin = `spin ${seconds}s linear infinite${reverse ? " reverse" : ""}`;
  return (
    <>
      {/* The path the marks travel, drawn faintly so the orbit is legible
          even at the moment a mark is behind the globe. */}
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          width: `${radius * 2}%`,
          height: `${radius * 2}%`,
          boxShadow: "0 0 0 1px color-mix(in oklab, var(--rule-firm) 55%, transparent)",
        }}
      />
      <div
        className="absolute inset-0"
        style={{ animation: spin, transformOrigin: "50% 50%" }}
        aria-hidden
      >
        {marks.map(({ icon: Icon, tone, angle }, i) => {
          const a = (angle * Math.PI) / 180;
          return (
            <div
              key={i}
              className="absolute h-0 w-0"
              style={{
                left: `calc(50% + ${(Math.cos(a) * radius).toFixed(2)}%)`,
                top: `calc(50% + ${(Math.sin(a) * radius).toFixed(2)}%)`,
              }}
            >
              <div
                className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2"
                style={{ animation: `${spin.replace(" reverse", "")}${reverse ? "" : " reverse"}` }}
              >
                <span
                  className={`grid h-12 w-12 place-items-center rounded-2xl shadow-lg ${tone}`}
                >
                  <Icon size={21} />
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function LearningGlobe({ className }: { className?: string }) {
  return (
    <div
      className={className}
      role="img"
      aria-label="A rotating globe of learning resources"
    >
      <div className="relative aspect-square w-full">
        {/* A soft body behind the dots. Without it the field reads as flat
            dust in a still frame; the depth cue only arrives once it moves. */}
        <span
          aria-hidden
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            width: "58%",
            height: "58%",
            background:
              "radial-gradient(circle at 34% 28%, color-mix(in oklab, var(--brand) 22%, transparent) 0%, transparent 62%)",
          }}
        />

        {/* ---- The sphere -------------------------------------------- */}
        <div
          className="absolute inset-0 grid place-items-center"
          style={{ perspective: "1100px" }}
          aria-hidden
        >
          {/* Tilt lives on the wrapper: the spin animation overwrites
              `transform`, so a tilt on the same element would be lost. */}
          <div style={{ transform: "rotateX(-14deg)", transformStyle: "preserve-3d" }}>
            <div
              className="relative"
              style={{
                width: 0,
                height: 0,
                transformStyle: "preserve-3d",
                animation: "spin-y 42s linear infinite",
              }}
            >
              {DOTS.map((d) => (
                <span
                  key={d.key}
                  className="absolute block rounded-full"
                  style={{
                    width: d.dim ? 2.5 : 4,
                    height: d.dim ? 2.5 : 4,
                    marginLeft: d.dim ? -1.25 : -2,
                    marginTop: d.dim ? -1.25 : -2,
                    background: d.dim ? "var(--text-3)" : "var(--text-1)",
                    opacity: d.dim ? 0.55 : 0.9,
                    transform: `rotateY(${d.lon}deg) rotateX(${-d.lat}deg) translateZ(${RADIUS}px)`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* ---- The orbiting resources -------------------------------- */}
        <Orbit marks={ORBIT_A} radius={34} seconds={34} />
        <Orbit marks={ORBIT_B} radius={43} seconds={52} reverse />
      </div>
    </div>
  );
}
