import React, { useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import AnimatedText from "./AnimatedText.jsx";
import { useLanguage } from "../i18n.js";

// Five possible transition lines — chosen by the overall tone of the conversation
// rather than by an extra AI call, so this beat is instant and never rate-limited.
const LINES = {
  neutral: [
    "Got it. Now let's zoom out and look at your time at JazzWorld overall.",
    "That's really helpful context. Let's take a step back and look at the bigger picture now."
  ],
  positive: [
    "Thanks for walking me through that. Before we wrap up, let's look back at your time here as a whole.",
    "I appreciate you sharing that. One last part, let's walk through your journey here."
  ],
  difficult: [
    "Thank you for being open about that. Let's finish by reflecting on the whole journey.",
    "I appreciate you sharing that. One last part, let's walk through your journey here."
  ]
};

export default function TransitionStage({ onNext, sentiment = "neutral" }) {
  const { lang, t } = useLanguage();
  const line = useMemo(() => {
    const lines = lang === "en" ? LINES : t.transitions;
    const pool = lines[sentiment] || lines.neutral;
    return pool[Math.floor(Math.random() * pool.length)];
  }, [sentiment, lang, t]);

  useEffect(() => {
    const t = setTimeout(onNext, 4200); // line lands, holds ~1.5s, then dissolves out
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="jw-emp jw-canvas flex min-h-screen cursor-pointer items-center justify-center px-6" onClick={onNext} lang={lang} dir={t.dir}>
      <span className="pointer-events-none fixed -right-32 -top-32 h-[440px] w-[440px] rounded-full bg-[#e02224]/10 blur-3xl" aria-hidden="true" />
      <motion.div
        className="relative max-w-2xl text-center text-[clamp(24px,3vw,36px)] font-bold leading-tight tracking-tight text-[#2a0f2e]"
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: [0, 1, 1, 0], scale: [0.97, 1, 1, 1.02] }}
        transition={{ duration: 4.2, times: [0, 0.18, 0.72, 1], ease: "easeInOut" }}
      >
        <AnimatedText text={line} wordDelay={0.045} startDelay={0.15} />
      </motion.div>
    </div>
  );
}
