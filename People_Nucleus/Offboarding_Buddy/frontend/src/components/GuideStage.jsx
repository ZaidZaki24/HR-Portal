import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, CheckCircle2, Download, Globe, Mail, Phone, RotateCcw } from "lucide-react";
import { EASE_OUT } from "../motion.js";
import { useLanguage, STRINGS, SPEECH, loadLanguageFont } from "../i18n.js";
import PaneAmbience from "./PaneAmbience.jsx";
import { guideFor, GUIDE_PDF, GUIDE_PDF_NAME } from "../offboardingGuide.js";

/**
 * The off-boarding guide, after the exit interview. Jazzmin comes back on screen
 * and walks the employee through every step of the official guide, one at a time,
 * in the interview's language and with the interview's voice (English: Tara,
 * Urdu: Nisha, Turkish: Layla). Each card shows the guide's words; in Urdu and
 * Turkish the PDF's exact English sentence is shown under the translation as the
 * official wording. At the end the PDF itself can be downloaded.
 *
 * `avatar` is the same Anam hook as the interview; the guide starts a fresh
 * session (restart) because the interview's video was unmounted with the closing
 * screens. If the avatar can't connect, the browser's own voice reads instead.
 */

// the browser's voice, when the avatar isn't available
function browserSpeak(text, speechLang) {
  return new Promise(resolve => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = speechLang || "en-US";
    u.rate = 1.0;
    u.onend = resolve;
    u.onerror = resolve;
    window.speechSynthesis.speak(u);
    setTimeout(resolve, Math.min(5000 + text.split(/\s+/).length * 450, 45000));
  });
}

