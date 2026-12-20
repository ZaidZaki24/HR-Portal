"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

// ThreeUI renders into its own sandboxed frame; loaded only on this screen,
// after the first paint (perf-ui-design: one canvas per page, never in the
// bundle of other routes).
const Field = dynamic(
  () =>
    import("@designcodeio/threeui/components/ConstellationField").then(
      (module) => module.ConstellationField,
    ),
  { ssr: false, loading: () => null },
);

/**
 * The sign-in stage's moving backdrop: a slow field of linked points (an
 * organisation, loosely), in the logo's red, behind everything and never
 * behind body text. Not drawn at all under reduced motion: the static
 * gradient underneath stands in.
 */
export function EntryBackdrop() {
  const [motionOk, setMotionOk] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setMotionOk(!media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  return (
    <div
      aria-hidden
      // The frame inside is focusable; inert keeps it out of the Tab order.
      inert
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(70% 60% at 85% 10%, rgb(214 25 25 / 0.28), transparent 70%), radial-gradient(60% 60% at 0% 100%, rgb(81 0 82 / 0.45), transparent 70%)",
        }}
      />
      {motionOk ? (
        <div className="ambient-in absolute inset-0">
          <div className="absolute inset-0 opacity-70 [&_iframe]:pointer-events-none">
            <Field
              variant="connectivity-graph"
              mode="dark"
              hue={0}
              saturation={0.7}
              brightness={0.75}
              speed={0.55}
              className="h-full w-full"
            />
          </div>
        </div>
      ) : null}
      <div className="from-sidebar/0 via-sidebar/30 to-sidebar absolute inset-0 bg-gradient-to-b" />
    </div>
  );
}
