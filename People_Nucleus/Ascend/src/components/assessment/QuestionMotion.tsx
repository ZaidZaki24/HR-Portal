"use client";

import { useRef, type ReactNode } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);
// Not every question has every part (a fill-in-the-blank has no cards).
gsap.config({ nullTargetWarn: false });

/* ==================================================================== *
 * The choreography every question shares.
 *
 * Components mark their parts with data-q and the timeline here animates
 * whatever is present, in reading order:
 *
 *   header → the question, word by word → the "how to answer" chip →
 *   material panels → answer cards dealt onto the table → dense rows
 *
 * Timings follow the motion guidance used for this design: ease-out on
 * arrival, a small stagger for dense rows (≈0.03s), a dealt-card stagger
 * with a slight overshoot for choices (≈0.06s, back.out(1.4)), and nothing
 * at all under prefers-reduced-motion — the final state renders directly.
 *
 * After answering, parts marked data-q-state="right" pulse and those
 * marked "wrong" shake, so the result is felt as well as read.
 * ==================================================================== */

export function QuestionMotion({
  id,
  revealed,
  children,
}: {
  /** Re-runs the entrance when the question changes. */
  id: string;
  /** Plays the right/wrong reaction when the answer is revealed. */
  revealed: boolean;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ defaults: { ease: "power2.out" } });
        tl.from('[data-q="header"]', { y: -14, opacity: 0, duration: 0.35 })
          .from('[data-q="scene"] [data-q="actor"]', { scale: 0.4, opacity: 0, duration: 0.45, stagger: 0.08, ease: "back.out(2)" }, "-=0.2")
          .from('[data-q="word"]', { opacity: 0, y: 6, duration: 0.24, stagger: 0.016 }, "-=0.35")
          .from('[data-q="chip"]', { scale: 0.6, opacity: 0, duration: 0.3, ease: "back.out(2)" }, "-=0.1")
          .from('[data-q="panel"]', { y: 18, opacity: 0, duration: 0.4, stagger: 0.08, clearProps: "transform" }, "-=0.15")
          .from(
            '[data-q="card"]',
            {
              y: 46,
              opacity: 0,
              scale: 0.9,
              rotation: () => gsap.utils.random(-7, 7),
              duration: 0.45,
              // A question deals four cards; a catalogue page can hold twenty.
              // Past a handful, spread the whole deal over a fixed time.
              stagger: gsap.utils.toArray('[data-q="card"]', root.current).length > 8 ? { amount: 0.5 } : 0.06,
              ease: "back.out(1.4)",
              clearProps: "transform",
            },
            "-=0.2",
          )
          .from('[data-q="row"]', { x: -10, opacity: 0, duration: 0.28, stagger: 0.03, ease: "power1.out", clearProps: "transform" }, "<");

        // The scene's people keep breathing gently while the question is up.
        gsap.to('[data-q="scene"] [data-q="actor"]', {
          y: -5,
          duration: 1.6,
          ease: "sine.inOut",
          yoyo: true,
          repeat: -1,
          stagger: { each: 0.35, from: "random" },
          delay: 0.8,
        });
      });
      return () => mm.revert();
    },
    { scope: root, dependencies: [id] },
  );

  useGSAP(
    () => {
      if (!revealed) return;
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.fromTo(
          '[data-q-state="right"]',
          { scale: 1 },
          { scale: 1.04, duration: 0.18, yoyo: true, repeat: 1, ease: "power2.out", stagger: 0.05 },
        );
        gsap.to('[data-q-state="wrong"]', { keyframes: { x: [0, -8, 7, -4, 3, 0] }, duration: 0.45, ease: "none" });
      });
      return () => mm.revert();
    },
    { scope: root, dependencies: [revealed] },
  );

  return <div ref={root}>{children}</div>;
}
