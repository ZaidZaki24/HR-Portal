import React, { useState } from "react";
import { api } from "../api.js";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import AnimatedText from "./AnimatedText.jsx";
import { EASE_OUT } from "../motion.js";
import { useLanguage, displayText } from "../i18n.js";
import { guideFor } from "../offboardingGuide.js";

/**
 * The farewell note Jazzmin wrote back.
 *
 * This is the last thing anyone sees of JazzWorld, so it gets the whole screen
 * and the only raised surface in the booth. The note types itself in — the same
 * word-by-word beat as her questions, so it reads as her still speaking — and a
 * single pass of light crosses the card as the last word lands. That pass is the
 * one piece of celebratory motion in the entire flow; the gold particle burst it
 * replaces was cheering at someone who had just resigned.
 */
/* The consent gate's last step. Each line the employee offered at the end of the
   interview is shown exactly as it would be passed on; nothing leaves HR unless
   they press "Share as written", and they can change their mind. */
function ConsentChoice({ note, sessionId, t }) {
  const [status, setStatus] = useState(note.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const decided = status === "shared" || status === "declined";

  async function decide(decision) {
    setBusy(true);
    setError("");
    try {
      const r = await api.decideConsent(sessionId, note.audience, decision);
      setStatus(r.status);
    } catch (e) {
      setError(t.consentError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="jw-card rounded-3xl p-5 text-start">
      <p className="text-sm text-zinc-500">{t.consentLead[note.audience]}</p>
      <blockquote className="mt-3 border-s-2 border-[#960e42] ps-4 text-[15px] font-medium leading-relaxed text-[#2a0f2e]">{note.text}</blockquote>
      {decided ? (
        <p className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <span className={`rounded-full px-3 py-1 font-semibold ${status === "shared" ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100" : "bg-white/70 text-zinc-600 ring-1 ring-[#760a4e]/10"}`}>
            {status === "shared" ? t.consentShared : t.consentDeclined}
          </span>
          <button type="button" disabled={busy} onClick={() => decide(status === "shared" ? "decline" : "share")} className="font-medium text-[#960e42] underline-offset-2 hover:text-[#760a4e] hover:underline">
            {t.consentChange}
          </button>
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => decide("share")} className="jw-btn rounded-full px-5 py-2.5 text-sm font-semibold disabled:opacity-60">
            {t.consentShare}
          </button>
          <button type="button" disabled={busy} onClick={() => decide("decline")} className="jw-btn-ghost rounded-full px-5 py-2.5 text-sm font-semibold disabled:opacity-60">
            {t.consentDecline}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-sm font-medium text-rose-600">{error}</p>}
    </div>
  );
}

export default function DoneStage({ farewell, consent = [], sessionId, onGuide }) {
  const reduce = useReducedMotion();
  const [done, setDone] = useState(reduce);
  const { lang, t } = useLanguage();
  const guideUi = guideFor(lang).ui;

  const text = displayText(farewell || t.farewellFallback, lang);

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
          {t.doneThanks}
        </motion.p>

        <motion.div
          className="jw-card mt-5 overflow-hidden rounded-[28px] p-8 text-start sm:p-10"
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduce ? { duration: 0 } : { duration: 0.7, delay: 0.15, ease: EASE_OUT }}
        >
          <AnimatedText
            as="p"
            className="text-xl font-medium leading-relaxed tracking-tight text-[#2a0f2e] sm:text-2xl"
            text={text}
            wordDelay={0.055}
            startDelay={reduce ? 0 : 0.7}
            onDone={() => setDone(true)}
          />

          <div className="mt-6 flex items-center gap-3 border-t border-[#760a4e]/10 pt-5">
            <span className="jw-btn flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">J</span>
            <span className="text-sm font-semibold text-[#2a0f2e]">{t.jazzmin} · <span className="font-medium text-zinc-500">{t.team}</span></span>
          </div>

          <AnimatePresence>
            {done && !reduce && (
              <motion.div
                key="sheen"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent"
                initial={{ x: "-120%" }}
                animate={{ x: "320%" }}
                transition={{ duration: 1.6, ease: [0.4, 0.05, 0.4, 1] }}
              />
            )}
          </AnimatePresence>
        </motion.div>

        {consent.length > 0 && sessionId && (
          <motion.section
            className="mt-8 grid gap-3"
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.6, delay: 0.9, ease: EASE_OUT }}
            aria-label={t.consentTitle}
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75">{t.consentTitle}</p>
            {consent.map(note => (
              <ConsentChoice key={note.audience} note={note} sessionId={sessionId} t={t} />
            ))}
          </motion.section>
        )}

        {/* the next mandatory steps: Jazzmin walks them through the off-boarding guide */}
        {onGuide && (
          <motion.div
            className="jw-card mt-8 flex flex-col items-center gap-3 rounded-[28px] p-6 text-center"
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.6, delay: 1.2, ease: EASE_OUT }}
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75">{guideUi.doneEyebrow}</p>
            <p className="text-[15px] leading-relaxed text-zinc-600">{guideUi.doneLead}</p>
            <button type="button" data-action="guide" onClick={onGuide} className="jw-btn inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-[15px] font-semibold">
              {guideUi.doneCta}
              <ArrowRight size={18} strokeWidth={2.5} className={t.dir === "rtl" ? "rotate-180" : ""} />
            </button>
          </motion.div>
        )}

        <motion.p
          className="mt-6 text-sm text-zinc-500"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={reduce ? { duration: 0 } : { duration: 0.8, delay: 1.1 }}
        >
          {t.recorded}
        </motion.p>
      </div>
    </div>
  );
}
