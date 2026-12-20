"use client";

/**
 * The live interview room.
 *
 *   begin (a real click, so full screen is allowed) → camera → start →
 *   interviewer speaks → candidate answers (speech → text, editable) →
 *   next question or exercise → … → complete → evaluation in the background
 *
 * Reloading mid-interview resumes at the same question: /start returns the
 * pending question instead of a new interview.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Clock, Maximize2, Mic, PhoneOff, RotateCcw, Send, ShieldAlert, Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Waveform } from "@/components/shared/waveform";
import { InteractiveTask } from "@/components/interview/interactive-task";
import { startProctor, type ProctorHandle } from "@/components/interview/proctor";
import { startRecording, type RecorderHandle } from "@/components/interview/recorder";
import { driveMouth, fetchVisemes } from "@/components/interview/avatar-visemes";
import { primeSpeech, speakText, stopSpeech, type Speech } from "@/components/interview/voice";
import { candidateSession, interviewApi, mediaUrl, setLiveCheckHook } from "@/lib/api";
import { chime, snapshot } from "@/components/interview/env-scan";
import { cn } from "@/lib/utils";

type Phase = "booting" | "speaking" | "listening" | "thinking" | "done";

export default function InterviewRoomPage() {
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>("booting");
  const [question, setQuestion] = React.useState<any>(null);
  const [task, setTask] = React.useState<any>(null);          // an exercise, when one is due
  const [taskBusy, setTaskBusy] = React.useState(false);
  const [taskTimeUp, setTaskTimeUp] = React.useState(false);  // the exercise's clock ran out
  const [slow, setSlow] = React.useState(false);              // the next question is taking a while
  const [qIndex, setQIndex] = React.useState(1);
  const [total, setTotal] = React.useState(10);
  const [transcript, setTranscript] = React.useState("");
  const [interim, setInterim] = React.useState("");          // live, not-yet-final speech
  const [micError, setMicError] = React.useState("");
  const [elapsed, setElapsed] = React.useState(0);
  const [violations, setViolations] = React.useState(0);
  const [inFullscreen, setInFullscreen] = React.useState(false);
  const [fatal, setFatal] = React.useState("");
  const [repeats, setRepeats] = React.useState(0);            // replays of the current question
  const [answerSecs, setAnswerSecs] = React.useState(120);
  const [left, setLeft] = React.useState(120);
  const [started, setStarted] = React.useState(false);
  const [replaced, setReplaced] = React.useState(false);      // the interview moved to another tab
  const [confirmEnd, setConfirmEnd] = React.useState(false);
  const [ending, setEnding] = React.useState(false);
  const [who, setWho] = React.useState({ name: "", role: "" });

  const selfRef = React.useRef<HTMLVideoElement>(null);
  // A random live check the server asks for before some answers (VAPT re-test).
  const [liveCheck, setLiveCheck] = React.useState<{ action: string; count: number; checking: boolean; again: boolean } | null>(null);
  const avatarRef = React.useRef<HTMLIFrameElement>(null);
  const ttsRef = React.useRef<HTMLAudioElement>(null);
  const proctorRef = React.useRef<ProctorHandle | null>(null);
  const recorderRef = React.useRef<RecorderHandle | null>(null);
  const camStreamRef = React.useRef<MediaStream | null>(null);
  const recRef = React.useRef<any>(null);
  const listeningRef = React.useRef(false);    // whether we WANT recognition alive
  // Speech-to-text health: when the recogniser really started hearing, when it
  // last produced words, and how long the microphone has heard a voice since.
  const [micLive, setMicLive] = React.useState(false);
  const recStartedAt = React.useRef(0);
  const lastResultAt = React.useRef(0);
  const voiceMs = React.useRef(0);
  const lastRespawn = React.useRef(0);
  const quickEnds = React.useRef(0);
  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const watchRef = React.useRef<number>(0);
  const mouthStopRef = React.useRef<(() => void) | null>(null);
  const speechRef = React.useRef<Speech | null>(null);
  const langRef = React.useRef("en-US");
  // What the interviewer last said, for "Repeat": server audio when there is
  // some, otherwise the text for the browser voice.
  const lineRef = React.useRef<{ text: string; audio?: string; marks?: string }>({ text: "" });
  const speakSeq = React.useRef(0);
  const roomChannel = React.useRef<BroadcastChannel | null>(null);
  const tabId = React.useRef("");
  const standingDown = React.useRef(false);   // read where state would be stale
  const running = React.useRef(false);        // this tab's interview has begun

  /**
   * One interview room per browser. Two tabs on the same interview fight over
   * everything: Chrome lets one page at a time use speech-to-text, so each
   * stops the other's and answers never appear; both speak; both record; and
   * switching between them racks up integrity flags. The newest room wins —
   * it is the one the candidate is looking at — and any older one stands down.
   */
  /**
   * The live check during the interview: the server refuses an answer until a
   * random action has been done on camera (it is compared with the identity
   * photo). Shown on screen only, not spoken, so the voice can't end up in an
   * answer. The answer is sent again once this resolves (lib/api.ts).
   */
  React.useEffect(() => {
    setLiveCheckHook(async () => {
      let again = false;
      for (let i = 0; i < 3; i++) {
        let ch;
        try { ch = await interviewApi.liveCheckChallenge(); } catch { break; }   // not due any more
        for (let n = ch.prepare_seconds; n > 0; n--) {
          setLiveCheck({ action: ch.instruction, count: n, checking: false, again });
          await new Promise((r) => setTimeout(r, 1000));
        }
        const video = selfRef.current;
        const blob = video ? await snapshot(video) : null;
        if (!blob) break;
        chime();
        setLiveCheck({ action: ch.instruction, count: 0, checking: true, again });
        try {
          const r = await interviewApi.liveCheck(ch.challenge_ref, blob);
          if (r.done) break;
        } catch { break; }
        again = true;
      }
      setLiveCheck(null);
    });
    return () => setLiveCheckHook(null);
  }, []);

  React.useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    tabId.current = Math.random().toString(36).slice(2);
    const ch = new BroadcastChannel("moxiv-interview-room");
    roomChannel.current = ch;
    ch.onmessage = (e) => {
      // A tab that hasn't begun holds no camera or microphone: it can stay put.
      if (e.data?.type === "claim" && e.data.tab !== tabId.current && running.current) standDown();
    };
    return () => ch.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function standDown() {
    standingDown.current = true;
    setReplaced(true);
    listeningRef.current = false;
    window.clearInterval(watchRef.current);
    retire(recRef.current);
    recRef.current = null;
    speakSeq.current++;                 // any speech in flight hands nothing back
    speechRef.current?.cancel();
    stopSpeech();                       // safe stop: never jams the browser's voice
    ttsRef.current?.pause();
    mouthStopRef.current?.();
    proctorRef.current?.stop();
    recorderRef.current?.stop().catch(() => {});
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  React.useEffect(() => {
    const s = candidateSession.get();
    if (!s) { router.replace("/"); return; }
    setWho({ name: s.candidate_name, role: s.role_title });
    setTotal(s.total_questions || 10);
    // The room scan comes first; anyone who skipped it is sent back to it.
    interviewApi.status().then((st: any) => {
      const env = st.environment?.status;
      if (st.status === "REGISTERED" && st.environment_required && env !== "PASSED" && env !== "FAILED") {
        router.replace("/interview/environment");
      }
    }).catch(() => {});
  }, [router]);

  // ── begin (from a real click): full screen → camera → question 1 ────────
  async function begin() {
    // Inside the click, before any await: unlocks the interviewer's voice and
    // the audio used for the "speak now" tone.
    primeSpeech();
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (AC && !audioCtxRef.current) audioCtxRef.current = new AC();
      audioCtxRef.current?.resume().catch(() => {});
    } catch { /* no audio context: no tone, no voice watchdog */ }
    setStarted(true);
    running.current = true;
    roomChannel.current?.postMessage({ type: "claim", tab: tabId.current });   // older tabs stand down
    try {
      await document.documentElement.requestFullscreen();
      setInFullscreen(true);
    } catch {
      toast.warning("Full screen was blocked — please allow it to continue.");
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (selfRef.current) selfRef.current.srcObject = stream;
      camStreamRef.current = stream;
      watchVoice(stream);
    } catch {
      toast.error("Camera/mic blocked — please allow access");
    }

    try {
      const r: any = await interviewApi.start();
      if (r.completed) {
        router.replace("/interview/done");
        return;
      }
      if (r.language) langRef.current = r.language;
      if (r.total_questions) setTotal(r.total_questions);
      setQIndex(r.question_number || 1);
      setViolations(r.flags || 0);
      if (r.resumed) toast.info("Welcome back — picking up where you left off.");

      proctorRef.current = startProctor((type, count) => {
        setViolations((v) => Math.max(v + 1, count));
        toast.warning(labelFor(type));
      }, camStreamRef.current);
      if (camStreamRef.current) recorderRef.current = startRecording(camStreamRef.current);

      present(r, r.question);
    } catch (e: any) {
      setFatal(String(e?.message || e).slice(0, 300));
    }
  }

  /** Put a server turn (question or exercise) on screen and speak it. */
  function present(r: any, q: any) {
    setRepeats(0);
    setTaskTimeUp(false);
    resetClock(r.answer_seconds);
    if (r.task) {
      setTask(r.task);
      setQuestion(null);
      lineRef.current = { text: r.task.intro || r.task.prompt, audio: r.audio_url, marks: r.speech_marks_url };
    } else {
      setTask(null);
      setQuestion(q);
      lineRef.current = { text: q?.question || "", audio: r.audio_url, marks: r.speech_marks_url };
    }
    speak();
  }

  // Last-resort watchdog: a candidate stuck on "Interviewer speaking…" cannot
  // answer and cannot recover, so hand control back if it outlasts any
  // plausible question.
  React.useEffect(() => {
    if (phase !== "speaking") return;
    const t = setTimeout(() => { setPhase("listening"); listen(); }, 45_000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Say so when the next question takes more than a moment, rather than
  // leaving a silent "Thinking…".
  React.useEffect(() => {
    setSlow(false);
    if (phase !== "thinking" && !taskBusy) return;
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [phase, taskBusy]);

  /**
   * The reply to an answer never arrived. The answer may still have been
   * recorded, so ask the server where the interview stands and carry on from
   * there. False when it's still the same turn (the answer didn't land).
   */
  async function recover(answeredId: string): Promise<boolean> {
    try {
      const r: any = await interviewApi.start();
      if (r.completed) { await finish(); return true; }
      const now = r.task?.task_id || r.question?.question_id;
      if (now && now !== answeredId) {
        if (r.question_number) setQIndex(r.question_number);
        present(r, r.question);
        return true;
      }
    } catch { /* still unreachable */ }
    return false;
  }

  // ── per-answer countdown ─────────────────────────────────────────────────
  function resetClock(secs?: number) {
    const n = Number(secs) > 0 ? Number(secs) : answerSecs;
    setAnswerSecs(n);
    setLeft(n);
  }

  // Only drains while the candidate has the floor — never while the
  // interviewer is talking or the next question is being prepared.
  React.useEffect(() => {
    if (phase !== "listening" || left <= 0) return;
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [phase, left]);

  // Out of time: submit whatever they have — said, or done in the exercise.
  // Silence is a real answer too.
  React.useEffect(() => {
    if (left !== 0 || phase !== "listening") return;
    if (task) {
      if (taskTimeUp || taskBusy) return;
      toast.info("Time's up for this exercise — submitting what you have.");
      setTaskTimeUp(true);           // InteractiveTask sends its current state
      return;
    }
    toast.info("Time's up for this question — submitting your answer.");
    submit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, phase, task]);

  React.useEffect(() => {
    if (!started) return;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    const fsWatch = () => setInFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", fsWatch);
    return () => {
      clearInterval(t);
      document.removeEventListener("fullscreenchange", fsWatch);
    };
  }, [started]);

  React.useEffect(() => () => {
    listeningRef.current = false;
    window.clearInterval(watchRef.current);
    audioCtxRef.current?.close().catch(() => {});
    try { recRef.current?.stop(); } catch { /* noop */ }
    speechRef.current?.cancel();
    mouthStopRef.current?.();
    proctorRef.current?.stop();
    recorderRef.current?.stop().catch(() => {});
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  // ── the interviewer speaks, then we listen ───────────────────────────────
  async function playServerAudio(src: string, marks?: string) {
    const audio = ttsRef.current;
    if (!audio) return false;
    try {
      const visemes = await fetchVisemes(marks);
      audio.src = src;
      await audio.play();
      mouthStopRef.current?.();
      mouthStopRef.current = driveMouth(audio, avatarRef.current?.contentWindow, visemes);
      // "ended" never fires if the element errors or stalls, so cap the wait
      // at the clip's own length plus slack.
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          ["ended", "error", "stalled"].forEach((ev) => audio.removeEventListener(ev, done));
          clearTimeout(timer);
          resolve();
        };
        ["ended", "error", "stalled"].forEach((ev) => audio.addEventListener(ev, done));
        const cap = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 + 4000 : 30_000;
        const timer = setTimeout(done, cap);
      });
      return true;
    } catch {
      return false;
    } finally {
      mouthStopRef.current?.();
      mouthStopRef.current = null;
    }
  }

  async function speak() {
    if (standingDown.current) return;
    const seq = ++speakSeq.current;
    const line = lineRef.current;
    setPhase("speaking");
    stopListening();              // don't transcribe the interviewer
    setInterim("");
    speechRef.current?.cancel();
    try {
      const played = line.audio ? await playServerAudio(mediaUrl(line.audio), mediaUrl(line.marks)) : false;
      if (!played && line.text) {
        speechRef.current = speakText(line.text, langRef.current, avatarRef.current?.contentWindow);
        await speechRef.current.done;
      }
    } finally {
      // Only the newest speak hands control back, and it always does. A short
      // pause first: starting the recogniser the instant the voice stops makes
      // Chrome drop the start, and the candidate's first words with it.
      if (seq === speakSeq.current) {
        setPhase("listening");
        setTimeout(() => { if (seq === speakSeq.current) listen(); }, 300);
      }
    }
  }

  async function repeat() {
    if (phase === "speaking" || phase === "thinking") return;
    // One replay per question. It gives the full answer time back, because
    // missing the question shouldn't also cost thinking time — and capping it
    // at one means replaying can never be used to stall the clock.
    if (repeats >= 1) return;
    resetClock(answerSecs);
    setRepeats((n) => n + 1);
    await speak();
  }

  /**
   * Silence the recogniser for good. stop() would make Chrome deliver the
   * audio still in flight as one last result — after the answer was already
   * submitted — so the previous answer's tail landed in the next question's
   * box. Detach the handlers first, then abort(), which discards that audio.
   */
  function retire(rec: any) {
    if (!rec) return;
    rec.onresult = rec.onerror = rec.onend = null;
    try { rec.abort(); } catch { /* not started */ }
  }

  function stopListening() {
    listeningRef.current = false;
    retire(recRef.current);
    recRef.current = null;
    setMicLive(false);
    setInterim("");
  }

  const speechRecognition = (): any =>
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  function listen() {
    if (standingDown.current) return;
    const SR = speechRecognition();
    if (!SR) {
      setMicError(!window.isSecureContext
        ? "Speech recognition needs a secure (https://) connection — type your answer below."
        : "This browser can't transcribe speech — please type your answer below.");
      return;
    }
    setMicError("");
    listeningRef.current = true;
    quickEnds.current = 0;
    voiceMs.current = 0;
    lastResultAt.current = performance.now();
    spawnRecognition(SR);
  }

  /** A short soft tone: "the microphone is on — speak now". */
  function readyTone() {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.18);
    } catch { /* no tone */ }
  }

  /**
   * Watchdog on the microphone itself. If the candidate is clearly talking but
   * the recogniser has produced nothing for a while, it has silently died (a
   * Chrome failure that otherwise loses the whole answer): start a fresh one.
   */
  function watchVoice(stream: MediaStream) {
    const ctx = audioCtxRef.current;
    if (!ctx || !stream.getAudioTracks().length) return;
    try {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      window.clearInterval(watchRef.current);
      watchRef.current = window.setInterval(() => {
        if (!listeningRef.current || standingDown.current) { voiceMs.current = 0; return; }
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        if (Math.sqrt(sum / buf.length) > 0.03) voiceMs.current += 250;
        const now = performance.now();
        if (voiceMs.current >= 3000 && now - lastResultAt.current > 5000
            && now - recStartedAt.current > 4000 && now - lastRespawn.current > 6000) {
          lastRespawn.current = now;
          voiceMs.current = 0;
          setMicError("We didn't catch that — still listening, please keep speaking (or type below).");
          const SR = speechRecognition();
          if (SR) spawnRecognition(SR);
        }
      }, 250);
    } catch { /* no watchdog */ }
  }

  function spawnRecognition(SR: any) {
    retire(recRef.current);
    const rec = new SR();
    recRef.current = rec;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = langRef.current;
    recStartedAt.current = performance.now();
    setMicLive(false);

    // Only once audio is really flowing is the candidate told to speak.
    rec.onaudiostart = () => {
      if (recRef.current !== rec || !listeningRef.current) return;
      setMicLive((was) => { if (!was) readyTone(); return true; });
    };

    rec.onresult = (e: any) => {
      // Only the live recogniser may write; a retired one's late result
      // belongs to an answer that has already been sent.
      if (recRef.current !== rec || !listeningRef.current) return;
      lastResultAt.current = performance.now();
      voiceMs.current = 0;
      setMicError("");
      let liveInterim = "";
      let finalChunk = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalChunk += t + " ";
        else liveInterim += t;
      }
      // Append, so spoken and typed text coexist and nothing is overwritten.
      if (finalChunk) {
        setTranscript((prev) => (prev ? prev.replace(/\s+$/, "") + " " : "") + finalChunk.trim() + " ");
      }
      setInterim(liveInterim);
    };

    rec.onerror = (e: any) => {
      const err = e?.error || "";
      if (err === "no-speech" || err === "aborted") return;   // onend restarts it
      if (err === "not-allowed" || err === "service-not-allowed") {
        listeningRef.current = false;
        setMicError("Microphone access is blocked. Allow it in the address bar, or type your answer below.");
      } else if (err === "network") {
        setMicError("Speech service is unreachable right now — you can type your answer below.");
      } else {
        setMicError("Speech recognition hiccupped — keep speaking, or type your answer below.");
      }
    };

    // Chrome ends recognition after a pause even with continuous=true. While
    // we still want to listen, start a FRESH recogniser (restarting the ended
    // one is what sometimes left it dead). Ends that come straight after a
    // start (network trouble, another tab) back off instead of spinning.
    rec.onend = () => {
      if (!listeningRef.current || recRef.current !== rec) return;
      const quick = performance.now() - recStartedAt.current < 1500;
      quickEnds.current = quick ? quickEnds.current + 1 : 0;
      const wait = quickEnds.current >= 3 ? Math.min(5000, 800 * quickEnds.current) : 150;
      setTimeout(() => {
        if (listeningRef.current && recRef.current === rec) spawnRecognition(SR);
      }, wait);
    };

    try { rec.start(); }
    catch { setTimeout(() => { if (listeningRef.current && recRef.current === rec) spawnRecognition(SR); }, 400); }
  }

  async function finish() {
    setEnding(true);
    stopListening();
    window.clearInterval(watchRef.current);
    speechRef.current?.cancel();
    // Flush the recording before completing: completion is what triggers the
    // stitching, so the last chunks must already be on the server.
    try { await recorderRef.current?.stop(); } catch { /* keep going */ }
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    try {
      await interviewApi.complete();
    } catch (e: any) {
      toast.error(e.message || "Couldn't submit the interview — please try again");
      setEnding(false);
      return;
    }
    proctorRef.current?.stop();
    setPhase("done");
    router.replace("/interview/done");
  }

  async function submit(auto = false) {
    if (phase === "thinking" || !question) return;
    const said = (transcript + " " + interim).trim();
    if (!said && !auto) { toast.error("Please answer before continuing"); return; }
    stopListening();
    setPhase("thinking");
    setTranscript(""); setInterim("");
    try {
      const r: any = await interviewApi.answer(question.question_id, said);
      if (r.completed) {
        await finish();
        return;
      }
      setQIndex(r.question_number || ((i: number) => i + 1));
      present(r, r.next_question);
    } catch (e: any) {
      if (e.status === 0 && await recover(question.question_id)) return;
      toast.error(e.message || "Could not submit your answer");
      setTranscript(said);
      setPhase("listening");
      listen();
    }
  }

  async function submitTask(submission: any) {
    setTaskBusy(true);
    const said = (transcript + " " + interim).trim();
    stopListening();
    try {
      const r: any = await interviewApi.submitTask(task.task_id, submission, said);
      setTranscript("");
      if (r.completed) {
        await finish();
        return;
      }
      if (r.question_number) setQIndex(r.question_number);
      present(r, r.next_question);
    } catch (e: any) {
      if (e.status === 0 && await recover(task.task_id)) return;
      toast.error(e.message || "Could not submit the exercise — please try again");
      setPhase("listening");
      listen();
    } finally {
      setTaskBusy(false);
    }
  }

  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  if (replaced) {
    return (
      <div className="dark fixed inset-0 z-50 grid place-items-center bg-slate-950 p-8 text-center">
        <div className="max-w-md">
          <ShieldAlert className="mx-auto h-10 w-10 text-amber-400" />
          <p className="mt-4 text-xl font-semibold text-white">This interview continued in another tab</p>
          <p className="mt-2 text-sm text-white/60">
            Your interview is open in a newer tab, so this one has stopped its camera, microphone
            and recording. Carry on in the other tab — you can close this one.
          </p>
        </div>
      </div>
    );
  }

  return (
    // `dark` flips the design tokens so buttons and cards read on the dark stage.
    <div className="dark fixed inset-0 z-50 flex flex-col overflow-hidden bg-slate-950 text-foreground">
      <audio ref={ttsRef} hidden />

      {/* ── gate: full screen needs a real click ─────────────────────────── */}
      {!started && (
        <div className="absolute inset-0 z-[60] grid place-items-center bg-slate-950 p-8">
          <div className="max-w-lg text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand">
              <ShieldAlert className="h-8 w-8 text-white" />
            </div>
            <h1 className="mt-6 text-3xl font-semibold text-white">
              {who.name ? `Ready, ${who.name.split(" ")[0]}?` : "Ready to begin?"}
            </h1>
            <p className="mt-3 text-white/60">
              Your interview{who.role ? ` for ${who.role}` : ""} will switch to full screen. The
              interviewer will speak each question — answer out loud, and your words will appear
              on screen. You can edit or type them before submitting.
            </p>
            <ul className="mx-auto mt-6 max-w-sm space-y-2 text-left text-sm text-white/50">
              {["Stay in full screen for the whole interview",
                "Stay alone and in frame",
                "Don't switch tabs or apps — it's recorded",
                "Each answer has a timer; you can replay a question once"].map((t) => (
                <li key={t} className="flex gap-2"><span className="text-brand">•</span>{t}</li>
              ))}
            </ul>
            <Button size="lg" className="mt-8 h-14 w-full rounded-2xl text-base" onClick={begin}>
              I understand — begin interview
            </Button>
          </div>
        </div>
      )}

      {/* ── status bar ────────────────────────────────────────────────────── */}
      <div className="z-20 flex items-center justify-between border-b border-white/10 bg-slate-950/80 px-6 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <Badge variant="danger" className="gap-1.5">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> Recording
          </Badge>
          <span className="flex items-center gap-1.5 text-sm text-white/70">
            <Clock className="h-4 w-4" />
            <span className="tabular font-medium text-white">{mm}:{ss}</span>
          </span>
          {violations > 0 && (
            <Badge variant="warning" className="gap-1">
              <ShieldAlert className="h-3 w-3" /> {violations} flag{violations > 1 ? "s" : ""}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-white/50 sm:inline">{who.role}</span>
          <span className="tabular text-sm font-semibold text-white">{qIndex} / {total}</span>
          <Progress value={(qIndex / total) * 100} className="h-1.5 w-28" />
        </div>
      </div>

      {/* ── stage ─────────────────────────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1">
        <div className="relative flex-1 bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900">
          <video ref={selfRef} autoPlay muted playsInline className="h-full w-full -scale-x-100 object-cover" />

          {/* The 3D interviewer. pointer-events-none: clicking into an iframe
              blurs the page, which the proctor would record as a window switch. */}
          <div className="pointer-events-none absolute bottom-5 right-5 h-52 w-64 overflow-hidden rounded-2xl border-2 border-white/20 bg-slate-900 shadow-2xl">
            <iframe ref={avatarRef} src="/avatar/avatar.html" title="Interviewer"
              className="h-full w-full border-0" allow="autoplay" tabIndex={-1} />
            <span className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">
              <Sparkles className="h-2.5 w-2.5" /> Interviewer
            </span>
          </div>

          {liveCheck && (
            <div className="absolute inset-x-6 top-6 z-20 mx-auto max-w-xl rounded-2xl bg-black/75 px-6 py-5 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-medium uppercase tracking-wide text-white/50">
                {liveCheck.again ? "Let's try another one" : "Quick live check"}
              </p>
              <p className="mt-1 text-2xl font-semibold text-white">{liveCheck.action}</p>
              <p className="mt-2 text-sm text-white/70">
                {liveCheck.checking ? "Checking…"
                  : <>Photo in <span className="text-lg font-bold text-white">{liveCheck.count}</span> — your answer is saved and will be sent next</>}
              </p>
            </div>
          )}

          {started && phase === "booting" && !fatal && (
            <div className="absolute inset-0 grid place-items-center bg-slate-950/60">
              <div className="text-center text-white/60">
                <div className="mx-auto mb-3 h-12 w-12 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
                Preparing your interview…
              </div>
            </div>
          )}

          {fatal && (
            <div className="absolute inset-0 grid place-items-center bg-slate-950/90 p-10">
              <div className="max-w-lg text-center">
                <ShieldAlert className="mx-auto h-10 w-10 text-amber-400" />
                <p className="mt-4 text-xl font-semibold text-white">Couldn&apos;t start the interview</p>
                <p className="mt-2 text-sm text-white/60">{fatal}</p>
                <div className="mt-5 flex justify-center gap-2">
                  <Button onClick={() => window.location.reload()}>Try again</Button>
                  {/* An expired session can't be retried — the candidate re-registers. */}
                  <Button variant="outline" onClick={() => { candidateSession.clear(); router.replace("/"); }}>
                    Back to start
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className="absolute bottom-5 left-5 flex items-center gap-2">
            <Badge variant="muted" className="gap-1 bg-black/50 text-white">
              <Sparkles className="h-3 w-3" /> {phase === "speaking" ? "Interviewer speaking" : "AI Interviewer"}
            </Badge>
            {phase === "speaking" && (
              <div className="h-6 w-24"><Waveform bars={20} active color="bg-white/80" /></div>
            )}
          </div>
        </div>

        {/* ── right rail: the question + the answer, or the exercise ─────── */}
        {task ? (
          <div className="flex w-[520px] shrink-0 flex-col gap-3 border-l border-white/10 bg-slate-950 p-4">
            {/* The exercise gets the same timer and single replay as a spoken question. */}
            <Card className="shrink-0 border-white/10 bg-white/5 p-4">
              <QuestionBar label={`Exercise · question ${qIndex} / ${total}`} phase={phase}
                repeats={repeats} onRepeat={repeat} left={left} total={answerSecs} />
            </Card>
            {slow && (
              <p className="shrink-0 text-center text-xs text-white/50">
                Sending your work — just a few more seconds…
              </p>
            )}
            <div className="min-h-0 flex-1">
              <InteractiveTask key={task.task_id} task={task} onSubmit={submitTask} busy={taskBusy} timeUp={taskTimeUp} />
            </div>
            <Button variant="ghost" className="w-full shrink-0 text-white/50 hover:text-white"
              disabled={!started || phase === "booting" || ending}
              onClick={() => setConfirmEnd(true)}>
              <PhoneOff className="h-4 w-4" /> End interview
            </Button>
          </div>
        ) : (
          <div className="flex w-[400px] shrink-0 flex-col gap-3 border-l border-white/10 bg-slate-950 p-4">
            <Card className="shrink-0 border-white/10 bg-white/5 p-4">
              <QuestionBar label={`Question ${qIndex} / ${total}`} phase={phase}
                repeats={repeats} onRepeat={repeat} left={left} total={answerSecs} />
              <p className="mt-2 text-[15px] font-medium leading-relaxed text-white">
                {question?.question ?? "…"}
              </p>
            </Card>

            <Card className="flex min-h-0 flex-1 flex-col border-white/10 bg-white/5">
              <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5">
                <span className="text-sm font-semibold text-white">Your answer</span>
                <span className={cn("flex items-center gap-1.5 text-xs",
                  phase === "listening" ? "text-emerald-400" : "text-white/40")}>
                  <Mic className="h-3.5 w-3.5" />
                  {phase === "listening"
                    ? (micLive ? "Listening — speak now" : micError ? "Type your answer" : "Starting microphone…")
                    : phase === "speaking" ? "Interviewer speaking…"
                      : phase === "thinking" ? "Thinking…" : "…"}
                </span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col p-4">
                {/* Speech fills this in; you can always type or fix it, so a
                    flaky mic never blocks finishing the interview. */}
                <textarea
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  disabled={phase !== "listening"}
                  placeholder={phase === "speaking"
                    ? "Listen to the question…"
                    : "Speak your answer — it appears here. You can also type or edit it."}
                  className="min-h-0 w-full flex-1 resize-none rounded-lg border border-white/10 bg-white/5 p-3 text-sm leading-relaxed text-white/90 placeholder:text-white/30 focus:border-emerald-400/50 focus:outline-none disabled:opacity-60"
                />
                {interim && <p className="mt-1.5 px-1 text-xs italic text-emerald-400/70">{interim}</p>}
                {micError && (
                  <p className="mt-1.5 flex items-start gap-1.5 px-1 text-xs text-amber-400">
                    <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" /> {micError}
                  </p>
                )}
              </div>
              {phase === "listening" && (
                <div className="shrink-0 px-4 pb-2"><div className="h-6"><Waveform bars={18} active color="bg-emerald-400" /></div></div>
              )}
            </Card>

            <Button onClick={() => submit()} disabled={phase !== "listening"} className="w-full" size="lg">
              {phase === "thinking" ? "Thinking…" : "Submit & next"} <Send className="h-4 w-4" />
            </Button>
            {slow && (
              <p className="text-center text-xs text-white/50">
                Preparing your next question — just a few more seconds…
              </p>
            )}
            <Button variant="ghost" className="w-full text-white/50 hover:text-white"
              disabled={!started || phase === "booting" || ending}
              onClick={() => setConfirmEnd(true)}>
              <PhoneOff className="h-4 w-4" /> End interview
            </Button>
          </div>
        )}
      </div>

      {!inFullscreen && started && phase !== "booting" && phase !== "done" && (
        <button onClick={() => proctorRef.current?.requestFullscreen()}
          className="absolute inset-x-0 bottom-0 z-30 flex items-center justify-center gap-2 bg-amber-500/90 py-2 text-sm font-medium text-amber-950">
          <Maximize2 className="h-4 w-4" /> Return to full screen — leaving is recorded
        </button>
      )}

      <Dialog open={confirmEnd} onOpenChange={(o) => !ending && setConfirmEnd(o)}>
        <DialogContent className="dark">
          <DialogHeader>
            <DialogTitle>End the interview now?</DialogTitle>
            <DialogDescription>
              You&apos;ve answered {Math.max(0, qIndex - 1)} of {total} questions. Your answers so far will be
              submitted and evaluated, and you won&apos;t be able to continue afterwards.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmEnd(false)} disabled={ending}>Keep going</Button>
            <Button variant="destructive" onClick={finish} loading={ending}>End &amp; submit</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * The strip above every question and exercise: its number, one replay, and
 * the answer clock. The replay is allowed once and gives the full time back,
 * so missing the question doesn't also cost thinking time, and capping it at
 * one means it can never be used to stall the clock.
 */
function QuestionBar({ label, phase, repeats, onRepeat, left, total }: {
  label: string;
  phase: string;
  repeats: number;
  onRepeat: () => void;
  left: number;
  total: number;
}) {
  return (
    <>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-white/60">
          <Sparkles className="h-3.5 w-3.5" /> {label}
        </span>
        <Button variant="ghost" size="sm" onClick={onRepeat}
          disabled={phase !== "listening" || repeats >= 1}
          title={repeats >= 1
            ? "You can repeat each question once"
            : "Hear the whole question again — you get one replay"}
          className="h-7 gap-1 text-xs text-white/70 hover:text-white disabled:opacity-40">
          <RotateCcw className="h-3.5 w-3.5" />
          {repeats >= 1 ? "Repeated" : "Repeat once"}
        </Button>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <Clock className={cn("h-3.5 w-3.5",
          left <= 15 ? "text-rose-400" : left <= 30 ? "text-amber-400" : "text-white/40")} />
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className={cn("h-full rounded-full transition-all duration-1000 ease-linear",
            left <= 15 ? "bg-rose-500" : left <= 30 ? "bg-amber-400" : "bg-sky-500")}
            style={{ width: `${total ? (left / total) * 100 : 0}%` }} />
        </div>
        <span className={cn("w-11 text-right font-mono text-xs tabular-nums",
          left <= 15 ? "text-rose-300" : "text-white/50")}>
          {String(Math.floor(left / 60)).padStart(2, "0")}:{String(left % 60).padStart(2, "0")}
        </span>
      </div>
    </>
  );
}

function labelFor(type: string) {
  switch (type) {
    case "tab_switch": return "Leaving the tab is recorded";
    case "window_blur": return "Switching windows is recorded";
    case "fullscreen_exit": return "Exiting full screen is recorded";
    case "copy_paste": return "Copy/paste is disabled";
    case "blocked_shortcut": return "That shortcut is disabled";
    default: return "Flagged activity recorded";
  }
}
