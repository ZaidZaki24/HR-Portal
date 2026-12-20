import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Award, Building2, CalendarDays, CheckCircle2, ChevronRight, Globe, Lock, MapPin, ShieldCheck, UserCheck, UserRound, Users } from "lucide-react";
import { api } from "../api.js";
import { EASE_OUT } from "../motion.js";
import { STRINGS, useLanguage } from "../i18n.js";
import BrandMark from "./BrandMark.jsx";

// Shown before a language is picked, so it is in all three.
const CHOOSE_LANGUAGE = ["Choose your language", "اپنی زبان منتخب کریں", "Dilinizi seçin"];
const ALL_LANGUAGES = ["en", "ur", "tr"];

// Microsoft's four-square mark, as its sign-in button guidelines ask for.
function MicrosoftMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

// "Naqvi, Alyan" or "Alyan Naqvi" -> "Alyan", for the greeting
function firstName(full) {
  const n = String(full || "").trim();
  if (!n) return "";
  return (n.includes(",") ? n.split(",")[1] : n).trim().split(/\s+/)[0] || n;
}

const card = {
  initial: { opacity: 0, y: 16, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -12, scale: 0.98, transition: { duration: 0.3 } },
  transition: { duration: 0.55, ease: EASE_OUT }
};

const primaryBtn =
  "jw-btn group inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3.5 text-[15px] font-semibold tracking-tight disabled:cursor-not-allowed disabled:opacity-60";

// a language choice: a glass row with a gradient arrow
const optionBtn =
  "jw-option group flex w-full items-center justify-between gap-3 rounded-2xl py-3 pl-5 pr-3 text-[16px] font-semibold";

const inputCls =
  "jw-input w-full rounded-2xl px-4 py-3 text-[15px] text-zinc-900 outline-none placeholder:text-zinc-400 focus-visible:ring-0 focus-visible:ring-offset-0";

const cardCls = "jw-card w-full max-w-md rounded-[28px] p-7 sm:p-9";

/* The AI-transcription disclaimer shown, and acknowledged, before the interview
   starts. Shown in the chosen language (STRINGS[lang].disclaimer); English is the
   authoritative wording and the fallback if a language has no translation. Split
   into paragraphs only for readable structure. The translated wording should be
   reviewed by HR/Legal before it is relied on as a consent notice. */
const DISCLAIMER_PARAGRAPHS_EN = [
  "Please be advised this tool uses AI to ask questions, transcribe and summarise your responses as part of employee offboarding. AI outputs may contain inaccuracies, so we recommend you review your responses before submitting them. Participation is voluntary. If you prefer, you may request your exit interview with a member of HR.",
  "The information will be processed for legitimate HR offboarding purposes in accordance with the JazzWorld applicable data protection notice. For any discrepancy or concern, contact your HR representative."
];

/**
 * Screen 1: Welcome & Onboarding
 * Jazzmin is on screen from the first frame. The candidate enters their details,
 * and clicking connect activates audio & establishes the session.
 */
