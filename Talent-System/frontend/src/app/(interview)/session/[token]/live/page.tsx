"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Clock, Sparkles, Mic, PhoneOff, RotateCcw, ShieldAlert, Maximize2, Send,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Waveform } from "@/components/shared/waveform";
import { interviewApi, getSession } from "@/lib/api";
import { startProctor, type ProctorHandle } from "@/components/interview/proctor";
import { startRecording, type RecorderHandle } from "@/components/interview/recorder";
import { fetchVisemes, driveMouth } from "@/components/interview/avatar-visemes";
import { InteractiveTask } from "@/components/interview/interactive-task";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type Phase = "booting" | "speaking" | "listening" | "thinking" | "done";

export default function LiveInterviewPage() {
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>("booting");
  const [interviewId, setInterviewId] = React.useState<string>("");
  const [question, setQuestion] = React.useState<any>(null);
  const [task, setTask] = React.useState<any>(null);      // interactive exercise, when one is due
  const [taskBusy, setTaskBusy] = React.useState(false);
  const [qIndex, setQIndex] = React.useState(1);
  const [total, setTotal] = React.useState(12);
  const [transcript, setTranscript] = React.useState("");
  const [interim, setInterim] = React.useState("");      // live (not-yet-final) speech
  const [micError, setMicError] = React.useState("");    // shown so a mic problem is never silent
  const [elapsed, setElapsed] = React.useState(0);
  const [violations, setViolations] = React.useState(0);
  // start false — the nag bar must show until lockdown actually engages
  const [inFullscreen, setInFullscreen] = React.useState(false);
  const [fatal, setFatal] = React.useState<string>("");
  const [audioUrl, setAudioUrl] = React.useState("");
  const [marksUrl, setMarksUrl] = React.useState("");    // Polly viseme track for the mouth
  const [repeatUsed, setRepeatUsed] = React.useState(false);   // one replay per question
  // Per-answer countdown. Server-driven so HR can tune it, and longer for
  // exercises than for spoken questions.
  const [answerSecs, setAnswerSecs] = React.useState(120);
  const [left, setLeft] = React.useState(120);
  // Fullscreen can ONLY be requested from a user gesture, so the room is gated
  // behind an explicit "begin" click. Without this the browser silently
  // refuses and no lockdown happens at all.
  const [started, setStarted] = React.useState(false);

  const selfRef = React.useRef<HTMLVideoElement>(null);
  const avatarRef = React.useRef<HTMLIFrameElement>(null);   // the 3D interviewer face
  const proctorRef = React.useRef<ProctorHandle | null>(null);
  const recRef = React.useRef<any>(null);
  const listeningRef = React.useRef(false);   // whether we WANT recognition alive (drives auto-restart)
  const ttsRef = React.useRef<HTMLAudioElement>(null);   // the interviewer's voice (Polly)
  const mouthStopRef = React.useRef<(() => void) | null>(null);
  const langRef = React.useRef("en-US");                 // interview locale (en-US | ur-PK)
  const camStreamRef = React.useRef<MediaStream | null>(null);
  const recorderRef = React.useRef<RecorderHandle | null>(null);

  React.useEffect(() => {
    if (!getSession()) router.replace("/login");
  }, [router]);

  // ── begin (from a real click): lockdown → camera → Q1 ──────────────────
  async function begin() {
    setStarted(true);
    let cancelled = false;

    // 1. LOCKDOWN FIRST — we're inside a user gesture right now.
    try {
      await document.documentElement.requestFullscreen();
      setInFullscreen(true);
    } catch (e) {
      console.error("fullscreen refused:", e);
      toast.warning("Full screen was blocked — please allow it to continue.");
    }

    await (async () => {
      // 1. self camera (non-fatal)
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (selfRef.current) selfRef.current.srcObject = stream;
        camStreamRef.current = stream;
      } catch {
        toast.error("Camera/mic blocked — please allow access");
      }

      // 2. start the interview (FATAL if this fails)
      try {
        const r: any = await interviewApi.start();
        if (cancelled) return;
        if (!r?.question?.question) throw new Error("No question returned");

        setInterviewId(r.interview_id);
        setQuestion(r.question);
        setAudioUrl(r.audio_url || "");
        setMarksUrl(r.speech_marks_url || "");
        setRepeatUsed(false);
        resetClock(r.answer_seconds);
        if (r.total_questions) setTotal(r.total_questions);
        if (r.language) langRef.current = r.language;   // en-US | ur-PK

        // bind the identity selfie captured earlier to this interview
        const selfieKey = sessionStorage.getItem("moxiv_selfie_key");
        if (selfieKey) interviewApi.enroll(r.interview_id, selfieKey).catch(() => {});

        // browser restrictions + cheating detection go live here
        proctorRef.current = startProctor(r.interview_id, selfRef.current, (type, count) => {
          setViolations(count);
          toast.warning(labelFor(type));
        });

        // full session recording -> S3 in chunks, played back in the admin panel
        if (camStreamRef.current) {
          recorderRef.current = startRecording(r.interview_id, camStreamRef.current);
        }

        speak(r.audio_url, r.speech_marks_url);
      } catch (e: any) {
        console.error("interview/start failed:", e);
        setFatal(String(e?.message || e).slice(0, 300));
        setPhase("booting");
      }
    })();
  }

  // Last-resort watchdog. Whatever goes wrong with audio, a candidate stuck on
  // "Interviewer speaking…" cannot answer and cannot recover — the interview is
  // simply over for them. If that state outlasts any plausible question, hand
  // control back.
  React.useEffect(() => {
    if (phase !== "speaking") return;
    const t = setTimeout(() => {
      console.warn("stuck in 'speaking' — forcing listening");
      setPhase("listening");
      listen();
    }, 45_000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // ── per-answer countdown ───────────────────────────────────────────────
  function resetClock(secs?: number) {
    const n = Number(secs) > 0 ? Number(secs) : answerSecs;
    setAnswerSecs(n);
    setLeft(n);
  }

  // Only runs while the candidate actually has the floor: it must not drain
  // while the interviewer is still speaking or while we are fetching the next
  // question, or they lose time they never had.
  React.useEffect(() => {
    if (phase !== "listening") return;
    if (left <= 0) return;
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [phase, left]);

  // Out of time: submit whatever they have said. Silence still counts as an
  // answer — an empty one is a real signal, and stalling must not be a way to
  // dodge a question.
  React.useEffect(() => {
    if (left !== 0 || phase !== "listening") return;
    if (task) return;                 // exercises are submitted by their own button
    toast.info("Time's up for this question — submitting your answer.");
    submit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, phase, task]);

  // timer + fullscreen watcher (runs once the room is started)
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

  // teardown on unmount
  React.useEffect(() => () => {
    listeningRef.current = false;
    try { recRef.current?.stop(); } catch { /* noop */ }
    mouthStopRef.current?.();
    proctorRef.current?.stop();
    recorderRef.current?.stop().catch(() => {});
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  // ── the interviewer speaks, then we listen ─────────────────────────────
  // Polly (server-side, male neural voice) is the interviewer's voice. While it
  // plays, the 3D avatar's mouth is driven from Polly's viseme track on the
  // audio's own clock, so the lips stay locked to the words.
  async function playPolly(src?: string, marks?: string) {
    if (!src || !ttsRef.current) return false;
    const audio = ttsRef.current;
    try {
      const visemes = await fetchVisemes(marks);
      audio.src = src;
      await audio.play();
      mouthStopRef.current?.();
      mouthStopRef.current = driveMouth(audio, avatarRef.current?.contentWindow, visemes);
      // Wait for the clip to finish, but never longer than it could possibly
      // run. "ended" does not fire if the element errors, stalls on a slow
      // network, or has its src swapped by an overlapping call — and the old
      // flat 120s net meant the candidate sat on a frozen "Interviewer
      // speaking…" for two minutes with no way to answer.
      await new Promise<void>((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout>;
        const done = () => {
          if (settled) return;
          settled = true;
          audio.removeEventListener("ended", done);
          audio.removeEventListener("error", done);
          audio.removeEventListener("stalled", done);
          clearTimeout(timer);
          resolve();
        };
        audio.addEventListener("ended", done);
        audio.addEventListener("error", done);
        audio.addEventListener("stalled", done);
        // Duration is known once metadata loads; pad it for network jitter and
        // fall back to a short cap while it is still NaN.
        const cap = Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration * 1000 + 4000
          : 30_000;
        timer = setTimeout(done, cap);
      });
      return true;
    } catch (e) {
      console.error("Polly playback failed:", e);
      return false;
    } finally {
      mouthStopRef.current?.();              // close the mouth
      mouthStopRef.current = null;
    }
  }

  // Monotonic id for speak() calls. A task intro and its follow-up can overlap
  // (the candidate may submit while the intro is still playing), and without
  // this the older call's continuation lands last and pins the UI on
  // "speaking" forever.
  const speakSeq = React.useRef(0);

  async function speak(url?: string, marks?: string) {
    const seq = ++speakSeq.current;
    setPhase("speaking");
    stopListening();              // don't transcribe while the interviewer talks
    setInterim("");
    try {
      await playPolly(url ?? audioUrl, marks ?? marksUrl);
    } finally {
      // Only the newest speak may hand control back, and it always does — the
      // candidate must never be left unable to answer because audio misbehaved.
      if (seq === speakSeq.current) {
        setPhase("listening");
        listen();
      }
    }
  }

  // Repeat the current question once, if the candidate missed it.
  async function repeat() {
    if (repeatUsed || phase === "speaking" || phase === "thinking") return;
    setRepeatUsed(true);
    // Replaying gives the full budget back. Otherwise a candidate who missed
    // the question is punished twice: once for not hearing it, and again by
    // answering against a clock that kept running.
    resetClock(answerSecs);
    await speak(audioUrl, marksUrl);
  }

  function stopListening() {
    listeningRef.current = false;
    setInterim("");
    try { recRef.current?.stop(); } catch { /* not started */ }
    recRef.current = null;
  }

  function listen() {
    const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      // Speech recognition, like getUserMedia, is only exposed on a secure
      // context. Served over plain http even Chrome reports it as missing, so
      // blaming the browser sends the candidate to reinstall the one that
      // would have worked.
      setMicError(
        !window.isSecureContext
          ? "Speech recognition needs a secure (https://) connection. Please reopen this interview using the https link, then try again."
          : "This browser can't transcribe speech — please use Chrome, or type your answer below.",
      );
      return;
    }
    setMicError("");
    setInterim("");
    listeningRef.current = true;   // we want it alive until we submit
    spawnRecognition(SR);
  }

  function spawnRecognition(SR: any) {
    try { recRef.current?.stop(); } catch { /* not started */ }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = langRef.current;   // ur-PK in Urdu; candidates may still mix English

    rec.onresult = (e: any) => {
      let liveInterim = "";
      let finalChunk = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalChunk += t + " ";
        else liveInterim += t;
      }
      // Append final speech to whatever's already there (spoken OR typed), so
      // the two coexist and nothing gets overwritten.
      if (finalChunk) {
        setTranscript((prev) => (prev ? prev.replace(/\s+$/, "") + " " : "") + finalChunk.trim() + " ");
      }
      setInterim(liveInterim);
    };

    rec.onerror = (e: any) => {
      const err = e?.error || "";
      if (err === "no-speech" || err === "aborted") return;   // recoverable — onend restarts
      if (err === "not-allowed" || err === "service-not-allowed") {
        listeningRef.current = false;
        setMicError("Microphone access is blocked. Allow it in the address bar, or type your answer below.");
      } else if (err === "network") {
        setMicError("Speech service is unreachable right now — you can type your answer below.");
      } else {
        setMicError("Speech recognition hiccupped — you can keep speaking, or type your answer below.");
      }
    };

    // Chrome ends recognition after a pause even with continuous=true. As long
    // as we still want to listen, immediately restart it — this is the fix for
    // "it stopped capturing my answer".
    rec.onend = () => {
      if (!listeningRef.current) return;
      try { rec.start(); }
      catch { setTimeout(() => { if (listeningRef.current) try { rec.start(); } catch { /* noop */ } }, 400); }
    };

    try { rec.start(); recRef.current = rec; }
    catch { setTimeout(() => { if (listeningRef.current) spawnRecognition(SR); }, 400); }
  }

  async function submit(auto = false) {
    if (phase === "thinking") return;          // guard double-clicks
    const said = (transcript + " " + interim).trim();
    if (!said && !auto) { toast.error("Please answer before continuing"); return; }
    stopListening();
    setPhase("thinking");
    // Clear the box immediately rather than after the round trip — the next
    // question takes a couple of seconds to generate and speak, and leaving the
    // old answer sitting there made the button feel unresponsive.
    setTranscript(""); setInterim("");
    try {
      const r: any = await interviewApi.answer(interviewId, question.question_id, said);
      setTranscript("");
      if (r.completed) {
        // Flush the recording BEFORE queueing evaluation — complete() is what
        // wakes the worker that stitches the chunks, so the last ones must have
        // landed in S3 by then or they'd be missing from the playback.
        try { await recorderRef.current?.stop(); } catch { /* keep going */ }
        camStreamRef.current?.getTracks().forEach((t) => t.stop());
        await interviewApi.complete(interviewId);
        proctorRef.current?.stop();
        setPhase("done");
        router.push(`/session/${interviewId}/complete`);
      } else if (r.task) {
        // An interactive exercise takes this turn instead of a question. The
        // avatar introduces it in its own voice first, so the hand-off sounds
        // like the interviewer going practical, not a screen appearing.
        setTask(r.task);
        setAudioUrl(r.audio_url || "");
        setMarksUrl(r.speech_marks_url || "");
        // Exercises get their own, longer budget from the server.
        resetClock(r.answer_seconds);
        // speak() re-opens the mic when the intro finishes, so thinking aloud
        // is captured for the whole exercise. Setting the phase by hand here
        // fought that and left the two racing.
        speak(r.audio_url, r.speech_marks_url);
      } else {
        setQIndex((i) => i + 1);
        setQuestion(r.next_question);
        setAudioUrl(r.audio_url || "");
        setMarksUrl(r.speech_marks_url || "");
        setRepeatUsed(false);                 // a fresh replay allowance per question
        resetClock(r.answer_seconds);
        speak(r.audio_url, r.speech_marks_url);
      }
    } catch {
      toast.error("Could not submit your answer");
      setPhase("listening");
    }
  }

  async function submitTask(submission: any) {
    setTaskBusy(true);
    const said = (transcript + " " + interim).trim();
    stopListening();
    try {
      const r: any = await interviewApi.submitTask(
        interviewId, task.task_id, submission, said);
      setTask(null);
      setTranscript("");
      setQIndex((i) => i + 1);
      setQuestion(r.next_question);
      setAudioUrl(r.audio_url || "");
      setMarksUrl(r.speech_marks_url || "");
      setRepeatUsed(false);
      resetClock(r.answer_seconds);
      speak(r.audio_url, r.speech_marks_url);
    } catch {
      // Never strand the candidate on a broken exercise — let them carry on.
      toast.error("Could not submit the exercise — continuing the interview");
      setTask(null);
      setPhase("listening");
    } finally {
      setTaskBusy(false);
    }
  }

  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  return (
    // fixed inset-0 → covers the layout header so the room is exactly one
    // screen with no page scrollbar.
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-slate-950">
      <audio ref={ttsRef} hidden />

      {/* ── lockdown gate — fullscreen needs a real click ──────────────── */}
      {!started && (
        <div className="absolute inset-0 z-[60] grid place-items-center bg-slate-950 p-8">
          <div className="max-w-lg text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)]">
              <ShieldAlert className="h-8 w-8 text-white" />
            </div>
            <h1 className="mt-6 text-3xl font-semibold text-white">Enter secure interview mode</h1>
            <p className="mt-3 text-white/60">
              We'll switch to full screen and start monitoring. Leaving full screen,
              switching tabs or windows, and copy/paste are recorded and shared with
              the recruiter.
            </p>
            <ul className="mx-auto mt-6 max-w-sm space-y-2 text-left text-sm text-white/50">
              {["Stay in full screen for the whole interview",
                "Stay alone and in frame",
                "Don't switch tabs or apps",
                "Copy, paste and right-click are disabled"].map((t) => (
                <li key={t} className="flex gap-2"><span className="text-primary">•</span>{t}</li>
              ))}
            </ul>
            <Button size="lg" className="mt-8 h-14 w-full rounded-2xl text-base" onClick={begin}>
              I understand — begin interview
            </Button>
          </div>
        </div>
      )}
      {/* ── status bar ─────────────────────────────────────────────── */}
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
          <span className="text-xs text-white/50">Question</span>
          <span className="tabular text-sm font-semibold text-white">{qIndex} / {total}</span>
          <Progress value={(qIndex / total) * 100} className="h-1.5 w-28" />
        </div>
      </div>

      {/* ── stage ──────────────────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1">
        {/* YOU — full bleed */}
        <div className="relative flex-1 bg-gradient-to-br from-slate-900 via-slate-950 to-jazz-950/40">
          <video ref={selfRef} autoPlay muted playsInline className="h-full w-full object-cover" />

          {/* the 3D interviewer — small block over your video. The avatar still
              lip-syncs: it's driven by postMessage regardless of its size. */}
          <div className="absolute bottom-5 right-5 h-52 w-64 overflow-hidden rounded-2xl border-2 border-white/20 bg-slate-900 shadow-2xl">
            <iframe
              ref={avatarRef}
              src="/avatar/avatar.html"
              title="Interviewer"
              className="h-full w-full border-0"
              allow="autoplay"
            />
            <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">
              <Sparkles className="h-2.5 w-2.5" /> Interviewer
            </span>
          </div>

          {phase === "booting" && !fatal && (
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
                <p className="mt-4 text-xl font-semibold text-white">Couldn't start the interview</p>
                <p className="mt-2 text-sm text-white/60">
                  The question engine didn't respond. This is usually a Bedrock/model
                  configuration issue on the server.
                </p>
                <pre className="mt-4 max-h-40 overflow-auto rounded-lg bg-black/50 p-3 text-left text-xs text-amber-300/90">
                  {fatal}
                </pre>
                <Button className="mt-5" onClick={() => window.location.reload()}>Try again</Button>
              </div>
            </div>
          )}

          {/* who's talking right now */}
          <div className="absolute bottom-5 left-5 flex items-center gap-2">
            <Badge variant="secondary" className="gap-1">
              <Sparkles className="h-3 w-3" /> {phase === "speaking" ? "Interviewer speaking" : "AI Interviewer"}
            </Badge>
            {phase === "speaking" && (
              <div className="h-6 w-24"><Waveform bars={20} active color="bg-white/80" /></div>
            )}
          </div>

          {/* Jazz recording panel — replaces the old candidate PiP now that the
              candidate's own camera is the full-bleed stage. */}
          <div className="absolute right-5 top-5 w-52 overflow-hidden rounded-2xl border border-white/15 bg-slate-900/80 shadow-2xl backdrop-blur">
            <div className="flex items-center gap-2 border-b border-white/10 bg-gradient-to-r from-rose-600/25 to-transparent px-3 py-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-wide text-white">Recording</span>
              <span className="ml-auto font-mono text-[11px] text-white/70">{mm}:{ss}</span>
            </div>
            <div className="space-y-2 px-3 py-3">
              <div className="flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-rose-500 to-red-600 text-[11px] font-black text-white">
                  J
                </span>
                <div className="leading-tight">
                  <p className="text-[11px] font-semibold text-white">Jazz</p>
                  <p className="text-[10px] text-white/50">Interview session</p>
                </div>
              </div>
              <div className="space-y-1 border-t border-white/10 pt-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-white/50">Camera & mic</span>
                  <span className="text-emerald-400">● Live</span>
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-white/50">Proctoring</span>
                  <span className={violations ? "text-amber-400" : "text-emerald-400"}>
                    {violations ? `${violations} flag${violations === 1 ? "" : "s"}` : "● Clear"}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-white/50">Progress</span>
                  <span className="text-white/70">{qIndex} / {total}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── right rail: current question + repeat + your transcript ─── */}
        {/* An interactive exercise takes over this rail while it is live. The
            avatar, timer and proctoring all keep running underneath — the
            session never restarts, so it reads as one continuous interview. */}
        {task ? (
          <div className="flex w-[520px] shrink-0 flex-col border-l border-white/10 bg-slate-950 p-4">
            <InteractiveTask task={task} onSubmit={submitTask} busy={taskBusy} />
          </div>
        ) : (
        <div className="flex w-[400px] shrink-0 flex-col gap-3 border-l border-white/10 bg-slate-950 p-4">
          <Card className="shrink-0 border-white/10 bg-white/5 p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-secondary">
                <Sparkles className="h-3.5 w-3.5" /> Question {qIndex} / {total}
              </span>
              <Button
                variant="ghost" size="sm" onClick={repeat}
                disabled={repeatUsed || phase !== "listening"}
                title={repeatUsed ? "You can repeat each question once" : "Hear the question again"}
                className="h-7 gap-1 text-xs text-white/70 hover:text-white disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" /> {repeatUsed ? "Repeated" : "Repeat once"}
              </Button>
            </div>

            {/* Countdown for this answer. Turns amber then red so it is felt
                before it bites, and a replay puts it back to full. */}
            <div className="mt-3 flex items-center gap-2">
              <Clock className={cn("h-3.5 w-3.5",
                left <= 15 ? "text-rose-400" : left <= 30 ? "text-amber-400" : "text-white/40")} />
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                <div
                  className={cn("h-full rounded-full transition-all duration-1000 ease-linear",
                    left <= 15 ? "bg-rose-500" : left <= 30 ? "bg-amber-400" : "bg-jazz-500")}
                  style={{ width: `${answerSecs ? (left / answerSecs) * 100 : 0}%` }}
                />
              </div>
              <span className={cn("w-11 text-right font-mono text-xs tabular-nums",
                left <= 15 ? "text-rose-300" : "text-white/50")}>
                {String(Math.floor(left / 60)).padStart(2, "0")}:
                {String(left % 60).padStart(2, "0")}
              </span>
            </div>
            <p className="mt-2 text-[15px] font-medium leading-relaxed text-white">
              {question?.question ?? "…"}
            </p>
          </Card>

          {/* only your own words — a live transcript of your answer */}
          <Card className="flex min-h-0 flex-1 flex-col border-white/10 bg-white/5">
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5">
              <span className="text-sm font-semibold text-white">Your answer</span>
              <span className={cn("flex items-center gap-1.5 text-xs",
                phase === "listening" ? "text-emerald-400" : "text-white/40")}>
                <Mic className="h-3.5 w-3.5" />
                {phase === "listening" ? "Listening…"
                  : phase === "speaking" ? "Interviewer speaking…"
                    : phase === "thinking" ? "Thinking…" : "…"}
              </span>
            </div>

            <div className="flex min-h-0 flex-1 flex-col p-4">
              {/* Editable: speech fills this in, and you can always type or fix it
                  here — so a flaky mic never blocks finishing the interview. */}
              <textarea
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                disabled={phase !== "listening"}
                placeholder={phase === "speaking"
                  ? "Listen to the question…"
                  : "Speak your answer — it appears here. You can also type or edit it."}
                className="min-h-0 flex-1 w-full resize-none rounded-lg border border-white/10 bg-white/5 p-3 text-sm leading-relaxed text-white/90 placeholder:text-white/30 focus:border-emerald-400/50 focus:outline-none disabled:opacity-60"
              />
              {interim && (
                <p className="mt-1.5 px-1 text-xs italic text-emerald-400/70">{interim}</p>
              )}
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
          <Button
            variant="ghost"
            className="w-full text-white/50 hover:text-white"
            onClick={() => { proctorRef.current?.stop(); router.push(`/session/${interviewId}/complete`); }}
          >
            <PhoneOff className="h-4 w-4" /> End interview
          </Button>
        </div>
        )}
      </div>

      {/* ── fullscreen nag ─────────────────────────────────────────── */}
      {!inFullscreen && phase !== "booting" && (
        <button
          onClick={() => proctorRef.current?.requestFullscreen()}
          className="absolute inset-x-0 bottom-0 z-30 flex items-center justify-center gap-2 bg-amber-500/90 py-2 text-sm font-medium text-amber-950"
        >
          <Maximize2 className="h-4 w-4" /> Return to full screen — leaving is recorded
        </button>
      )}
    </div>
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
