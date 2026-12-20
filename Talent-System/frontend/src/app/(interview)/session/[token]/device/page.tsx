"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { Camera, Mic, Check, AlertCircle, ArrowRight, Lightbulb, Volume2, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type State = "idle" | "ok" | "denied";

export default function DevicePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const [cam, setCam] = React.useState<State>("idle");
  const [mic, setMic] = React.useState<State>("idle");
  const [level, setLevel] = React.useState(0);
  const [insecure, setInsecure] = React.useState(false);
  const [noDevice, setNoDevice] = React.useState(false);

  React.useEffect(() => {
    start();
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start() {
    // Browsers only expose camera/mic on a SECURE CONTEXT — https, or
    // localhost. Served over plain http from an IP, navigator.mediaDevices is
    // undefined and getUserMedia throws a TypeError. Telling the candidate to
    // "allow access" there sends them hunting for a permission prompt that
    // will never appear, so name the real problem instead.
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setInsecure(true);
      setCam("denied"); setMic("denied");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCam(stream.getVideoTracks().length ? "ok" : "denied");
      setMic(stream.getAudioTracks().length ? "ok" : "denied");
      meter(stream);
    } catch (err) {
      // NotAllowedError => the candidate declined, and Retry is worth offering.
      // NotFoundError   => no device attached at all.
      const name = (err as DOMException)?.name;
      setNoDevice(name === "NotFoundError" || name === "OverconstrainedError");
      setCam("denied"); setMic("denied");
    }
  }

  // live mic level
  function meter(stream: MediaStream) {
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        setLevel(Math.min(100, (data.reduce((a, b) => a + b, 0) / data.length) * 2.2));
        requestAnimationFrame(tick);
      };
      tick();
    } catch { /* audio ctx blocked */ }
  }

  const ready = cam === "ok" && mic === "ok";

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <div className="grid w-full max-w-6xl gap-6 lg:grid-cols-[380px_1fr]">
        {/* ── instructions: LEFT ───────────────────────────────── */}
        <div className="rounded-3xl border border-white/15 bg-white/70 p-8 shadow-2xl backdrop-blur-2xl dark:bg-slate-900/60">
          <h1 className="text-3xl font-semibold tracking-tight">Device check</h1>
          <p className="mt-2 text-muted-foreground">
            Let's make sure we can see and hear you.
          </p>

          <div className="mt-7 space-y-3">
            <Row icon={Camera} label="Camera" state={cam} hint="Allow access when prompted" />
            <Row icon={Mic} label="Microphone" state={mic} hint="Speak — the bar should move" />
          </div>

          {/* mic level */}
          <div className="mt-5">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Microphone level</p>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-500 transition-[width] duration-75"
                style={{ width: `${level}%` }}
              />
            </div>
          </div>

          <div className="mt-7 space-y-2.5 rounded-2xl border border-border/60 bg-muted/40 p-4 text-sm">
            {[
              { i: Lightbulb, t: "Sit in a well-lit room, face the light" },
              { i: UserCheck, t: "Stay alone and in frame the whole time" },
              { i: Volume2, t: "Find a quiet space — we transcribe your voice" },
            ].map((x) => (
              <p key={x.t} className="flex items-start gap-2.5 text-muted-foreground">
                <x.i className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {x.t}
              </p>
            ))}
          </div>

          {cam === "denied" && (
            <Button variant="outline" className="mt-5 w-full" onClick={start}>
              Retry camera access
            </Button>
          )}

          <Button
            size="lg"
            className="mt-5 h-14 w-full rounded-2xl text-base"
            disabled={!ready}
            onClick={() => router.push(`/session/${token}/identity`)}
          >
            {ready ? "Continue" : "Waiting for camera & mic…"} <ArrowRight className="h-5 w-5" />
          </Button>
        </div>

        {/* ── camera: BIG, RIGHT ───────────────────────────────── */}
        <div className="relative overflow-hidden rounded-3xl border border-white/15 bg-slate-950 shadow-2xl">
          <video
            ref={videoRef}
            autoPlay muted playsInline
            className="h-full min-h-[420px] w-full object-cover lg:min-h-[560px]"
          />
          {cam !== "ok" && (
            <div className="absolute inset-0 grid place-items-center bg-slate-950/80 text-center">
              <div className="px-8">
                <AlertCircle className="mx-auto h-10 w-10 text-amber-400" />
                <p className="mt-3 text-lg font-medium text-white">
                  {insecure
                    ? "This page must be opened over HTTPS"
                    : noDevice
                      ? "No camera found"
                      : cam === "denied" ? "Camera blocked" : "Starting camera…"}
                </p>
                <p className="mt-1 max-w-md text-sm text-white/60">
                  {insecure
                    ? "Browsers only allow camera and microphone access on a secure (https://) address. This interview link is being served over plain http, so no permission prompt can appear. Please reopen it using the https link."
                    : noDevice
                      ? "Connect a camera and microphone, then hit Retry."
                      : cam === "denied"
                        ? "Click the camera icon in your browser's address bar and allow access, then hit Retry."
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
        </div>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, state, hint }: any) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-background/60 p-4">
      <div className={cn("flex h-10 w-10 items-center justify-center rounded-xl",
        state === "ok" ? "bg-emerald-500/10 text-emerald-500"
          : state === "denied" ? "bg-red-500/10 text-red-500" : "bg-muted text-muted-foreground")}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{label}</p>
        <p className="truncate text-xs text-muted-foreground">
          {state === "ok" ? "Working" : state === "denied" ? "Blocked — allow access" : hint}
        </p>
      </div>
      {state === "ok" && <Check className="h-5 w-5 text-emerald-500" />}
      {state === "denied" && <AlertCircle className="h-5 w-5 text-red-500" />}
    </div>
  );
}
