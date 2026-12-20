"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle, ArrowRight, Camera, Check, Lightbulb, Mic, UserCheck, Volume2, Waves,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { primeSpeech, speakText, ttsSupported } from "@/components/interview/voice";
import { candidateSession, type CandidateSession } from "@/lib/api";
import { cn } from "@/lib/utils";

type State = "idle" | "ok" | "denied";

export default function DeviceCheckPage() {
  const router = useRouter();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const rafRef = React.useRef(0);
  const [session, setSession] = React.useState<CandidateSession | null>(null);
  const [cam, setCam] = React.useState<State>("idle");
  const [mic, setMic] = React.useState<State>("idle");
  const [level, setLevel] = React.useState(0);
  const [insecure, setInsecure] = React.useState(false);
  const [noDevice, setNoDevice] = React.useState(false);
  const [speech, setSpeech] = React.useState(true);
  // The interview video must reach the server as WebM; a browser that can't
  // record it can't take the interview (Chrome and Edge can).
  const [canRecord, setCanRecord] = React.useState(true);
  const [tts, setTts] = React.useState(false);
  const sttRef = React.useRef<any>(null);
  const [stt, setStt] = React.useState<"idle" | "listening" | "ok" | "failed">("idle");
  const [heard, setHeard] = React.useState("");
  const [sttError, setSttError] = React.useState("");

  React.useEffect(() => {
    const s = candidateSession.get();
    if (!s) { router.replace("/"); return; }
    setSession(s);
    setSpeech(!!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition));
    setTts(ttsSupported());
    setCanRecord(typeof MediaRecorder !== "undefined"
      && ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
        .some((t) => MediaRecorder.isTypeSupported(t)));
    start();
    return () => {
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      try { sttRef.current?.abort(); } catch { /* not running */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start() {
    // Camera and mic are only exposed on a secure context (https or
    // localhost). Over plain http getUserMedia doesn't exist, and telling the
    // candidate to "allow access" sends them hunting for a prompt that will
    // never appear — so name the real problem.
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setInsecure(true);
      setCam("denied"); setMic("denied");
      return;
    }
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCam(stream.getVideoTracks().length ? "ok" : "denied");
      setMic(stream.getAudioTracks().length ? "ok" : "denied");
      setNoDevice(false);
      meter(stream);
    } catch (err) {
      const name = (err as DOMException)?.name;
      setNoDevice(name === "NotFoundError" || name === "OverconstrainedError");
      setCam("denied"); setMic("denied");
    }
  }

  function meter(stream: MediaStream) {
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        setLevel(Math.min(100, (data.reduce((a, b) => a + b, 0) / data.length) * 2.2));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* audio context blocked */ }
  }

  // "idle" | "playing" | "ok" | "failed" — the button used to give no sign at
  // all, so a silent voice looked exactly like a working one.
  const [voiceTest, setVoiceTest] = React.useState<"idle" | "playing" | "ok" | "failed">("idle");

  async function testVoice() {
    primeSpeech();   // inside the click, before any await: unlocks speech for the pages that follow
    setVoiceTest("playing");
    const spoke = await speakText(
      "Hello! This is how your interviewer will sound. If you can hear me, you're all set.", "en-US").done;
    setVoiceTest(spoke ? "ok" : "failed");
  }

  /**
   * A real speech-to-text test, not just "the browser has the API": the
   * candidate says a few words and sees them come back. This is where a
   * network that blocks the speech service shows up — before the interview,
   * not in the middle of an answer.
   */
  function testSpeech() {
    const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    try { sttRef.current?.abort(); } catch { /* not running */ }
    const rec = new SR();
    sttRef.current = rec;
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    let heard = "";
    setStt("listening"); setHeard(""); setSttError("");
    const giveUp = setTimeout(() => { try { rec.abort(); } catch { /* ended */ } }, 9000);
    rec.onresult = (e: any) => {
      heard = Array.from(e.results).map((r: any) => r[0].transcript).join(" ").trim();
      setHeard(heard);
    };
    rec.onerror = (e: any) => {
      const err = e?.error || "";
      if (err === "network") setSttError("The speech service can't be reached from this network — you can still type your answers.");
      else if (err === "not-allowed" || err === "service-not-allowed") setSttError("Microphone access for speech is blocked — allow it in the address bar.");
      else if (err === "audio-capture") setSttError("No microphone was found for speech.");
    };
    rec.onend = () => {
      clearTimeout(giveUp);
      if (heard) setStt("ok");
      else {
        setStt("failed");
        setSttError((m) => m || "We didn't hear any words. Check your microphone and try again — or type your answers.");
      }
    };
    try { rec.start(); } catch { setStt("failed"); setSttError("Speech-to-text couldn't start — try again."); }
  }

  const ready = cam === "ok" && mic === "ok" && canRecord;

  return (
    // On a laptop or desktop the whole check fits the screen under the header —
    // nothing to scroll past to reach Continue. Phones stack and scroll as usual.
    <div className="flex flex-1 items-center justify-center px-6 py-6">
      <div className="grid w-full max-w-6xl gap-6 lg:h-[min(620px,calc(100dvh-7rem))] lg:grid-cols-[380px_1fr]">
        <div className="flex flex-col rounded-3xl border border-border bg-card/80 p-6 shadow-xl backdrop-blur-2xl lg:min-h-0 lg:overflow-y-auto">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {session ? `${session.candidate_name} · ${session.role_title}` : " "}
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight">Device check</h1>
          <p className="mt-1 text-sm text-muted-foreground">Let&apos;s make sure we can see and hear you.</p>

          <div className="mt-5 space-y-2">
            <Row icon={Camera} label="Camera" state={cam} hint="Allow access when prompted" />
            <Row icon={Mic} label="Microphone" state={mic} hint="Speak — the bar should move" />
            <Row
              icon={Waves}
              label="Speech-to-text"
              state={speech ? "ok" : "denied"}
              hint=""
              okText="Your answers will be transcribed live"
              badText="Not supported here — use Chrome or Edge, or type your answers"
            />
          </div>

          <div className="mt-4">
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Microphone level</p>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-success transition-[width] duration-75" style={{ width: `${level}%` }} />
            </div>
          </div>

          {tts && (
            <>
              <Button variant="outline" className="mt-4 w-full" onClick={testVoice} disabled={voiceTest === "playing"}>
                <Volume2 /> {voiceTest === "playing" ? "Playing…" : "Test the interviewer\u2019s voice"}
              </Button>
              {voiceTest === "ok" && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Didn&apos;t hear it? Turn up your volume or check your speaker/headphones, then try again.
                </p>
              )}
              {voiceTest === "failed" && (
                <p className="mt-2 text-xs text-destructive">
                  Your browser couldn&apos;t play the interviewer&apos;s voice. Please use the latest Google Chrome
                  or Microsoft Edge. The questions will still appear on screen as text.
                </p>
              )}
            </>
          )}

          {speech && (
            <div className="mt-2">
              <Button variant="outline" className="w-full" onClick={testSpeech} disabled={stt === "listening"}>
                <Mic /> {stt === "listening" ? "Listening — say a few words…" : "Test speech-to-text"}
              </Button>
              {stt === "ok" && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs text-success">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> We heard: “{heard}”
                </p>
              )}
              {stt === "listening" && heard && (
                <p className="mt-1.5 text-xs italic text-muted-foreground">“{heard}”</p>
              )}
              {stt === "failed" && sttError && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs text-[hsl(var(--warning))]">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {sttError}
                </p>
              )}
            </div>
          )}

          {cam === "denied" && !insecure && (
            <Button variant="outline" className="mt-4 w-full" onClick={start}>Retry camera access</Button>
          )}

          {!canRecord && (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              This browser can&apos;t record the interview video. Please open your interview link in
              Google Chrome or Microsoft Edge.
            </p>
          )}

          {/* Pinned to the bottom of the panel, always at least a gap below the rest. */}
          <div className="mt-auto shrink-0 pt-5">
            <Button
              size="lg"
              className="h-12 w-full"
              disabled={!ready}
              onClick={() => {
                streamRef.current?.getTracks().forEach((t) => t.stop());
                router.push("/interview/environment");
              }}
            >
              {ready ? "I'm ready — continue" : "Waiting for camera & mic…"} <ArrowRight />
            </Button>
          </div>
        </div>

        <div className="relative min-h-[360px] overflow-hidden rounded-3xl border border-border bg-slate-950 shadow-xl lg:min-h-0">
          <video ref={videoRef} autoPlay muted playsInline
            className="absolute inset-0 h-full w-full -scale-x-100 object-cover" />
          {cam !== "ok" && (
            <div className="absolute inset-0 grid place-items-center bg-slate-950/80 text-center">
              <div className="px-8">
                <AlertCircle className="mx-auto h-10 w-10 text-amber-400" />
                <p className="mt-3 text-lg font-medium text-white">
                  {insecure ? "This page must be opened over HTTPS"
                    : noDevice ? "No camera found"
                      : cam === "denied" ? "Camera blocked" : "Starting camera…"}
                </p>
                <p className="mt-1 max-w-md text-sm text-white/60">
                  {insecure
                    ? "Browsers only allow camera and microphone access on a secure (https://) address. Please reopen the interview using its https link."
                    : noDevice ? "Connect a camera and microphone, then hit Retry."
                      : cam === "denied"
                        ? "Click the camera icon in your browser's address bar, allow access, then hit Retry."
                        : "Allow access when your browser asks."}
                </p>
              </div>
            </div>
          )}
          {cam === "ok" && (
            <span className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-emerald-500/90 px-3 py-1 text-xs font-medium text-white">
              <Check className="h-3 w-3" /> Camera live
            </span>
          )}
          {/* Tips sit on the picture they're about, which keeps the left panel short. */}
          <div className="absolute inset-x-0 bottom-0 flex flex-wrap gap-x-5 gap-y-1.5 bg-gradient-to-t from-black/75 via-black/45 to-transparent px-5 pb-4 pt-10 text-xs text-white/90">
            {[
              { i: Lightbulb, t: "Sit in a well-lit room, facing the light" },
              { i: UserCheck, t: "Stay alone and in frame the whole time" },
              { i: Volume2, t: "Find a quiet space — use headphones if you can" },
            ].map((x) => (
              <p key={x.t} className="flex items-center gap-1.5">
                <x.i className="h-3.5 w-3.5 shrink-0" /> {x.t}
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, state, hint, okText = "Working", badText = "Blocked — allow access" }: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  state: State;
  hint: string;
  okText?: string;
  badText?: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border bg-background/60 px-4 py-3">
      <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
        state === "ok" ? "bg-success/10 text-success"
          : state === "denied" ? "bg-danger/10 text-danger" : "bg-muted text-muted-foreground")}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">
          {state === "ok" ? okText : state === "denied" ? badText : hint}
        </p>
      </div>
      {state === "ok" && <Check className="h-5 w-5 text-success" />}
      {state === "denied" && <AlertCircle className="h-5 w-5 text-danger" />}
    </div>
  );
}
