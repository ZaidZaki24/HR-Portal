"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { activeNavId } from "@/lib/nav";

/**
 * Tells the aurora which destination is on screen (A-102): it sets
 * `data-dest` on <html>, and globals.css leans the lights that way with a
 * slow crossfade. Renders nothing.
 */
export function AuroraTint() {
  const dest = activeNavId(usePathname()) ?? "";
  useEffect(() => {
    document.documentElement.dataset.dest = dest;
  }, [dest]);
  return null;
}
