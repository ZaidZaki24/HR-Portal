import React, { useState, useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Clock } from "lucide-react";
import WelcomeStage from "./components/WelcomeStage.jsx";
import ChatStage from "./components/ChatStage.jsx";
import TransitionStage from "./components/TransitionStage.jsx";
import DoneStage from "./components/DoneStage.jsx";
import TimedOutStage from "./components/TimedOutStage.jsx";
import GuideStage from "./components/GuideStage.jsx";
import GoodbyeStage from "./components/GoodbyeStage.jsx";
import AdminApp from "./components/AdminApp.jsx";
import AvatarPane from "./components/AvatarPane.jsx";
import StoryProgress from "./components/StoryProgress.jsx";
import { useAnamAvatar } from "./anamAvatar.js";
import { api, hasSso, setSsoToken } from "./api.js";
import { LanguageContext, STRINGS, loadLanguageFont } from "./i18n.js";
import { nucleusOpenOffboarding } from "./nucleus.js";
import { describeMicrosoftError, initMicrosoft, microsoftAccount, signInWithMicrosoft, signOutMicrosoft } from "./msAuth.js";

// The transition beat follows the conversation's overall trend, not the last turn.
function dominantSentiment(list) {
  if (!list.length) return "neutral";
  const counts = list.reduce((acc, s) => ({ ...acc, [s]: (acc[s] || 0) + 1 }), {});
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

function LiveTimer({ activeSecondsRef, title }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const int = setInterval(() => setSeconds(Math.round(activeSecondsRef.current)), 1000);
    return () => clearInterval(int);
  }, [activeSecondsRef]);

  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return (
    <div
      className="jw-glass absolute bottom-6 right-7 z-10 inline-flex select-none items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold tabular-nums text-zinc-600"
      title={title}
    >
      <Clock size={13} strokeWidth={2.2} aria-hidden="true" className="text-[#960e42]" />
      <span>{m}:{s.toString().padStart(2, "0")}</span>
    </div>
  );
}

