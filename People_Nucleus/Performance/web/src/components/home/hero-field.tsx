"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

// ThreeUI draws in its own sandboxed frame. Loaded only here, after the
// first paint, so it is in no other route's bundle (perf-ui-design).
const Field = dynamic(
  () =>
    import("@designcodeio/threeui/components/ConstellationField").then(
      (module) => module.ConstellationField,
    ),
  { ssr: false, loading: () => null },
);

/**
 * The home hero's living backdrop (A-83: WebGL on the home hero): a field of
 * linked points, screened onto the logo gradient on the side away from the
 * text. The page's one canvas; it stops when scrolled away, when the tab is
 * hidden and under reduced motion, where the gradient alone stands in.
 */
export function HeroField() {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    const sync = () =>
      setOn(inView && !media.matches && document.visibilityState === "visible");
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    media.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      media.removeEventListener("change", sync);
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden
      // The frame inside is focusable; inert keeps it out of the Tab order.
      inert
      className="pointer-events-none absolute inset-0 overflow-hidden [mask-image:linear-gradient(180deg,transparent_52%,#000_78%)] mix-blend-screen md:[mask-image:linear-gradient(90deg,transparent_34%,#000_66%)] [&_iframe]:pointer-events-none"
    >
      {on ? (
        <div className="ambient-in absolute inset-0">
          <div className="absolute inset-0 opacity-80">
            <Field
              variant="connectivity-graph"
              mode="dark"
              hue={0}
              saturation={0.35}
              brightness={0.8}
              speed={0.45}
              className="h-full w-full"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
