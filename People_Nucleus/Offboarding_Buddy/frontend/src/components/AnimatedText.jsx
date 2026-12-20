import React, { useMemo } from "react";
import { motion } from "framer-motion";

/**
 * Reveals `text` one word at a time (fade + rise), used both for the landing
 * copy sequence and for AI chat messages "typing" out progressively.
 */
export default function AnimatedText({ text, className, wordDelay = 0.055, startDelay = 0, onWord, onDone, as: Tag = "span" }) {
  const words = useMemo(() => (text || "").split(" ").filter(Boolean), [text]);

  return (
    <Tag className={className}>
      {words.map((w, i) => (
        <motion.span
          key={`${i}-${w}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: startDelay + i * wordDelay, ease: "easeOut" }}
          // `pre` keeps the real trailing space, so the rendered text still contains actual
          // spaces (copy/paste + screen readers) rather than relying on a CSS margin gap.
          style={{ display: "inline-block", whiteSpace: "pre" }}
          onAnimationComplete={() => {
            onWord?.();
            if (i === words.length - 1) onDone?.();
          }}
        >
          {i === words.length - 1 ? w : w + " "}
        </motion.span>
      ))}
    </Tag>
  );
}
