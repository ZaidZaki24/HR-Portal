/* ==================================================================== *
 * The diagonal staircase.
 *
 * The five steps rise left to right, which makes the section the same
 * object as the product's ladder mark seen from the side — the flat
 * numbered rule it replaces said nothing about ascent.
 *
 * A light sweeps up the treads on a loop, one step at a time, so the
 * figure is always climbing rather than sitting there.
 * ==================================================================== */

import { ClimbArrow } from "./ClimbArrow";

/** How tall step `n` stands, as a fraction of the tallest. */
const RISE = [0.32, 0.49, 0.66, 0.83, 1];

const CYCLE = 6; // seconds for the light to climb all five treads

export function Staircase({ steps }: { steps: string[] }) {
  const five = steps.slice(0, 5);

  return (
    <div className="mt-16">
      {/* ---- The staircase, from tablet up -------------------------- */}
      <ol
        className="relative hidden h-[clamp(300px,34vw,440px)] items-end gap-3 md:flex lg:gap-5"
        aria-label="How it works, in five steps"
      >
        {/* Drawn over the treads, driven by scroll. Decorative — the order is
            already carried by the numbers and the reading order. */}
        <ClimbArrow />
        {five.map((title, i) => (
          <li
            key={title}
            className="group relative flex h-full flex-1 flex-col justify-end"
            data-reveal
            style={{ ["--d" as string]: `${i * 110}ms` }}
          >
            {/* The tread. Its height is the step's position in the climb. */}
            <div
              data-tread
              className="relative flex flex-col justify-between overflow-hidden rounded-t-2xl bg-brand p-5 transition-[transform] duration-300 group-hover:-translate-y-1.5"
              style={{ height: `${RISE[i] * 100}%` }}
            >
              {/* The climbing light. Each tread takes its turn. */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    "linear-gradient(to top, transparent 0%, rgb(255 255 255 / 0.28) 45%, transparent 100%)",
                  animation: `tread-sweep ${CYCLE}s ease-in-out infinite`,
                  animationDelay: `${(i * CYCLE) / five.length}s`,
                }}
              />

              <span className="data relative text-[2.4rem] font-bold leading-none text-onbrand/40">
                {i + 1}
              </span>
              <span className="relative mt-6 text-read font-semibold leading-snug text-onbrand text-balance">
                {title}
              </span>
            </div>
          </li>
        ))}
      </ol>

      {/* ---- Stacked, on a phone ------------------------------------ */}
      <ol className="grid gap-3 md:hidden">
        {five.map((title, i) => (
          <li
            key={title}
            className="flex items-center gap-4 overflow-hidden rounded-2xl bg-brand p-4"
            data-reveal
            style={{ ["--d" as string]: `${i * 90}ms`, marginLeft: `${i * 6}%` }}
          >
            <span className="data text-[1.6rem] font-bold leading-none text-onbrand/45">{i + 1}</span>
            <span className="text-body font-semibold text-onbrand">{title}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
