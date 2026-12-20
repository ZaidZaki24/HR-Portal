import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "../api.js";
import { fixBrandNames } from "../vocabulary.js";
import { useLanguage } from "../i18n.js";
import QuestionReveal from "./QuestionReveal.jsx";
import QuestionMotif from "./QuestionMotif.jsx";
import PaneAmbience from "./PaneAmbience.jsx";
import DockWaveform from "./DockWaveform.jsx";
import { EASE_OUT } from "../motion.js";
import { LogOut, MessageSquareText, Mic, Pencil, SendHorizontal, X } from "lucide-react";

const SpeechRecognitionImpl =
  typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
const speechSynthesisSupported = typeof window !== "undefined" && "speechSynthesis" in window;
const VOICE_SUPPORTED =
  typeof window !== "undefined" &&
  (!!SpeechRecognitionImpl || (typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia));

// The session ends if the employee gives no answer for this long after Jazzmin asks.
const IDLE_TIMEOUT_MS = 2 * 60 * 1000;
// "Still there?" shows this long before the timeout.
const IDLE_WARNING_MS = 30 * 1000;

/* Without the browser's live recogniser (Urdu, Turkish) no words arrive to time a
   pause from, so it is read from the mic level instead: once they have spoken,
   this long under the speaking level submits the answer, as a pause does in English. */
const PAUSE_TO_SUBMIT_MS = 3000;

/**
 * Screen 2: Live Interview & Interactive Voice Stage
 *
 * Upgraded with hands-free Auto-speak (Voice Activity Detection):
 * - Microphone automatically starts listening after Jazzmin finishes asking each question.
 * - Live real-time transcription and animated audio equalizer dock.
 * - Silence detection (4.0s pause) automatically ends user turn and submits to Jazzmin.
 * - Floating dock matching the Perspective AI Agent reference:
 *   Equalizer waveform + Pencil (typing toggle) + Blue Chat (transcript toggle) + Mic + Close ('X').
 */
