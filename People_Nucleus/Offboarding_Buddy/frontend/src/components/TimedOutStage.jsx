import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE_OUT } from "../motion.js";
import { useLanguage } from "../i18n.js";

/**
 * Shown when the employee gave no answer for two minutes. Same card as the
 * farewell so the ending still feels like part of the booth, but plainly worded:
 * the session is over and what they said is kept.
 */
export default function TimedOutStage() {
  const reduce = useReducedMotion();
  const { lang, t } = useLanguage();

  return (
    <div className="jw-emp jw-canvas relative flex min-h-screen items-center justify-center overflow-hidden px-5 py-12" lang={lang} dir={t.dir}>
      <span className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-[#e02224]/10 blur-3xl" aria-hidden="true" />
      <span className="pointer-events-none absolute -bottom-48 -left-40 h-[460px] w-[460px] rounded-full bg-[#760a4e]/10 blur-3xl" aria-hidden="true" />
      <div className="relative w-full max-w-xl text-center">
        <motion.p
          className="text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, ease: EASE_OUT }}
        >
          {t.timedOutTitle}
        </motion.p>

        <motion.div
          className="jw-card mt-5 overflow-hidden rounded-[28px] p-8 text-start sm:p-10"
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduce ? { duration: 0 } : { duration: 0.7, delay: 0.15, ease: EASE_OUT }}
        >
          <p className="text-lg font-medium leading-relaxed tracking-tight text-[#2a0f2e]">
            {t.timedOutBody}
          </p>
          <div className="mt-6 flex items-center gap-3 border-t border-[#760a4e]/10 pt-5">
            <span className="jw-btn flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">J</span>
            <span className="text-sm font-semibold text-[#2a0f2e]">{t.jazzmin} · <span className="font-medium text-zinc-500">{t.team}</span></span>
          </div>
        </motion.div>

        <motion.p
          className="mt-6 text-sm text-zinc-500"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={reduce ? { duration: 0 } : { duration: 0.8, delay: 0.6 }}
        >
          {t.canClose}
        </motion.p>
      </div>
    </div>
  );
}
