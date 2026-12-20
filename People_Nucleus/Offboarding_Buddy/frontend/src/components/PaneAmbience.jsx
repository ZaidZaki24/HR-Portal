import React from "react";
import { useReducedMotion } from "framer-motion";

/**
 * Ambient life behind the question — three soft colour blooms drifting on long
 * cycles, and a few slow motes rising through them.
 *
 * Deliberately slow (28–52s) and low-opacity: it should register as the pane
 * breathing rather than as something to look at, and it must never compete with
 * the question or the figure. Driven entirely by CSS keyframes so it costs
 * nothing per frame, and it renders nothing at all under reduced motion.
 */
export default function PaneAmbience() {
  const reduce = useReducedMotion();
  if (reduce) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
      <span className="amb-bloom amb-bloom-1" />
      <span className="amb-bloom amb-bloom-2" />
      <span className="amb-bloom amb-bloom-3" />
    </div>
  );
}
