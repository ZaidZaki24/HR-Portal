import React from "react";
import logo from "../assets/JW Logo White.png";

/**
 * The JazzWorld mark on a white tile. The source PNG is a square canvas with the
 * circular mark sitting a little above centre and lots of padding, so it is
 * scaled up and nudged down to fill the tile.
 */
export default function BrandMark({ size = "h-10 w-10", rounded = "rounded-xl", className = "" }) {
  return (
    <span className={`relative flex shrink-0 overflow-hidden bg-white shadow-card ring-1 ring-slate-200/80 ${size} ${rounded} ${className}`}>
      <img
        src={logo}
        alt="JazzWorld"
        className="h-full w-full object-contain"
        style={{ transform: "translateY(10%) scale(1.75)", transformOrigin: "50% 40%" }}
      />
    </span>
  );
}
