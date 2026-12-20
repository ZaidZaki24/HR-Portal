import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE_OUT } from "../motion.js";

/**
 * The question, revealed a word at a time.
 *
 * This is the one place word-by-word motion earns itself: Jazzmin is speaking the
 * line aloud as it appears, so the reveal tracks her voice rather than decorating
 * the text. One treatment, every time — cycling through five different entrances
 * made fourteen questions feel like a slide deck.
 *
 * Words are separate spans with a real trailing space and whiteSpace:pre, so
 * copy-paste and screen readers still get "What made you decide" not
 * "Whatmadeyoudecide".
 */
export default function QuestionReveal({ text, dim }) {
  const reduce = useReducedMotion();
  const words = String(text || "").split(/\s+/).filter(Boolean);

  return (
    <motion.h1
      className={`text-balance text-[clamp(24px,2.5vw,34px)] font-bold leading-[1.22] tracking-tight transition-colors ${dim ? "text-zinc-400" : "text-[#2a0f2e]"}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: dim ? 0.3 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.28, ease: EASE_OUT } }}
      transition={{ duration: 0.35, ease: EASE_OUT }}
    >
      {reduce
        ? words.join(" ")
        : words.map((w, i) => (
            <motion.span
              key={`${w}-${i}`}
              style={{ display: "inline-block", whiteSpace: "pre" }}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: i * 0.042, ease: EASE_OUT }}
            >
              {w}
              {i < words.length - 1 ? " " : ""}
            </motion.span>
          ))}
    </motion.h1>
  );
}
