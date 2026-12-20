import type { LucideIcon } from "lucide-react";

/* ==================================================================== *
 * The five-point star.
 *
 * Five propositions, so a five-pointed star is the honest shape rather
 * than a decorative one — nothing had to be padded or dropped to fit it.
 *
 * The whole constellation orbits, and each label counter-orbits at the
 * same rate, so the nodes travel while the words stay upright and
 * readable. Energy runs along the star's own edges as a dash offset.
 * ==================================================================== */

export interface StarPoint {
  icon: LucideIcon;
  title: string;
  tone: "brand" | "accent" | "highlight";
}

const TONE = {
  brand: "bg-brand text-onbrand",
  accent: "bg-accent-vivid text-on-accent",
  highlight: "bg-highlight text-highlight-ink",
} as const;

/** Where point `i` of five sits, starting at the top and going clockwise. */
const angleAt = (i: number) => -90 + i * 72;

const ORBIT_SECONDS = 68;
const RADIUS = 38; // percent of the box, and the SVG radius in its 100 viewBox

function starPath() {
  // Connect every second point: the pentagram, drawn in one stroke.
  const order = [0, 2, 4, 1, 3, 0];
  return order
    .map((i, n) => {
      const a = (angleAt(i) * Math.PI) / 180;
      const x = 50 + Math.cos(a) * RADIUS;
      const y = 50 + Math.sin(a) * RADIUS;
      return `${n === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function pentagonPath() {
  const order = [0, 1, 2, 3, 4, 0];
  return order
    .map((i, n) => {
      const a = (angleAt(i) * Math.PI) / 180;
      const x = 50 + Math.cos(a) * RADIUS;
      const y = 50 + Math.sin(a) * RADIUS;
      return `${n === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

export function StarDiagram({ points }: { points: StarPoint[] }) {
  const orbit = `spin ${ORBIT_SECONDS}s linear infinite`;

  return (
    <>
      {/* ---- The star, from tablet up ------------------------------- */}
      <div
        className="relative mx-auto hidden aspect-square w-full max-w-[680px] md:block"
        role="img"
        aria-label={`Five capabilities: ${points.map((p) => p.title).join(", ")}`}
      >
        {/* Edges. The dash offset runs continuously, so the figure reads as
            a circuit with something moving through it. */}
        <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden>
          <g style={{ animation: orbit, transformOrigin: "50% 50%" }}>
            <circle cx="50" cy="50" r={RADIUS} fill="none" stroke="#ffffff" strokeOpacity="0.07" />
            <path d={pentagonPath()} fill="none" stroke="#ffffff" strokeOpacity="0.1" strokeWidth="0.3" />
            <path
              d={starPath()}
              fill="none"
              stroke="var(--brand)"
              strokeOpacity="0.55"
              strokeWidth="0.4"
              strokeLinejoin="round"
              strokeDasharray="6 4"
              style={{ animation: "dash-run 3.2s linear infinite" }}
            />
          </g>
        </svg>

        {/* Centre. Two pulsing rings and the platform's own mark. */}
        <div className="absolute inset-0 grid place-items-center">
          <span className="relative grid h-24 w-24 place-items-center">
            <span
              className="ring-pulse absolute inset-0 rounded-full"
              style={{ boxShadow: "0 0 0 1px var(--brand)" }}
            />
            <span
              className="ring-pulse absolute inset-0 rounded-full"
              style={{ boxShadow: "0 0 0 1px var(--accent-vivid)", ["--d" as string]: "1.7s" }}
            />
            <svg width="46" height="38" viewBox="0 0 72 60" fill="none" aria-hidden>
              {[0.4, 0.55, 0.7, 0.85, 1].map((h, i) => (
                <rect
                  key={i}
                  x={i * 14.4 + 1}
                  y={60 - h * 54}
                  width="11"
                  height={h * 54}
                  rx="3"
                  fill={i < 3 ? "var(--brand)" : i === 3 ? "var(--accent-vivid)" : "var(--highlight)"}
                />
              ))}
            </svg>
          </span>
        </div>

        {/* Nodes. Placed by rotate → push out → un-rotate, then the label
            counter-orbits so it never turns upside down. */}
        <div className="absolute inset-0" style={{ animation: orbit, transformOrigin: "50% 50%" }}>
          {points.slice(0, 5).map((point, i) => {
            const a = angleAt(i);
            const Icon = point.icon;
            return (
              <div
                key={point.title}
                className="absolute h-0 w-0"
                /* Positioned with left/top rather than a percentage translate:
                   a percentage translate resolves against the element's OWN
                   box, which is 0×0 here, so every node landed on the centre. */
                style={{
                  left: `${50 + Math.cos((a * Math.PI) / 180) * RADIUS}%`,
                  top: `${50 + Math.sin((a * Math.PI) / 180) * RADIUS}%`,
                }}
              >
                <div
                  className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2"
                  style={{ animation: `${orbit} reverse`, transformOrigin: "50% 50%" }}
                >
                  <div className="flex w-[172px] flex-col items-center gap-3 text-center">
                    <span
                      className={`grid h-14 w-14 place-items-center rounded-2xl shadow-lg ${TONE[point.tone]}`}
                    >
                      <Icon size={24} />
                    </span>
                    <span className="text-body font-semibold leading-snug text-white text-balance">
                      {point.title}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ---- Stacked, on a phone, where a 680px star cannot go ------ */}
      <ul className="mx-auto grid max-w-md gap-3 md:hidden">
        {points.slice(0, 5).map((point) => {
          const Icon = point.icon;
          return (
            <li
              key={point.title}
              className="flex items-center gap-4 rounded-2xl bg-white/5 p-4 ring-1 ring-inset ring-white/10"
            >
              <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${TONE[point.tone]}`}>
                <Icon size={21} />
              </span>
              <span className="text-body font-semibold text-white">{point.title}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
