"use client";

import { useEffect, useRef } from "react";

/**
 * Hero backdrop with a live, cursor-reactive light.
 *
 * The beam parallax-leans toward the pointer and a soft spotlight follows it,
 * interpolated (lerped) each frame so the motion has momentum rather than
 * tracking the cursor 1:1. Gated to fine-pointer, non-reduced-motion devices;
 * the beam keeps its own CSS drift underneath, so touch users still get motion.
 */
export function HeroBackdrop() {
  const beamRef = useRef<HTMLDivElement>(null);
  const spotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!fine || reduce) return;

    let tx = 0, ty = 0, x = 0, y = 0;
    let raf = 0;

    const onMove = (e: PointerEvent) => {
      tx = e.clientX / window.innerWidth - 0.5;
      ty = e.clientY / window.innerHeight - 0.5;
      const spot = spotRef.current;
      if (spot) {
        spot.style.opacity = "1";
        spot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      }
    };
    const onLeave = () => { if (spotRef.current) spotRef.current.style.opacity = "0"; };

    const loop = () => {
      x += (tx - x) * 0.08; // lerp -> spring-like momentum
      y += (ty - y) * 0.08;
      if (beamRef.current) {
        beamRef.current.style.transform =
          `scale(1.1) translate3d(${x * 80}px, ${y * 56}px, 0) rotate(${x * 2.8}deg)`;
      }
      raf = requestAnimationFrame(loop);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerleave", onLeave);
    raf = requestAnimationFrame(loop);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <>
      <div ref={beamRef} className="hero-beam" aria-hidden="true">
        <div className="beam-wash" />
        <div className="beam" />
        <div className="beam-hot" />
      </div>
      <div ref={spotRef} className="hero-spotlight" aria-hidden="true" />
      <div className="hero-grain" aria-hidden="true" />
      <div className="hero-vignette" aria-hidden="true" />
    </>
  );
}