export default function ChatStage({ session, avatar, onDone, onTimeout, onSentiment, onProgress }) {
  const { lang, t, speech } = useLanguage();
  const [question, setQuestion] = useState({ id: "q1", text: session.firstQuestion, n: 1 });
  const [topicKey, setTopicKey] = useState(session.topicKey || "primary");
  const [lastAnswer, setLastAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [interim, setInterim] = useState("");
  const [slowTurn, setSlowTurn] = useState(false);
  const [finished, setFinished] = useState(false);
  const [progress, setProgress] = useState(session.progress || null);
  const [analyser, setAnalyser] = useState(null);

  // Tap-to-speak & interactive features
  const [showTranscript, setShowTranscript] = useState(false);
  const [showTextInput, setShowTextInput] = useState(false);
  const [typedText, setTypedText] = useState("");
  const [showExitModal, setShowExitModal] = useState(false);
  const [idleWarning, setIdleWarning] = useState(false);
  // Bumped by anything the employee does; restarts the idle clock.
  const [lastActivity, setLastActivity] = useState(() => Date.now());
  const [dialogue, setDialogue] = useState([
    {
      role: "jazzmin",
      text: session.firstQuestion,
      id: "q1",
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    }
  ]);

  const recognitionRef = useRef(null);
  const audioCtxRef = useRef(null);
  const streamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const spokenIdRef = useRef(null);
  const qNumRef = useRef(1);
  // Server id of the question on screen, sent with each answer so a retry can't store it twice.
  const questionIdRef = useRef(session.questionId || null);
  const speakGuardRef = useRef(null);
  const finalTranscriptRef = useRef("");
  const interimTranscriptRef = useRef("");
  const userStoppedRef = useRef(false);
  const restartCountRef = useRef(0);
  const fatalMicErrorRef = useRef(false);
  const engineIdleRef = useRef(false);
  const restartTimerRef = useRef(null);
  const finishedTurnRef = useRef(false);
  const finalIdRef = useRef(null);

  // VAD Silence timer ref
  const silenceTimerRef = useRef(null);
  // mic-level pause detection, for languages without the live recogniser
  const levelTimerRef = useRef(null);

  const sendingRef = useRef(false);
  sendingRef.current = sending;

  const listeningRef = useRef(false);
  listeningRef.current = listening;

  const finishedRef = useRef(false);
  finishedRef.current = finished;

  const startListeningRef = useRef(null);
  const timeOutRef = useRef(null);

  const markActive = useCallback(() => setLastActivity(Date.now()), []);

  useEffect(() => {
    if (session.sentimentTag) onSentiment?.(session.sentimentTag);
    if (session.progress) onProgress?.(session.progress);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sending) {
      setSlowTurn(false);
      return undefined;
    }
    const t = setTimeout(() => setSlowTurn(true), 7000);
    return () => clearTimeout(t);
  }, [sending]);

  function stopLevelWatch() {
    if (levelTimerRef.current) clearInterval(levelTimerRef.current);
    levelTimerRef.current = null;
  }

  function watchForPause(ctx, source) {
    stopLevelWatch();
    const node = ctx.createAnalyser();
    node.fftSize = 2048;
    source.connect(node);
    const samples = new Float32Array(node.fftSize);
    let floor = Infinity; // the quietest the room gets
    let heard = false;
    let lastVoice = Date.now();
    let lastMarked = 0;
    levelTimerRef.current = setInterval(() => {
      if (!listeningRef.current || finishedTurnRef.current) return stopLevelWatch();
      node.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const level = Math.sqrt(sum / samples.length);
      floor = Math.max(0.002, Math.min(floor, level));
      const now = Date.now();
      if (level > Math.max(0.015, floor * 4)) {
        heard = true;
        lastVoice = now;
        if (now - lastMarked > 2000) {
          lastMarked = now;
          markActive();
        }
      } else if (heard && now - lastVoice > PAUSE_TO_SUBMIT_MS) {
        stopLevelWatch();
        stopListening();
      }
    }, 100);
  }

  function stopMeter() {
    stopLevelWatch();
    setAnalyser(null);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }

  /* Browser speech synthesis fallback */
  const speakFallback = useCallback((text, onFinish) => {
    if (!speechSynthesisSupported) {
      onFinish?.();
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    if (speech.speechLang) utter.lang = speech.speechLang;
    utter.rate = 1.02;
    utter.pitch = 1.0;

    const words = (text || "").split(/\s+/).filter(Boolean).length;
    const maxMs = Math.min(4000 + words * 500, 30000);

    // onend, onerror and the guard timer can all fire for one utterance; only the first counts.
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (speakGuardRef.current) clearTimeout(speakGuardRef.current);
      speakGuardRef.current = null;
      setAiSpeaking(false);
      onFinish?.();
    };

    const armGuard = () => {
      if (speakGuardRef.current) clearTimeout(speakGuardRef.current);
      speakGuardRef.current = setTimeout(finish, maxMs);
    };

    utter.onstart = () => {
      setAiSpeaking(true);
      armGuard();
    };
    utter.onend = finish;
    utter.onerror = finish;
    window.speechSynthesis.speak(utter);
    armGuard();
  }, [speech.speechLang]);

  // Submit turn to backend
  async function send(text) {
    const t = fixBrandNames((text || "").trim());
    if (!t || sendingRef.current) return;
    window.speechSynthesis?.cancel();
    setAiSpeaking(false);
    setLastAnswer(t);
    setSending(true);
    sendingRef.current = true;
    setError("");

    // Record turn in transcript dialogue
    const answerId = `a${Date.now()}`;
    setDialogue(prev => [
      ...prev,
      {
        role: "candidate",
        text: t,
        id: answerId,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      }
    ]);

    let res;
    try {
      res = await api.sendMessage(session.sessionId, t, questionIdRef.current);
    } catch (e) {
      console.warn(e);
      // The answer wasn't stored, so it shouldn't linger in the transcript either.
      setDialogue(prev => prev.filter(d => d.id !== answerId));
      // 409 + current: Jazzmin had already moved on (an earlier send went through but
      // its response was lost). Pick up from her actual latest question.
      if (e.status === 409 && e.body?.current) res = e.body.current;
      else {
        setError(e.status === 409 ? t.ended : t.unreachable);
        setSending(false);
        sendingRef.current = false;
        return;
      }
    }

    try {
      questionIdRef.current = res.questionId || null;
      qNumRef.current += 1;

      // Reset all turn flags for the new question
      finishedTurnRef.current = false;
      userStoppedRef.current = false;
      finalTranscriptRef.current = "";
      interimTranscriptRef.current = "";
      setInterim("");

      const nextQ = { id: `q${qNumRef.current}`, text: res.nextQuestion };
      // A redirect re-asks the same question, so it isn't a new question number.
      setQuestion(prev => ({ ...nextQ, n: res.offTopic ? prev.n : prev.n + 1 }));

      setDialogue(prev => [
        ...prev,
        {
          role: "jazzmin",
          text: res.nextQuestion,
          id: nextQ.id,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        }
      ]);

      if (res.topicKey) setTopicKey(res.topicKey);
      if (res.progress) {
        setProgress(res.progress);
        onProgress?.(res.progress);
      }
      if (res.sentimentTag) onSentiment?.(res.sentimentTag);
      if (res.done) {
        setFinished(true);
        finishedRef.current = true;
        finalIdRef.current = `q${qNumRef.current}`;
      }
    } finally {
      setSending(false);
      sendingRef.current = false;
    }
  }

  function cleanUpSession() {
    setListening(false);
    listeningRef.current = false;
    stopMeter();

    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== "inactive") {
          mediaRecorderRef.current.stop();
        }
      } catch (e) {}
      mediaRecorderRef.current = null;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch (e) {}
      recognitionRef.current = null;
    }
  }

  async function finishRecording() {
    if (finishedTurnRef.current) return;
    finishedTurnRef.current = true;

    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    // 1. Check if Web Speech API already captured text in real time
    let spoken = (interimTranscriptRef.current || finalTranscriptRef.current || "").trim();
    finalTranscriptRef.current = "";
    interimTranscriptRef.current = "";

    // 2. If Web Speech returned empty (e.g. Brave blocks speech-api, or network error),
    // transcribe the recorded audio chunks via Groq Whisper!
    const chunks = [...recordedChunksRef.current];
    recordedChunksRef.current = [];

    cleanUpSession();

    if (!spoken && chunks.length > 0) {
      const mime = chunks[0]?.type || "audio/webm";
      const audioBlob = new Blob(chunks, { type: mime });

      if (audioBlob.size > 1500) {
        setTranscribing(true);
        try {
          const res = await api.transcribeAudio(audioBlob, lang);
          spoken = (res.text || "").trim();
        } catch (err) {
          console.warn("Groq Whisper transcription fallback error:", err);
        } finally {
          setTranscribing(false);
        }
      }
    }

    setInterim("");

    if (!spoken) {
      setTranscribing(false);
      finishedTurnRef.current = false;
      if (!fatalMicErrorRef.current) {
        setError(t.didntCatch);
      }
      return;
    }

    setTranscribing(true);
    setTimeout(() => {
      setTranscribing(false);
      send(spoken);
    }, 280);
  }

  function stopListening() {
    userStoppedRef.current = true;
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) {}
    }

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = () => {
        finishRecording();
      };
      try {
        recorder.stop();
      } catch (e) {
        finishRecording();
      }
    } else {
      finishRecording();
    }
  }

  function launchSpeechRecognition() {
    if (!listeningRef.current || userStoppedRef.current || finishedTurnRef.current || sendingRef.current) {
      return;
    }

    // Clean up previous recognition instance
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch (e) {}
      recognitionRef.current = null;
    }

    let recog;
    try {
      recog = new SpeechRecognitionImpl();
    } catch (e) {
      return;
    }

    const navLang = typeof navigator !== "undefined" ? (navigator.languages?.[0] || navigator.language || "en-US") : "en-US";
    recog.lang = (navLang.startsWith("en") || navLang.startsWith("ur")) ? navLang : "en-US";
    recog.interimResults = true;
    recog.continuous = true;
    recog.maxAlternatives = 1;

    let sessionFinal = "";
    let sessionInterim = "";

    recog.onresult = e => {
      let f = "";
      let inter = "";
      for (let i = 0; i < e.results.length; i++) {
        const item = e.results[i];
        if (item.isFinal) {
          f += item[0].transcript + " ";
        } else {
          inter += item[0].transcript + " ";
        }
      }
      sessionFinal = f.trim();
      sessionInterim = inter.trim();

      const combined = fixBrandNames(
        [finalTranscriptRef.current, sessionFinal, sessionInterim]
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()
      );

      interimTranscriptRef.current = combined;
      setInterim(combined);

      // Natural pause detection: auto-submit if candidate stops speaking for 3.8s
      if (combined.length > 0) {
        markActive();
        if (silenceTimerRef.current) {
          clearTimeout(silenceTimerRef.current);
        }
        silenceTimerRef.current = setTimeout(() => {
          if (!finishedTurnRef.current && listeningRef.current) {
            stopListening();
          }
        }, 3800);
      }
    };

    recog.onerror = e => {
      console.warn("speech recognition event:", e.error);
    };

    recog.onend = () => {
      if (sessionFinal) {
        finalTranscriptRef.current = [finalTranscriptRef.current, sessionFinal]
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        sessionFinal = "";
        sessionInterim = "";
      }

      if (userStoppedRef.current) {
        finishRecording();
        return;
      }

      if (finishedTurnRef.current || sendingRef.current) {
        cleanUpSession();
        return;
      }

      if (listeningRef.current) {
        if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
        restartTimerRef.current = setTimeout(() => {
          if (listeningRef.current && !userStoppedRef.current && !finishedTurnRef.current) {
            launchSpeechRecognition();
          }
        }, 60);
        return;
      }

      cleanUpSession();
    };

    recognitionRef.current = recog;
    try {
      recog.start();
    } catch (e) {
      console.warn("Failed to start speech recognition:", e);
    }
  }

  async function startListening() {
    if (listeningRef.current || sendingRef.current || finishedRef.current) return;
    markActive();
    setError("");
    setInterim("");
    finalTranscriptRef.current = "";
    interimTranscriptRef.current = "";
    userStoppedRef.current = false;
    finishedTurnRef.current = false;
    fatalMicErrorRef.current = false;
    recordedChunksRef.current = [];

    window.speechSynthesis?.cancel();
    setAiSpeaking(false);

    try {
      // 1. Acquire microphone stream
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // 2. Setup AudioContext analyser for dynamic waveform visualizer
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const node = ctx.createAnalyser();
        node.fftSize = 64;
        node.smoothingTimeConstant = 0.72;
        source.connect(node);
        setAnalyser(node);
        if (speech.whisperOnly) watchForPause(ctx, source);
      } catch (err) {
        console.warn("Audio meter visualizer error:", err);
      }

      // 3. Setup MediaRecorder for universal STT (Groq Whisper)
      recordedChunksRef.current = [];
      let mimeType = "";
      if (typeof MediaRecorder !== "undefined") {
        if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
          mimeType = "audio/webm;codecs=opus";
        } else if (MediaRecorder.isTypeSupported("audio/webm")) {
          mimeType = "audio/webm";
        } else if (MediaRecorder.isTypeSupported("audio/ogg")) {
          mimeType = "audio/ogg";
        } else if (MediaRecorder.isTypeSupported("audio/mp4")) {
          mimeType = "audio/mp4";
        }
      }

      if (typeof MediaRecorder !== "undefined") {
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorder.ondataavailable = e => {
          if (e.data && e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };
        recorder.start(200);
        mediaRecorderRef.current = recorder;
      }

      setListening(true);
      listeningRef.current = true;

      // 4. Also launch Web Speech API for real-time live preview if supported
      // (not for Urdu or Turkish: their answers go straight to Whisper)
      if (SpeechRecognitionImpl && !speech.whisperOnly) {
        launchSpeechRecognition();
      }
    } catch (err) {
      console.warn("Microphone access error:", err);
      userStoppedRef.current = true;
      fatalMicErrorRef.current = true;
      setListening(false);
      listeningRef.current = false;
      setError(
        err.name === "NotAllowedError" || err.name === "PermissionDeniedError"
          ? t.micBlocked
          : t.noMic
      );
    }
  }

  startListeningRef.current = startListening;

  // Trigger when Jazzmin finishes speaking
  const onJazzminDoneSpeaking = useCallback(() => {
    setAiSpeaking(false);
    const isFinal = finalIdRef.current === question.id;
    if (isFinal) {
      setTimeout(onDone, 1200);
      return;
    }

    // Reset turn flags for the new question turn
    finishedTurnRef.current = false;
    userStoppedRef.current = false;
    finalTranscriptRef.current = "";
    interimTranscriptRef.current = "";
    setInterim("");
  }, [question.id, onDone]);

  /* Conduct question voice flow */
  useEffect(() => {
    if (!question || spokenIdRef.current === question.id) return;
    if (avatar.status === "connecting") return;
    spokenIdRef.current = question.id;

    // Reset turn flags at the moment a new question begins
    finishedTurnRef.current = false;
    userStoppedRef.current = false;
    finalTranscriptRef.current = "";
    interimTranscriptRef.current = "";
    setInterim("");

    // Both paths end in onJazzminDoneSpeaking, which ends the interview after the
    // final line: speakFallback has its own guard timer, so it always finishes.
    if (avatar.status === "ready") {
      setAiSpeaking(true);
      avatar.say(question.text).finally(onJazzminDoneSpeaking);
    } else {
      speakFallback(question.text, onJazzminDoneSpeaking);
    }
  }, [question, avatar.status, avatar.say, speakFallback, onJazzminDoneSpeaking]);

  /* Idle timeout. The clock only runs while it's the employee's turn: not while
     Jazzmin is speaking, not while an answer is being transcribed or sent. Any
     activity (speaking, typing, tapping the dock) restarts it from zero. */
  function timeOut() {
    finishedRef.current = true;
    setFinished(true);
    userStoppedRef.current = true;
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    cleanUpSession();
    window.speechSynthesis?.cancel();
    onTimeout?.();
  }
  timeOutRef.current = timeOut;

  const awaitingAnswer = !finished && !sending && !transcribing && !aiSpeaking;

  useEffect(() => {
    setIdleWarning(false);
    if (!awaitingAnswer) return undefined;
    const warn = setTimeout(() => setIdleWarning(true), IDLE_TIMEOUT_MS - IDLE_WARNING_MS);
    const end = setTimeout(() => timeOutRef.current(), IDLE_TIMEOUT_MS);
    return () => {
      clearTimeout(warn);
      clearTimeout(end);
    };
  }, [awaitingAnswer, lastActivity]);

  useEffect(
    () => () => {
      stopMeter();
      userStoppedRef.current = true;
      if (mediaRecorderRef.current) {
        try { mediaRecorderRef.current.stop(); } catch (e) {}
        mediaRecorderRef.current = null;
      }
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      window.speechSynthesis?.cancel();
      if (speakGuardRef.current) clearTimeout(speakGuardRef.current);
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    },
    []
  );

  function handleManualTextSubmit(e) {
    e.preventDefault();
    if (!typedText.trim() || sending) return;
    const text = typedText.trim();
    setTypedText("");
    setShowTextInput(false);
    send(text);
  }

  const micState = !VOICE_SUPPORTED
    ? "unsupported"
    : listening
      ? "listening"
      : transcribing
        ? "transcribing"
        : sending
          ? "thinking"
          : aiSpeaking
            ? "speaking"
            : "idle";

  const micDisabled = micState === "thinking" || micState === "transcribing" || micState === "speaking";

  const phases = (progress && progress.phases) || [];
  const activePhase = phases.find(p => (p.done || 0) < (p.total || 0)) || phases[phases.length - 1] || null;

  const microcopy =
    !sending && !listening && !transcribing && question.n > 1 && question.n % 2 === 1
      ? t.microcopy[((question.n - 1) / 2 - 1) % t.microcopy.length]
      : null;

  const dockBtn =
    "flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 hover:text-white";

  return (
    <div className="relative flex w-full flex-col px-[clamp(22px,4.5vw,60px)] pb-11 pt-[88px]" lang={lang} dir={t.dir}>
      <PaneAmbience />

      <div className="relative z-[1] flex min-h-0 flex-1 flex-col justify-center">
        <div className="mb-5 h-[130px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={topicKey}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.55, ease: EASE_OUT }}
            >
              <QuestionMotif topicKey={topicKey} phaseKey={activePhase && activePhase.key} />
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex min-h-[120px] items-start">
          <AnimatePresence mode="wait">
            <QuestionReveal key={question.id} text={question.text} dim={sending} />
          </AnimatePresence>
        </div>

        {/* Live speech feedback & interim transcript */}
        <div className="mt-5 flex min-h-[58px] flex-col items-start" aria-live="off">
          <AnimatePresence mode="wait">
            {listening && interim ? (
              <motion.div
                key="interim"
                className="jw-card w-full max-w-[60ch] rounded-3xl p-4"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
              >
                <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#e02224] opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#b5122e]" />
                  </span>
                  <span className="font-semibold text-zinc-700">{t.transcribingVoice}</span>
                  <span className="text-zinc-400">{t.tapOrPause}</span>
                </div>
                <p className="text-[15px] leading-relaxed text-zinc-700">“{interim}”</p>
              </motion.div>
            ) : transcribing || sending ? (
              <motion.div
                key="transcribing-state"
                className="jw-card w-full max-w-[60ch] rounded-3xl p-4"
                initial={{ opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.25, ease: EASE_OUT }}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="flex h-4 items-center gap-[3px]" aria-hidden="true">
                    {[0, 1, 2, 3].map(i => (
                      <span key={i} className="wave-bar jw-btn h-4 w-[3px] rounded-full" />
                    ))}
                  </span>
                  <span className="text-sm font-semibold text-zinc-800">{t.transcribing}</span>
                  <span className="text-xs text-zinc-400">
                    {transcribing ? t.converting : t.analyzing}
                  </span>
                </div>
                {lastAnswer && <p className="mt-2 text-sm italic leading-relaxed text-zinc-500">“{lastAnswer}”</p>}
              </motion.div>
            ) : lastAnswer && !listening ? (
              <motion.p
                key={lastAnswer}
                className="max-w-[60ch] border-s-2 border-[#960e42]/40 ps-4 text-[15px] italic leading-relaxed text-zinc-500"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4, ease: EASE_OUT }}
              >
                “{lastAnswer}”
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      {/* Floating dock */}
      <div className="relative flex w-full flex-none flex-col items-center pt-5">
        <AnimatePresence>
          {showTextInput && (
            <motion.form
              key="text-input"
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.25, ease: EASE_OUT }}
              className="jw-card mb-3 flex w-full max-w-xl items-center gap-2 rounded-full p-1.5 ps-5"
              onSubmit={handleManualTextSubmit}
            >
              <input
                type="text"
                placeholder={t.typePlaceholder}
                value={typedText}
                onChange={e => {
                  setTypedText(e.target.value);
                  markActive();
                }}
                autoFocus
                className="w-full bg-transparent text-[15px] text-zinc-900 outline-none placeholder:text-zinc-400 focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              <button
                type="submit"
                className="jw-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-35 disabled:shadow-none"
                disabled={!typedText.trim() || sending}
                title="Send typed response"
              >
                <SendHorizontal size={17} strokeWidth={2.2} />
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        <div className="jw-dock flex items-center gap-4 rounded-full py-2 pl-5 pr-2">
          <DockWaveform state={micState} analyser={analyser} />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className={`${dockBtn} ${showTextInput ? "!bg-white !text-zinc-900" : ""}`}
              onClick={() => {
                setShowTextInput(v => !v);
                markActive();
              }}
              title={showTextInput ? "Hide typing field" : "Type response"}
              aria-label="Toggle typing field"
            >
              <Pencil size={18} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              className={`${dockBtn} ${showTranscript ? "!bg-white !text-zinc-900" : ""}`}
              onClick={() => {
                setShowTranscript(v => !v);
                markActive();
              }}
              title={showTranscript ? "Close conversation history" : "Open conversation transcript"}
              aria-label="Open transcript"
            >
              <MessageSquareText size={18} strokeWidth={1.9} />
            </button>

            {/* Mic starts recording. While recording it is just the live indicator
                (the separate stop button to its right is how you finish) — a single
                button that both starts and stops confused people. */}
            <button
              type="button"
              className={`flex h-12 w-12 items-center justify-center rounded-full text-white transition disabled:cursor-not-allowed disabled:opacity-40 ${
                listening ? "mic-listening bg-[#e02224] cursor-default" : "bg-gradient-to-br from-[#e02224] via-[#b5122e] to-[#960e42] shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_18px_-6px_rgba(224,34,36,0.6)] hover:brightness-110"
              }`}
              disabled={micDisabled || !VOICE_SUPPORTED}
              onClick={listening ? undefined : startListening}
              title={listening ? "Recording… tap the stop button to finish" : "Tap to speak"}
              aria-label={listening ? "Recording your answer" : "Answer with voice"}
            >
              <Mic size={20} strokeWidth={2} />
            </button>

            {/* Stop: appears only while recording. Stops the answer and moves on. */}
            <AnimatePresence>
              {listening && (
                <motion.button
                  key="stop-recording"
                  type="button"
                  initial={{ opacity: 0, scale: 0.5 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.5 }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-white shadow-[0_8px_18px_-6px_rgba(0,0,0,0.55)] transition hover:bg-zinc-700"
                  onClick={stopListening}
                  title="Stop recording and go to the next question"
                  aria-label="Stop recording and continue"
                >
                  <span className="block h-[17px] w-[17px] rounded-[5px] bg-white" aria-hidden="true" />
                </motion.button>
              )}
            </AnimatePresence>

            <button
              type="button"
              className={`${dockBtn} hover:!bg-rose-500/20 hover:!text-rose-300`}
              onClick={() => {
                setShowExitModal(true);
                markActive();
              }}
              title="Wrap up or exit interview"
              aria-label="Exit interview"
            >
              <X size={18} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Error or slow note */}
        <div className="mt-1.5 min-h-[24px] max-w-[52ch] text-center text-[12.5px]">
          <AnimatePresence mode="wait">
            {idleWarning ? (
              <motion.span
                key="idle"
                className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full bg-amber-50 px-3 py-1 font-medium text-amber-700 ring-1 ring-amber-100"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                {t.stillThere(IDLE_WARNING_MS / 1000)}
                <button
                  type="button"
                  className="rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold text-white transition hover:bg-amber-600"
                  onClick={markActive}
                >
                  {t.imHere}
                </button>
              </motion.span>
            ) : !VOICE_SUPPORTED ? (
              <motion.span key="unsup" className="text-rose-500" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {t.unsupported}
              </motion.span>
            ) : error ? (
              <motion.span key="err" className="text-rose-500" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {error}
              </motion.span>
            ) : sending && slowTurn ? (
              <motion.span key="slow" className="text-zinc-400" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {t.slow}
              </motion.span>
            ) : microcopy ? (
              <motion.span key={microcopy} className="text-zinc-400" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
                {microcopy}
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      {/* Transcript drawer */}
      <AnimatePresence>
        {showTranscript && (
          <motion.div
            className="fixed inset-y-0 right-0 z-[1000] flex w-[420px] max-w-[90vw] flex-col border-l border-white/80 bg-[#fff8fa]/90 shadow-[0_30px_80px_-24px_rgba(86,6,92,0.4)] backdrop-blur-2xl"
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 40 }}
            transition={{ duration: 0.3, ease: EASE_OUT }}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#760a4e]/10 px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="jw-btn flex h-9 w-9 items-center justify-center rounded-full">
                  <MessageSquareText size={17} />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#2a0f2e]">{t.transcriptTitle}</h3>
                  <p className="text-xs text-zinc-400">{t.transcriptLead}</p>
                </div>
              </div>
              <button
                type="button"
                className="rounded-full p-2 text-zinc-400 transition hover:bg-[#760a4e]/10 hover:text-[#2a0f2e]"
                onClick={() => setShowTranscript(false)}
                aria-label="Close transcript"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-5">
              {dialogue.map((item, idx) => {
                const ai = item.role === "jazzmin";
                return (
                  <div key={idx} className={`flex flex-col ${ai ? "items-start" : "items-end"}`}>
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-zinc-400">
                      <span className="font-semibold text-zinc-500">{ai ? t.jazzminLabel : t.youLabel}</span>
                      <span>{item.time}</span>
                    </div>
                    <p
                      className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        ai ? "jw-glass rounded-tl-md text-zinc-700" : "jw-btn rounded-tr-md"
                      }`}
                    >
                      {item.text}
                    </p>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Exit / wrap-up modal */}
      <AnimatePresence>
        {showExitModal && (
          <motion.div
            className="fixed inset-0 z-[1100] flex items-center justify-center bg-[#2b0a2f]/35 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowExitModal(false)}
          >
            <motion.div
              className="jw-card w-full max-w-md rounded-[28px] p-7 text-center"
              initial={{ scale: 0.94, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.94, opacity: 0, y: 12 }}
              transition={{ duration: 0.28, ease: EASE_OUT }}
              onClick={e => e.stopPropagation()}
            >
              <span className="jw-btn mx-auto flex h-12 w-12 items-center justify-center rounded-full">
                <LogOut size={20} />
              </span>
              <h3 className="mt-4 text-xl font-bold tracking-tight text-[#2a0f2e]">{t.exitTitle}</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-500">
                {progress ? t.covered(progress.done, progress.total) : ""}
                {t.exitBody}
              </p>

              <div className="mt-6 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  className="jw-btn rounded-full px-4 py-3 text-sm font-semibold"
                  onClick={() => setShowExitModal(false)}
                >
                  {t.continueInterview}
                </button>
                <button
                  type="button"
                  className="jw-btn-ghost rounded-full px-4 py-3 text-sm font-semibold"
                  onClick={() => {
                    setShowExitModal(false);
                    onDone();
                  }}
                >
                  {t.finish}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
