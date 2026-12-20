"use client";

import * as React from "react";

/**
 * Alex — the beret mascot, rendered from the team's illustration
 * (public/alex.png — the finished, de-fringed cut-out with the white halo
 * removed so it sits naturally on any background) so the appearance is exactly
 * their design, not a hand-drawn approximation. It floats gently via CSS so it
 * still feels alive. `look` is kept for API compatibility (callers pass it); a
 * raster avatar can't track with its eyes, so it's ignored.
 */
export function AlexMascot({ size = 92 }: { size?: number; look?: { x: number; y: number } }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/alex.png"
      alt="Alex"
      draggable={false}
      className="alex-mascot-float block select-none"
      style={{ width: size, height: "auto", maxWidth: "100%" }}
    />
  );
}