// The candidate can switch the guide's language (and Jazzmin's voice) at any time.
// Shown only when more than one language is offered.
function LangSwitch({ value, langs, onChange }) {
  if (!Array.isArray(langs) || langs.length < 2) return null;
  return (
    <div className="jw-glass inline-flex shrink-0 items-center gap-0.5 rounded-full py-1 pl-2 pr-1" role="group" aria-label="Guide language">
      <Globe size={13} className="text-[#760a4e]/70" aria-hidden="true" />
      {langs.map(l => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          onClick={() => onChange(l.code)}
          aria-pressed={value === l.code}
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none transition ${value === l.code ? "bg-[#760a4e] text-white" : "text-[#760a4e] hover:bg-[#760a4e]/10"}`}
        >
          {l.nativeName || l.code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function Progress({ g, index, onDone, langSwitch }) {
  const last = g.slides.length;
  const done = Math.max(0, Math.min(index, last));
  return (
    <div className="absolute inset-x-0 top-0 z-[5] flex items-center justify-between gap-4 px-[clamp(22px,4.5vw,60px)] pt-6" role="progressbar" aria-label={g.ui.progress} aria-valuemin={0} aria-valuemax={last} aria-valuenow={done}>
      <div className="jw-glass inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5">
        <span className="jw-dot h-1.5 w-1.5 rounded-full" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#760a4e]">{g.ui.progress}</span>
      </div>
      <div className="flex max-w-sm flex-1 items-center gap-1.5">
        {g.sections.map(sec => {
          const first = g.slides.findIndex(s => s.section.key === sec.key);
          const count = sec.items.length;
          // the item on screen counts as under way
          const filled = index >= last ? 1 : Math.max(0, Math.min((index + 1 - first) / count, 1));
          const active = index >= first && index < first + count;
          return (
            <div key={sec.key} title={`${sec.label}: ${sec.title}`} className={`h-1.5 overflow-hidden rounded-full ${active ? "bg-[#960e42]/15" : "bg-[#760a4e]/10"}`} style={{ flex: count }}>
              <div className={`h-full rounded-full transition-[width] duration-700 ${index >= first + count ? "bg-[#760a4e]" : "jw-progress"}`} style={{ width: `${filled * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {langSwitch}
        {index >= last ? (
          <button type="button" data-action="done" onClick={onDone} className="jw-btn inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-semibold" aria-label={g.ui.doneAria}>
            <CheckCircle2 size={14} /> {g.ui.done}
          </button>
        ) : (
          <div className="jw-dark-pill shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium text-white/80">
            {index < 0 ? g.ui.items(last) : g.ui.nOf(index + 1, last)}
          </div>
        )}
      </div>
    </div>
  );
}

function ContactList({ contacts }) {
  return (
    <ul className="grid gap-2.5">
      {contacts.map(c => (
        <li key={c.email} className="jw-glass grid gap-1.5 rounded-2xl px-4 py-3">
          <span className="flex items-center gap-3">
            {c.regionLabel && <span className="jw-chip inline-flex min-w-[72px] justify-center rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider">{c.regionLabel}</span>}
            {/* names, emails and numbers exactly as in the PDF, in any language */}
            <span className="text-[15px] font-semibold text-[#2a0f2e]" dir="ltr">{c.name}</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-5 gap-y-1" dir="ltr">
            <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 text-sm text-zinc-600 underline-offset-2 hover:text-[#960e42] hover:underline">
              <Mail size={14} className="text-[#960e42]" /> {c.email}
            </a>
            <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 text-sm tabular-nums text-zinc-600 underline-offset-2 hover:text-[#960e42] hover:underline">
              <Phone size={14} className="text-[#960e42]" /> {c.phone}
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function GuideStage({ avatar, onDone, region, languages }) {
  // The guide starts in the interview's language, but the candidate can switch it
  // (and Jazzmin's voice) at any time from the top bar — so the language is local
  // state here, and the strings/voice/guide all follow it.
  const { lang: interviewLang } = useLanguage();
  const [uiLang, setUiLang] = useState(interviewLang);
  const t = STRINGS[uiLang] || STRINGS.en;
  const speech = SPEECH[uiLang] || SPEECH.en;
  const g = useMemo(() => guideFor(uiLang, region), [uiLang, region]);
  const LAST = g.slides.length; // index of the closing screen; -1 is the start screen
  const [index, setIndex] = useState(-1);
  const [talking, setTalking] = useState(false);
  const [started, setStarted] = useState(false);
  const turnRef = useRef(0);
  const statusRef = useRef(avatar.status);
  statusRef.current = avatar.status;
  // After a language switch, the line to re-speak once the new voice is ready.
  const pendingRef = useRef(null);

  // Jazzmin reconnects for the guide in the interview's language, with its voice.
  useEffect(() => {
    avatar.restart(g.lang);
    return () => {
      turnRef.current++;
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Switch the guide's language and Jazzmin's voice. She picks up on the same line
  // in the new language once her new voice has reconnected (browser voice if it can't).
  function changeLang(next) {
    if (next === uiLang) return;
    turnRef.current++; // cancel any utterance in flight
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    setTalking(false);
    loadLanguageFont(next);
    setUiLang(next);
    avatar.restart(next);
    if (started) {
      const ng = guideFor(next, region);
      pendingRef.current = index < 0 ? ng.intro : index >= LAST ? ng.end : ng.slides[index].say;
    }
  }

  // Speak the pending line once the (re)connected voice is ready — or straight away
  // through the browser voice if the avatar failed to reconnect.
  useEffect(() => {
    if (pendingRef.current == null) return;
    if (avatar.status === "ready" || avatar.status === "failed") {
      const text = pendingRef.current;
      pendingRef.current = null;
      speak(text);
    }
  }, [avatar.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const joining = avatar.status === "connecting" || avatar.status === "idle";

  async function speak(text) {
    const turn = ++turnRef.current;
    setTalking(true);
    try {
      const spoken = statusRef.current === "ready" ? await avatar.say(text) : false;
      if (!spoken && turn === turnRef.current) await browserSpeak(text, speech.speechLang);
    } finally {
      if (turn === turnRef.current) setTalking(false);
    }
  }

  function go(next) {
    setIndex(next);
    speak(next < 0 ? g.intro : next >= LAST ? g.end : g.slides[next].say);
  }

  // The click is the gesture that lets her be heard; she introduces the guide,
  // then goes straight into the first step.
  async function begin() {
    setStarted(true);
    await avatar.enableAudio();
    await speak(g.intro);
    go(0);
  }

  const slide = index >= 0 && index < LAST ? g.slides[index] : null;
  const spokenNow = index < 0 ? g.intro : slide ? slide.say : g.end;
  // arrows point the way the page reads (right to left in Urdu)
  const flip = t.dir === "rtl" ? "rotate-180" : "";

  return (
    <div className="relative flex w-full flex-col px-[clamp(22px,4.5vw,60px)] pb-10 pt-[88px]" lang={g.lang} dir={t.dir}>
      <PaneAmbience />
      <Progress g={g} index={index} onDone={onDone} langSwitch={<LangSwitch value={uiLang} langs={languages} onChange={changeLang} />} />

      <div className="relative z-[1] flex min-h-0 flex-1 flex-col justify-center">
        <AnimatePresence mode="wait">
          {index < 0 ? (
            <motion.div key="start" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.5, ease: EASE_OUT }} className="max-w-[640px]">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75">{g.ui.startEyebrow}</p>
              <h1 className={`${g.lang === "ur" ? "mt-8" : "mt-3"} text-[clamp(26px,2.8vw,38px)] font-bold leading-[1.15] tracking-tight text-[#2a0f2e]`}>{g.title}</h1>
              <p className="mt-3 text-[16px] leading-relaxed text-zinc-600">{g.subtitle}</p>
              <div className="jw-card mt-7 rounded-[28px] p-6">
                {started ? (
                  <div className="flex h-[52px] items-center justify-center gap-1.5" aria-label={g.ui.introducing} role="status">
                    {[0, 1, 2, 3].map(i => (
                      <span key={i} className="wave-bar jw-btn h-6 w-1.5 rounded-full" />
                    ))}
                  </div>
                ) : (
                  <>
                    <p className="text-[15px] leading-relaxed text-zinc-700">{g.ui.startCard}</p>
                    <button type="button" data-action="start" className="jw-btn mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3.5 text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-60" disabled={joining} onClick={begin}>
                      {joining ? t.avatarJoining : g.ui.start}
                      {!joining && <ArrowRight size={18} strokeWidth={2.5} className={flip} />}
                    </button>
                  </>
                )}
              </div>
            </motion.div>
          ) : slide ? (
            <motion.div key={slide.key} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.45, ease: EASE_OUT }} className="max-w-[720px]">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75">
                {slide.section.label}
                {slide.section.label !== slide.section.title ? ` · ${slide.section.title}` : ""}
              </p>
              <h1 className={`${g.lang === "ur" ? "mt-10" : "mt-2"} text-[clamp(26px,2.8vw,38px)] font-bold leading-[1.15] tracking-tight text-[#2a0f2e]`}>{slide.title}</h1>

              {/* the guide's own words */}
              <div className="jw-card mt-6 rounded-[24px] p-5">
                <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#760a4e]/70">{g.ui.fromGuide}</p>
                {slide.text && <p className="text-[16px] font-medium leading-relaxed text-[#2a0f2e]">{slide.text}</p>}
                {slide.official && (
                  <div className="mt-3 border-t border-[#760a4e]/10 pt-3" lang="en" dir="ltr">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#760a4e]/60">{g.ui.official}</p>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-zinc-500">{slide.official}</p>
                  </div>
                )}
                {slide.contacts && <ContactList contacts={slide.contacts} />}
              </div>
            </motion.div>
          ) : (
            <motion.div key="end" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease: EASE_OUT }} className="max-w-[720px]">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#760a4e]/75">{g.ui.allSet}</p>
              <h1 className={`${g.lang === "ur" ? "mt-10" : "mt-2"} text-[clamp(26px,2.8vw,38px)] font-bold leading-[1.15] tracking-tight text-[#2a0f2e]`}>{g.ui.checklist}</h1>
              <div className="jw-card mt-6 grid gap-4 rounded-[24px] p-5 sm:grid-cols-2">
                {g.sections.map(sec => (
                  <div key={sec.key}>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#760a4e]/75">{sec.label}</p>
                    {sec.label !== sec.title && <p className="text-sm font-semibold text-[#2a0f2e]">{sec.title}</p>}
                    <ul className="mt-1.5 grid gap-1">
                      {(sec.label === sec.title ? sec.items.flatMap(it => (it.contacts || []).map(c => ({ key: c.email, title: c.name }))) : sec.items).map(it => (
                        <li key={it.key} className="flex items-start gap-2 text-sm text-zinc-600">
                          <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#960e42]" /> {it.title}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <div className="mt-6">
                <a href={GUIDE_PDF} download={GUIDE_PDF_NAME} data-action="download" className="jw-btn group inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-[15px] font-semibold">
                  <Download size={18} strokeWidth={2.3} /> {g.ui.downloadGuide}
                </a>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* controls */}
      {index >= 0 && (
        <div className="relative flex w-full flex-none flex-col items-center pt-5">
          <div className="jw-dock flex items-center gap-2 rounded-full p-2">
            <button type="button" data-action="back" className="flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-35" disabled={talking || index === 0} onClick={() => go(index - 1)}>
              <ArrowLeft size={16} className={flip} /> {g.ui.back}
            </button>
            <button type="button" data-action="repeat" className="flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-35" disabled={talking} onClick={() => speak(spokenNow)}>
              <RotateCcw size={15} /> {g.ui.repeat}
            </button>
            {index < LAST ? (
              <button type="button" data-action="next" className="flex h-11 items-center gap-1.5 rounded-full bg-gradient-to-br from-[#e02224] via-[#b5122e] to-[#960e42] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_18px_-6px_rgba(224,34,36,0.6)] transition hover:brightness-110 disabled:opacity-40" disabled={talking} onClick={() => go(index + 1)}>
                {index === LAST - 1 ? g.ui.finish : g.ui.next} <ArrowRight size={16} className={flip} />
              </button>
            ) : (
              <a href={GUIDE_PDF} download={GUIDE_PDF_NAME} className="flex h-11 items-center gap-1.5 rounded-full bg-gradient-to-br from-[#e02224] via-[#b5122e] to-[#960e42] px-5 text-sm font-semibold text-white transition hover:brightness-110">
                <Download size={16} /> {g.ui.downloadPdf}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
