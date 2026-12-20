"use client";

import { useEffect, useState, type CSSProperties } from "react";

// The last word of the headline cycles through the agents' real jobs — showing
// the breadth of the multi-agent system, not just decoration.
const WORDS = ["agents", "recruiters", "screeners", "interviewers"];

export function RotatingWord({ delayMs = 0 }: { delayMs?: number }) {
  const [i, setI] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((v) => (v + 1) % WORDS.length), 2200);
    return () => clearInterval(id);
  }, []);

  return (
    <span className="hero-word roller" style={{ ["--d"]: `${delayMs}ms` } as CSSProperties}>
      {/* key remounts the span each change, replaying the roll-in animation */}
      <span key={i} className="roller-word">{WORDS[i]}</span>
    </span>
  );
}