function Interview() {
  const [stage, setStage] = useState("welcome");
  const [session, setSession] = useState(null);
  const [farewell, setFarewell] = useState(null);
  // the consent gate's lines, for the employee to approve or withhold on the last screen
  const [consent, setConsent] = useState([]);
  // The conversation is the whole interview, so completion is kicked off the
  // moment it ends and runs behind the transition beat.
  const [finishing, setFinishing] = useState(false);
  const [sentimentLog, setSentimentLog] = useState([]);
  const [progress, setProgress] = useState(null);
  
  const activeSecondsRef = useRef(0);

  /* The interview language, fixed once chosen. The backend says which languages
     are switched on; with only English (the default), nothing asks and English
     is used straight away, exactly as before. A link can preselect one with
     ?lang=ur. Until a language is known the avatar doesn't connect, because her
     voice depends on it. */
  const [languages, setLanguages] = useState(null);
  const [lang, setLang] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api
      .languages()
      .then(r => (r && Array.isArray(r.languages) && r.languages.length ? r.languages : [{ code: "en" }]))
      .catch(() => [{ code: "en" }])
      .then(list => {
        if (cancelled) return;
        setLanguages(list);
        // the picker itself shows "اردو", so its font is needed before anyone picks
        if (list.some(l => l.code === "ur")) loadLanguageFont("ur");
        const wanted = new URLSearchParams(window.location.search).get("lang");
        if (list.length === 1) setLang(list[0].code);
        else if (wanted && list.some(l => l.code === wanted)) chooseLanguage(wanted);
      });
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* Employees sign in with Microsoft before anything else, when the backend has it
     switched on. The backend says who they are and whether they have already
     completed an interview; nothing typed on this page can change either. */
  const [signIn, setSignIn] = useState({ checking: true, required: false, employee: null, error: "" });
  useEffect(() => {
    let live = true;
    const settle = next => live && setSignIn({ checking: false, required: true, employee: null, error: "", ...next });
    (async () => {
      // Signed in via the Nucleus hand-off: trust that session, skip Microsoft.
      if (hasSso()) {
        try {
          settle({ employee: await api.employeeMe() });
        } catch (e) {
          setSsoToken("");
          // Back through Nucleus, which signs them in again and reopens Offboarding.
          window.location.replace(nucleusOpenOffboarding());
          return;
        }
        return;
      }
      let config = null;
      try {
        config = await api.interviewAuthConfig();
      } catch (e) {
        // backend unreachable: the start call will say so
        return settle({ required: false });
      }
      if (!config || !config.microsoft) return settle({ required: false });
      try {
        await initMicrosoft(config.microsoft);
      } catch (e) {
        // an Entra error on the way back from Microsoft (wrong account type, blocked, ...)
        return settle({ error: describeMicrosoftError(e) });
      }
      if (!microsoftAccount()) return settle({});
      try {
        settle({ employee: await api.employeeMe() });
      } catch (e) {
        if (e.status === 503) return settle({ error: "Jazzmin couldn't check your sign-in just now. Try again in a minute." });
        await signOutMicrosoft().catch(() => {});
        settle({ error: "Your sign-in couldn't be confirmed. Please sign in again." });
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  const signedIn = !signIn.checking && (!signIn.required || Boolean(signIn.employee && !signIn.employee.alreadyDone));

  async function switchAccount() {
    await signOutMicrosoft().catch(() => {});
    await signInWithMicrosoft();
  }

  function chooseLanguage(code) {
    loadLanguageFont(code);
    setLang(code);
  }
  const t = STRINGS[lang] || STRINGS.en;

  useEffect(() => {
    if (stage !== "chat") return;
    let lastTick = Date.now();
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && !document.hidden) {
        const now = Date.now();
        activeSecondsRef.current += (now - lastTick) / 1000;
        lastTick = now;
      }
    }, 1000);

    const handleVisibility = () => {
      if (!document.hidden) {
        lastTick = Date.now();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [stage]);

  /* Hoisted deliberately. Jazzmin greets on the welcome screen and then conducts
     the interview; owning the connection here means her <video> is never
     unmounted between the two, so the WebRTC stream — and whatever she is
     mid-sentence on — survives the pane opening from full-bleed to half. */
  const avatar = useAnamAvatar({ enabled: Boolean(lang) && signedIn, language: lang || "en" });

  const trend = dominantSentiment(sentimentLog);

  // Wrap-up, the exit button and the idle timeout can race; only the first ends the session.
  const endedRef = useRef(false);

  function finishInterview() {
    if (endedRef.current) return;
    endedRef.current = true;
    setStage("transition");
    setFinishing(true);
    api
      .complete(session.sessionId, { activeDurationSeconds: Math.round(activeSecondsRef.current) })
      .then(res => {
        setFarewell(res && res.farewellNote);
        setConsent(Array.isArray(res && res.consent) ? res.consent : []);
      })
      .catch(e => console.error("complete failed", e))
      .finally(() => setFinishing(false));
  }

  // No answer for two minutes: end the session, keep what was said, and close
  // the avatar stream so an abandoned tab isn't left running.
  function timeoutInterview() {
    if (endedRef.current) return;
    endedRef.current = true;
    avatar.stop();
    setStage("timedout");
    api
      .complete(session.sessionId, { endReason: "timeout", activeDurationSeconds: Math.round(activeSecondsRef.current) })
      .catch(e => console.error("timeout complete failed", e));
  }

  const inLanguage = node => <LanguageContext.Provider value={lang || "en"}>{node}</LanguageContext.Provider>;

  // Once she's done talking the shell is retired and the closing beats take the
  // full screen to themselves.
  if (stage === "transition") {
    return inLanguage(<TransitionStage sentiment={trend} onNext={() => setStage("done")} />);
  }
  /* The off-boarding guide, after the farewell: Jazzmin is back on screen (a fresh
     avatar session, see GuideStage) and walks through the official guide in the
     interview's language and voice. */
  if (stage === "guide") {
    return inLanguage(
      <>
        <div className="shell jw-emp" data-stage="guide">
          <section className="pane pane-avatar">
            <AvatarPane status={avatar.status} speaking={avatar.speaking} />
          </section>
          <section className="pane pane-content jw-canvas">
            <GuideStage
              avatar={avatar}
              languages={languages}
              region={session && session.region}
              onDone={() => {
                // she has said goodbye: close her stream and show the closing screen
                avatar.stop();
                setStage("goodbye");
              }}
            />
          </section>
        </div>
      </>
    );
  }
  if (stage === "goodbye") {
    return inLanguage(<GoodbyeStage />);
  }
  if (stage === "timedout") {
    return inLanguage(<TimedOutStage />);
  }
  if (stage === "done") {
    return inLanguage(finishing ? (
      <div className="jw-emp jw-canvas flex min-h-screen flex-col items-center justify-center gap-6">
        <div className="h-1 w-[min(320px,60vw)] overflow-hidden rounded-full bg-[#760a4e]/10" aria-hidden="true">
          <motion.div
            className="h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-[#960e42] to-transparent"
            animate={{ x: ["-100%", "200%"] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
          />
        </div>
        <p className="text-sm font-medium text-zinc-600" lang={lang || "en"} dir={t.dir}>{t.writingNote}</p>
      </div>
    ) : (
      <DoneStage farewell={farewell} consent={consent} sessionId={session && session.sessionId} onGuide={() => setStage("guide")} />
    ));
  }

  return inLanguage(
    <div className="shell jw-emp" data-stage={stage}>
      <section className="pane pane-avatar">
        <AvatarPane status={avatar.status} speaking={avatar.speaking} />
        <AnimatePresence>
          {stage === "welcome" && (
            <motion.div
              key="welcome"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.35 } }}
              transition={{ duration: 0.8 }}
              style={{ position: "absolute", inset: 0 }}
            >
              <WelcomeStage
                avatar={avatar}
                languages={languages}
                onLanguage={chooseLanguage}
                signIn={signIn}
                onSignIn={signInWithMicrosoft}
                onSwitchAccount={switchAccount}
                onBegin={s => {
                  setSession(s);
                  setStage("chat");
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <section className="pane pane-content jw-canvas">
        {stage === "chat" && (
          <>
            <LiveTimer activeSecondsRef={activeSecondsRef} title={t.duration} />
            <StoryProgress progress={progress} />
            <ChatStage
              session={session}
              avatar={avatar}
              onSentiment={tag => setSentimentLog(log => [...log, tag])}
              onProgress={setProgress}
              onDone={finishInterview}
              onTimeout={timeoutInterview}
            />
          </>
        )}
      </section>
    </div>
  );
}

export default function App() {
  if (window.location.pathname.startsWith("/admin")) {
    return <AdminApp />;
  }
  return <Interview />;
}