export default function WelcomeStage({ avatar, onBegin, languages, onLanguage, signIn, onSignIn, onSwitchAccount }) {
  const { lang, t, speech } = useLanguage();
  const employee = signIn && signIn.employee;
  const [leaving, setLeaving] = useState(false);
  // Offered only when more than English is switched on and none is picked yet.
  const [picked, setPicked] = useState(false);
  const askLanguage = Array.isArray(languages) && languages.length > 1 && !picked;
  const sessionRef = useRef(null);
  // say() is only safe once she is connected; read live, not from this render
  const avatarStatusRef = useRef(avatar.status);
  avatarStatusRef.current = avatar.status;
  const startRef = useRef(null);
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false); // the disclaimer acknowledgement
  const [phase, setPhase] = useState("intro"); // "intro" | "form" | "verify" | "disclaimer" | "connecting" | "speaking" | "ready"
  // HR context preview for the "confirm your details" screen (signed-in employees).
  const [ctx, setCtx] = useState(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [startError, setStartError] = useState("");
  const [startErrorKind, setStartErrorKind] = useState("other"); // "other" | "signin" | "done"

  // Microsoft sign-in leaves the page; keep the button from being pressed twice meanwhile.
  async function goSignIn(action) {
    setLeaving(true);
    try {
      await action();
    } catch (e) {
      setLeaving(false);
    }
  }

  // The session may still be starting when they click; wait for it rather than
  // ignoring the click.
  const advance = useCallback(async () => {
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    const s = sessionRef.current || (await startRef.current);
    if (s) onBegin(s);
  }, [onBegin]);

  // Details are done — show the disclaimer that gates the interview. (Tenure is no
  // longer asked: for a signed-in employee it comes from their HR hire date.)
  function handleDetailsNext() {
    if (phase !== "form") return;
    setPhase("disclaimer");
  }

  async function handleConnect() {
    // only from the disclaimer, and only once it has been acknowledged
    if (phase !== "disclaimer" || !agreed) return;
    setPhase("connecting");
    setStartError("");

    // Start backend session in parallel
    startRef.current = api
      .start(undefined, lang, employee ? undefined : name)
      .then(s => {
        sessionRef.current = s;
        return s;
      })
      .catch(e => {
        console.error("Failed to start session:", e);
        const done = e.status === 409 && e.body && e.body.alreadyDone;
        const signInAgain = e.signIn || (e.status === 401 && e.body && e.body.signIn);
        setStartErrorKind(done ? "done" : signInAgain ? "signin" : "other");
        setStartError(done ? t.alreadyDoneLead : signInAgain ? t.signInExpired : t.startError);
        return null;
      });

    /* The avatar only starts connecting once a language is picked, so it may still
       be on its way: give it a few seconds rather than greeting in the browser's
       voice. This used to skip English (whose avatar once connected before any
       language was picked), so English greetings came out in the robotic browser
       voice while Jazzmin was still connecting. */
    for (let waited = 0; avatarStatusRef.current === "connecting" && waited < 10000; waited += 250) {
      await new Promise(r => setTimeout(r, 250));
    }

    await avatar.enableAudio();
    const greetName = employee ? firstName(employee.name) : name;
    const greetingText = lang === "en" ? t.greeting(greetName || "there") : t.greeting(greetName);
    setPhase("speaking");

    const onSpeakDone = () => setPhase("ready");

    if (avatarStatusRef.current === "ready") {
      await avatar.say(greetingText);
      onSpeakDone();
      return;
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const utter = new SpeechSynthesisUtterance(greetingText);
      if (speech.speechLang) utter.lang = speech.speechLang;
      utter.rate = 1.02;
      utter.onend = onSpeakDone;
      utter.onerror = onSpeakDone;
      window.speechSynthesis.speak(utter);
      setTimeout(onSpeakDone, Math.min(4000 + greetingText.split(/\s+/).length * 420, 32000));
    } else {
      onSpeakDone();
    }
  }

  useEffect(
    () => () => {
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    },
    []
  );

  // Prefetch the employee's HR context as soon as we know who they are, so the
  // "confirm your details" screen is ready the moment they reach it. Best-effort:
  // on any failure we simply show the "couldn't load" note and let them continue.
  const employeeEmail = employee && employee.email;
  useEffect(() => {
    if (!employeeEmail) return;
    let alive = true;
    setCtxLoading(true);
    api
      .employeeContext()
      .then(c => { if (alive) setCtx(c); })
      .catch(() => { if (alive) setCtx(null); })
      .finally(() => { if (alive) setCtxLoading(false); });
    return () => { alive = false; };
  }, [employeeEmail]);

  // The detail rows shown on the confirm screen — only the fields we actually have.
  const detailRows = ctx
    ? [
        { key: "name", icon: UserRound, label: t.fieldName, value: ctx.name },
        { key: "tenure", icon: CalendarDays, label: t.fieldTenure, value: Number.isInteger(ctx.tenureMonths) ? t.verifyTenure(ctx.tenureMonths) : (Number.isInteger(ctx.tenureYears) ? t.verifyYears(ctx.tenureYears) : null) },
        { key: "division", icon: Building2, label: t.fieldDivision, value: ctx.division },
        { key: "grade", icon: Award, label: t.fieldGrade, value: ctx.grade },
        { key: "region", icon: MapPin, label: t.fieldRegion, value: ctx.region },
        { key: "manager", icon: Users, label: t.fieldManager, value: ctx.lineManager },
        { key: "hrbp", icon: UserCheck, label: t.fieldHrbp, value: ctx.hrbp && ctx.hrbp.length ? ctx.hrbp.join(", ") : null }
      ].filter(r => r.value)
    : [];

  // Who is signed in, with a way out for a shared computer or the wrong account.
  const accountLine = employee ? (
    <div className="jw-glass mb-4 flex items-center gap-3 rounded-2xl px-3.5 py-2.5" dir="ltr">
      <UserRound size={16} className="shrink-0 text-[#960e42]" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-sm font-semibold text-zinc-800" dir="auto">{employee.name || employee.email}</span>
        {employee.name && employee.email && <span className="block truncate text-xs text-zinc-400">{employee.email}</span>}
      </span>
      <button
        type="button"
        disabled={leaving}
        onClick={() => goSignIn(onSwitchAccount)}
        className="shrink-0 text-xs font-medium text-zinc-500 underline-offset-2 transition hover:text-zinc-900 hover:underline disabled:opacity-50"
        lang={lang}
        dir={t.dir}
      >
        {t.switchAccount}
      </button>
    </div>
  ) : null;

  return (
    <div className="absolute inset-0 z-[5] flex flex-col p-4 sm:p-8">
      {/* Brand badge */}
      <motion.div
        className="jw-card inline-flex w-fit items-center gap-3 rounded-full py-1.5 pl-1.5 pr-5"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: EASE_OUT }}
      >
        <BrandMark size="h-9 w-9" rounded="rounded-full" />
        <span className="leading-tight">
          <span className="block text-sm font-bold tracking-tight text-[#2a0f2e]">JazzWorld</span>
          <span className="block text-[11px] font-medium text-zinc-400" lang={lang} dir={t.dir}>{t.platform}</span>
        </span>
      </motion.div>

      <div className="flex flex-1 items-end pb-2 sm:items-center sm:pb-0">
        <AnimatePresence mode="wait">
          {/* Phase 1: Intro greeting */}
          {phase === "intro" && (
            <motion.div key="intro" {...card} lang={lang} dir={t.dir} className={cardCls}>
              <h1 className="text-3xl font-bold leading-tight tracking-tight text-[#2a0f2e] sm:text-4xl">{t.title}</h1>
              {signIn.checking ? (
                <div className="mt-7 flex h-[52px] items-center justify-center gap-1.5" aria-label="Loading" role="status">
                  {[0, 1, 2, 3].map(i => (
                    <span key={i} className="wave-bar jw-btn h-6 w-1.5 rounded-full" />
                  ))}
                </div>
              ) : signIn.required && !employee ? (
                <div className="mt-7">
                  <p className="mb-3 grid gap-0.5 text-xs font-medium text-zinc-400">
                    {ALL_LANGUAGES.map(code => (
                      <span key={code} lang={code} dir={STRINGS[code].dir}>{STRINGS[code].signInHint}</span>
                    ))}
                  </p>
                  {signIn.error && (
                    <p role="alert" lang="en" dir="ltr" className="mb-3 rounded-2xl bg-rose-50/90 px-3.5 py-2.5 text-sm font-medium text-rose-600 ring-1 ring-rose-100">
                      {signIn.error}
                    </p>
                  )}
                  <button
                    type="button"
                    lang="en"
                    disabled={leaving}
                    onClick={() => goSignIn(onSignIn)}
                    className="flex w-full items-center justify-center gap-2.5 rounded-full border border-zinc-300 bg-white px-5 py-3.5 text-[15px] font-semibold text-zinc-800 shadow-[0_8px_20px_-12px_rgba(118,10,78,0.35)] transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <MicrosoftMark />
                    {leaving ? "Opening Microsoft sign-in…" : "Sign in with Microsoft"}
                  </button>
                </div>
              ) : employee && employee.alreadyDone ? (
                <div className="mt-7">
                  <div className="mb-4 rounded-2xl bg-emerald-50/90 px-4 py-4 text-emerald-800 ring-1 ring-emerald-100">
                    <p className="flex items-center gap-2 text-[15px] font-semibold" lang="en" dir="ltr">
                      <CheckCircle2 size={18} className="shrink-0" /> {STRINGS.en.alreadyDoneTitle}
                    </p>
                    <p className="mt-1 text-sm text-emerald-700" lang="en" dir="ltr">{STRINGS.en.alreadyDoneLead}</p>
                    {["ur", "tr"].map(code => (
                      <p key={code} className="mt-2 text-xs text-emerald-700/80" lang={code} dir={STRINGS[code].dir}>
                        {STRINGS[code].alreadyDoneTitle}
                      </p>
                    ))}
                  </div>
                  {accountLine}
                </div>
              ) : askLanguage ? (
                <div className="mt-7">
                  {accountLine}
                  <div className="mb-5 flex flex-col items-center gap-2.5 text-center">
                    <span className="jw-chip inline-flex h-10 w-10 items-center justify-center rounded-full">
                      <Globe size={18} className="text-[#960e42]" aria-hidden="true" />
                    </span>
                    <p className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
                      {CHOOSE_LANGUAGE.map((label, i) => (
                        <React.Fragment key={label}>
                          {i > 0 && <span aria-hidden="true" className="text-[#960e42]/40">•</span>}
                          <span lang={["en", "ur", "tr"][i]} className="text-[15px] font-semibold tracking-tight text-[#2a0f2e]">
                            {label}
                          </span>
                        </React.Fragment>
                      ))}
                    </p>
                  </div>
                  <div className="grid gap-2.5" role="group" aria-label={CHOOSE_LANGUAGE[0]}>
                    {languages.map(l => (
                      <button
                        key={l.code}
                        type="button"
                        lang={l.code}
                        className={optionBtn}
                        onClick={() => {
                          setPicked(true);
                          onLanguage(l.code);
                          // A signed-in employee doesn't fill the form — they confirm the
                          // details we already know from HR, then see the disclaimer.
                          setPhase(employee ? "verify" : "form");
                        }}
                      >
                        <span>{l.nativeName}</span>
                        <span className="jw-option-arrow flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
                          <ChevronRight size={17} strokeWidth={2.5} className="transition group-hover:translate-x-0.5 rtl:rotate-180" />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mt-7">
                {accountLine}
                <button
                  className={primaryBtn}
                  onClick={() => {
                    // still loading the list: English, as it always was
                    if (!languages) onLanguage("en");
                    setPhase(employee ? "verify" : "form");
                  }}
                >
                  {t.getStarted}
                  <ChevronRight size={18} strokeWidth={2.5} className="transition group-hover:translate-x-0.5" />
                </button>
                </div>
              )}
            </motion.div>
          )}

          {/* Phase 2: Details form */}
          {phase === "form" && (
            <motion.div key="form" {...card} lang={lang} dir={t.dir} className={cardCls}>
              <h2 className="text-2xl font-bold tracking-tight text-[#2a0f2e]">{t.formTitle}</h2>
              <p className="mt-1 text-sm text-zinc-500">{t.formLead}</p>

              <label className="mt-6 block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#760a4e]/70">{t.nameLabel}</span>
                {employee ? (
                  // from their Microsoft account, so it can't be edited here
                  <input type="text" value={employee.name || employee.email || ""} readOnly aria-readonly="true" dir="auto" className={`${inputCls} cursor-default text-zinc-500`} />
                ) : (
                  <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t.namePlaceholder} className={inputCls} autoFocus />
                )}
              </label>

              <p className="jw-chip mt-5 flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-xs leading-relaxed !text-zinc-600">
                <Lock size={14} className="mt-0.5 shrink-0 text-[#960e42]" />
                {t.confidential}
              </p>

              <button className={`${primaryBtn} mt-6`} onClick={handleDetailsNext}>
                {t.continueLabel}
                <ArrowRight size={18} strokeWidth={2.5} className="transition group-hover:translate-x-0.5" />
              </button>
            </motion.div>
          )}

          {/* Phase 2a: Confirm details — a signed-in employee sees the context Jazzmin
              already holds (from Nucleus HR) and confirms it before the disclaimer. */}
          {phase === "verify" && (
            <motion.div key="verify" {...card} lang={lang} dir={t.dir} className={cardCls}>
              <div className="flex items-center gap-3">
                <span className="jw-chip inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl">
                  <ShieldCheck size={20} className="text-[#960e42]" aria-hidden="true" />
                </span>
                <h2 className="text-2xl font-bold leading-tight tracking-tight text-[#2a0f2e]">{t.verifyTitle}</h2>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-zinc-500">{t.verifyLead}</p>

              {ctxLoading ? (
                <div className="mt-6 flex h-[120px] items-center justify-center gap-1.5" role="status" aria-label={t.verifyLoading}>
                  {[0, 1, 2, 3].map(i => (
                    <span key={i} className="wave-bar jw-btn h-6 w-1.5 rounded-full" />
                  ))}
                </div>
              ) : detailRows.length ? (
                <div className="mt-5 grid max-h-[40vh] gap-2 overflow-y-auto pr-0.5">
                  {detailRows.map(({ key, icon: Icon, label, value }) => (
                    <div key={key} className="jw-glass flex items-center gap-3 rounded-2xl px-3.5 py-3">
                      <span className="jw-chip inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                        <Icon size={16} className="text-[#960e42]" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#760a4e]/70">{label}</span>
                        <span className="block truncate text-[15px] font-semibold text-zinc-800" dir="auto">{value}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="jw-chip mt-5 rounded-2xl px-3.5 py-3 text-sm leading-relaxed !text-zinc-600">{t.verifyUnavailable}</p>
              )}

              {!ctxLoading && detailRows.length > 0 && (
                <p className="mt-4 text-xs leading-relaxed text-zinc-400">{t.verifyMismatch}</p>
              )}

              <div className="mt-6 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPhase("intro")}
                  className="jw-glass rounded-full px-5 py-3.5 text-[15px] font-semibold text-zinc-600 transition hover:text-zinc-900"
                >
                  {t.disclaimerBack}
                </button>
                <button className={primaryBtn} onClick={() => setPhase("disclaimer")}>
                  {t.verifyConfirm}
                  <ArrowRight size={18} strokeWidth={2.5} className="transition group-hover:translate-x-0.5" />
                </button>
              </div>
            </motion.div>
          )}

          {/* Phase 2b: AI disclaimer — must be acknowledged before the interview starts */}
          {phase === "disclaimer" && (
            <motion.div key="disclaimer" {...card} lang={lang} dir={t.dir} className={cardCls}>
              <div
                className="max-h-[44vh] space-y-3 overflow-y-auto rounded-2xl bg-white/60 p-4 text-[15px] leading-relaxed text-justify hyphens-auto text-zinc-700 ring-1 ring-black/5 sm:p-5"
                lang={lang}
                dir={t.dir}
                tabIndex={0}
              >
                {((t.disclaimer && t.disclaimer.length ? t.disclaimer : DISCLAIMER_PARAGRAPHS_EN)).map((para, i) => (
                  <p key={i}>{para}</p>
                ))}
              </div>
              <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl p-1 text-sm font-medium text-zinc-700">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={e => setAgreed(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#960e42]"
                />
                <span>{t.disclaimerAgree}</span>
              </label>
              <div className="mt-6 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPhase(employee ? "verify" : "form")}
                  className="jw-glass rounded-full px-5 py-3.5 text-[15px] font-semibold text-zinc-600 transition hover:text-zinc-900"
                >
                  {t.disclaimerBack}
                </button>
                <button
                  className={primaryBtn}
                  onClick={handleConnect}
                  disabled={!agreed}
                  aria-disabled={!agreed}
                >
                  {t.disclaimerNext}
                  <ArrowRight size={18} strokeWidth={2.5} className="transition group-hover:translate-x-0.5" />
                </button>
              </div>
            </motion.div>
          )}

          {/* Phase 3 & 4: Connecting, speaking, ready */}
          {(phase === "connecting" || phase === "speaking" || phase === "ready") && (
            <motion.div key="status" {...card} lang={lang} dir={t.dir} className={cardCls}>
              {(phase === "connecting" || phase === "speaking") && (
                <div>
                  <div className="flex h-10 items-center gap-1.5" aria-hidden="true">
                    {[0, 1, 2, 3].map(i => (
                      <span key={i} className="wave-bar jw-btn h-8 w-1.5 rounded-full" />
                    ))}
                  </div>
                  <h3 className="mt-5 text-xl font-bold tracking-tight text-[#2a0f2e]">
                    {phase === "connecting" ? t.connectingTitle : t.speakingTitle}
                  </h3>
                  <p className="mt-1 text-sm text-zinc-500">
                    {phase === "connecting" ? t.connectingLead : t.speakingLead}
                  </p>
                  <button className={`${primaryBtn} mt-6`} disabled>
                    {phase === "connecting" ? t.connectingButton : t.speakingButton}
                  </button>
                </div>
              )}

              {phase === "ready" && startError && (
                <div>
                  <h3 className="text-xl font-bold tracking-tight text-[#2a0f2e]">{t.wrongTitle}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{startError}</p>
                  {startErrorKind === "signin" ? (
                    <button className={`${primaryBtn} mt-6`} disabled={leaving} onClick={() => goSignIn(onSignIn)} autoFocus>
                      {t.signInAgain}
                    </button>
                  ) : startErrorKind === "other" ? (
                    <button className={`${primaryBtn} mt-6`} onClick={() => setPhase(employee ? "verify" : "form")} autoFocus>
                      {t.tryAgain}
                    </button>
                  ) : null}
                </div>
              )}

              {phase === "ready" && !startError && (
                <div>
                  <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50/90 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-700 ring-1 ring-emerald-100">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    {t.audioConnected}
                  </span>
                  <h3 className="mt-5 text-xl font-bold tracking-tight text-[#2a0f2e]">{t.readyTitle}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{t.readyLead}</p>
                  <button className={`${primaryBtn} mt-6`} onClick={advance} autoFocus>
                    {t.begin}
                    <ChevronRight size={18} strokeWidth={2.5} className="transition group-hover:translate-x-0.5" />
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
