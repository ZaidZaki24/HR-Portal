import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CheckCircle2 } from "lucide-react";
import { EASE_OUT } from "../motion.js";
import { useLanguage } from "../i18n.js";
import { guideFor } from "../offboardingGuide.js";

/**
 * The very last screen, after the off-boarding guide's "Done": Jazzmin's stream is
 * closed and the employee is told they have finished everything and can close the
 * window. Same card as the farewell, so the ending feels like one piece.
 */
export default function GoodbyeStage() {
  const reduce = useReducedMotion();
  const { lang, t } = useLanguage();
  const ui = guideFor(lang).ui;
  const fade = delay => (reduce ? { initial: false } : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay, ease: EASE_OUT } });

  return (
    <div className="jw-emp jw-canvas relative flex min-h-screen items-center justify-center overflow-hidden px-5 py-12" lang={lang} dir={t.dir}>
      <span className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-[#e02224]/10 blur-3xl" aria-hidden="true" />
      <span className="pointer-events-none absolute -bottom-48 -left-40 h-[460px] w-[460px] rounded-full bg-[#760a4e]/10 blur-3xl" aria-hidden="true" />
      <div className="relative w-full max-w-xl text-center">
        <motion.span {...fade(0)} className="jw-btn mx-auto flex h-14 w-14 items-center justify-center rounded-full">
          <CheckCircle2 size={26} strokeWidth={2.2} />
        </motion.span>
        <motion.p {...fade(0.1)} className="mt-5 text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75">
          {ui.goodbyeEyebrow}
        </motion.p>

        <motion.div {...fade(0.2)} className="jw-card mt-4 overflow-hidden rounded-[28px] p-8 text-start sm:p-10">
          <p className="text-xl font-medium leading-relaxed tracking-tight text-[#2a0f2e] sm:text-2xl">
            {ui.goodbye}
          </p>
          <div className="mt-6 flex items-center gap-3 border-t border-[#760a4e]/10 pt-5">
            <span className="jw-btn flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">J</span>
            <span className="text-sm font-semibold text-[#2a0f2e]">
              {t.jazzmin} · <span className="font-medium text-zinc-500">{t.team}</span>
            </span>
          </div>
        </motion.div>

        <motion.div {...fade(0.45)} className="mt-6 flex flex-col items-center gap-3">
          <p className="text-sm text-zinc-500">{t.canClose}</p>
        </motion.div>
      </div>
    </div>
  );
}
