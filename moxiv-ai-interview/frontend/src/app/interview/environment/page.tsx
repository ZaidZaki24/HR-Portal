"use client";

/**
 * Environment verification — four spoken camera moves before the interview.
 *
 *   Start → "move the camera to your right" → "to your left" → "upward" →
 *   "downward" → verified → interview
 *
 * Every instruction is spoken AND shown, and a step only completes once the
 * camera has actually moved that way (env-scan.ts measures it from the
 * image). A photo is taken at the end of each move and saved to the screening
 * log with every instruction, movement, warning and the final status.
 *
 * Design notes from real use:
 *   - Moves are measured from where the camera STARTED, not step by step, so
 *     turning back towards the middle to read the screen is fine — earlier,
 *     that ordinary glance registered as "wrong direction".
 *   - The camera faces the candidate, so "right" honestly means opposite
 *     things to different people. Their first real move (25°, not a nudge)
 *     sets which side is "right"; "left" must then be the other side.
 *   - A wrong-direction warning fires once per excursion, never on repeat
 *     while the candidate holds still.
 *   - A live dot shows where the system thinks the camera is pointing.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, CheckCircle2, Loader2,
  RotateCcw, RotateCw, ScanLine, Volume2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { chime, onEveryFrame, RotationTracker, snapshot } from "@/components/interview/env-scan";
import { primeSpeech, speakText, stopSpeech } from "@/components/interview/voice";
import { candidateSession, environmentApi, interviewApi, type EnvSummary } from "@/lib/api";
import { cn } from "@/lib/utils";

const SIDE_DEG = 25;              // how far to turn left/right from the start
const TILT_DEG = 12;              // how far to tilt up/down from the start
const NO_PROGRESS_MS = 8000;      // re-prompt after this long without progress
const STILL_MS = 5000;            // no movement at all for this long = stationary
const PAD_RANGE = 40;             // degrees shown from the centre to the edge of the dot pad

type Dir = "right" | "left" | "up" | "down";
type Step = { id: Dir; say: string; show: string };

const STEPS: Step[] = [
  { id: "right", say: "Please move the camera slowly to your right.", show: "Move the camera to your right" },
  { id: "left", say: "Now move the camera to your left.", show: "Now move the camera to your left" },
  { id: "up", say: "Please move the camera upward.", show: "Please move the camera upward" },
  { id: "down", say: "Now move the camera downward.", show: "Now move the camera downward" },
];
const ICONS = { right: ArrowRight, left: ArrowLeft, up: ArrowUp, down: ArrowDown };

const SAY = {
  intro: "Let's check your surroundings. Follow my instructions, and move slowly.",
  noMove: "No camera movement detected. Please move your camera to continue the environment verification.",
  wrongWay: (step: Step) => `That's the wrong direction. ${step.say}`,
  tooFast: "Please move a little more slowly.",
  dark: "It is too dark to see your surroundings. Please turn on a light.",
  passed: "Environment verified. You can now start your interview.",
  liveFirst: (action: string) => `Last step. ${action}, and hold it until the photo is taken.`,
  liveAgain: (action: string) => `I couldn't see that clearly. Let's try another one. ${action}, and hold it.`,
  liveMore: (action: string) => `Thank you. Now: ${action}, and hold it.`,
  identity: "Last steps. Hold your CNIC card next to your face, with the photo side facing the camera.",
  identityAgain: "I couldn't check your card. Hold your CNIC next to your face, photo side to the camera, and keep still.",
};

// The live check: how long the candidate has to do the action before the photo.
const LIVE_TRIES = 6;          // the CNIC check, the actions, and a retry or two

type Phase = "loading" | "intro" | "scanning" | "liveness" | "saving" | "passed" | "failed" | "unverified";
type Shot = { position: string; url: string };

const fresh = () => ({
  attempt: 0, step: 0,
  rawH: 0, sign: 0, v: 0,                 // horizontal (tracker units) and vertical, from the start
  hAtRight: null as number | null,        // where the right / up photos were taken
  vAtUp: null as number | null,
  best: 0, lastProgress: 0, lastMotion: 0, wrongActive: false,
  busy: false, movementLogged: false, lastTooFast: 0, lastDark: 0,
  recent: [] as { t: number; m: number; ok: boolean }[],
  uploads: [] as Promise<unknown>[],
});

export default function EnvironmentPage() {
  const router = useRouter();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const trackerRef = React.useRef<RotationTracker | null>(null);
  const stopLoopRef = React.useRef<(() => void) | null>(null);

  const [phase, setPhase] = React.useState<Phase>("loading");
  const [summary, setSummary] = React.useState<EnvSummary | null>(null);
  const [who, setWho] = React.useState({ name: "", role: "" });
  const [camReady, setCamReady] = React.useState(false);
  const [stepIdx, setStepIdx] = React.useState(0);
  const [dot, setDot] = React.useState({ h: 0, v: 0 });
  const [shots, setShots] = React.useState<Shot[]>([]);
  const [moving, setMoving] = React.useState(false);
  const [warning, setWarning] = React.useState("");
  const [failReason, setFailReason] = React.useState("");
  const [starting, setStarting] = React.useState(false);
  const [live, setLive] = React.useState<{ action: string; count: number; checking: boolean } | null>(null);

  // Per-attempt state the per-frame loop reads without re-rendering.
  const s = React.useRef(fresh());
  const stopLoop = () => { stopLoopRef.current?.(); stopLoopRef.current = null; };

  // ── load: session, current status, camera ────────────────────────────────
  React.useEffect(() => {
    const sess = candidateSession.get();
    if (!sess) { router.replace("/"); return; }
    setWho({ name: sess.candidate_name, role: sess.role_title });
    (async () => {
      try {
        const st: any = await interviewApi.status();
        if (st.status !== "REGISTERED" || !st.environment_required) {
          router.replace("/interview/room");
          return;
        }
        setSummary(st.environment);
        if (st.environment.status === "PASSED") setPhase("passed");
        else if (st.environment.status === "FAILED") setPhase("unverified");
        else setPhase("intro");
      } catch (e: any) {
        toast.error(e.message);
        setPhase("intro");
      }
    })();
    openCamera();
    return () => {
      stopLoop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      // A plain cancel() here, on the way to the interview, could catch the
      // last instruction queued-but-unstarted and jam the voice for the
      // interviewer's first question. stopSpeech() stops it safely.
      stopSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function openCamera() {
    try {
      // 16:9 so the frame spans the full sensor width — see env-scan.ts.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCamReady(true);
      return true;
    } catch {
      setCamReady(false);
      return false;
    }
  }

  // Each new instruction replaces the one still being spoken (voice.ts).
  const say = (text: string) => speakText(text, "en-US");

  /**
   * A network blip must not fail the whole scan: retry a few times with a
   * short backoff. A refusal from the server (4xx) is final and shown as is.
   */
  async function retry<T>(send: () => Promise<T>, tries = 4): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await send();
      } catch (e: any) {
        const final = e?.status && e.status !== 429 && e.status < 500;
        if (final || i >= tries) throw e;
        await new Promise((r) => setTimeout(r, 700 * i));
      }
    }
  }
  const log = (type: string, data: Record<string, any> = {}) =>
    environmentApi.event(type, s.current.attempt, data).then((r) => { setSummary(r); return r; })
      .catch(() => null);

  /** Horizontal position from the start, towards the candidate's "right" (positive). */
  const hOf = (st = s.current) => (st.sign || 1) * st.rawH;

  /**
   * How far the camera is towards the current step's goal, in degrees.
   *
   * Left and down also count the swing from where the previous photo was
   * taken (right / up): swinging back across by twice the goal is the same
   * as reaching the goal on the far side, but it isn't thrown off by drift
   * the motion estimate built up before that photo — which used to leave some
   * candidates turning and turning without "left" ever completing.
   */
  function progressOf(step: Step, st = s.current) {
    switch (step.id) {
      case "right": return st.sign ? hOf(st) : Math.abs(st.rawH);   // either side, until calibrated
      case "left": return Math.max(-hOf(st),
        st.hAtRight === null ? -Infinity : st.hAtRight - hOf(st) - SIDE_DEG);
      case "up": return st.v;
      case "down": return Math.max(-st.v,
        st.vAtUp === null ? -Infinity : st.vAtUp - st.v - TILT_DEG);
    }
  }
  const goalOf = (step: Step) => (step.id === "up" || step.id === "down" ? TILT_DEG : SIDE_DEG);

  function beginStep(i: number, prefix = "") {
    const st = s.current;
    const step = STEPS[i];
    st.step = i;
    st.best = progressOf(step);
    st.lastProgress = performance.now();
    st.wrongActive = false;
    setStepIdx(i);
    setWarning("");
    say(prefix + step.say);
    log("step_started", { step: step.id, instruction: step.say });
  }

  // ── start ────────────────────────────────────────────────────────────────
  async function start() {
    primeSpeech();            // inside the click, before any await: unlocks the spoken instructions
    setStarting(true);
    stopLoop();
    const attempt = (summary?.attempts || 0) + 1;
    s.current = { ...fresh(), attempt, lastMotion: performance.now() };
    await log("start_clicked");
    if (!streamRef.current && !(await openCamera())) {
      await log("camera_unavailable");
      toast.error("Camera access is needed for the environment verification");
      setStarting(false);
      return;
    }
    await log("verification_started");
    // The server checks the camera's name against known virtual-camera software;
    // the scan can't pass with one.
    await log("camera_info", { label: streamRef.current?.getVideoTracks()[0]?.label || "" });
    const video = videoRef.current!;
    trackerRef.current = new RotationTracker(video);
    setShots([]);
    setDot({ h: 0, v: 0 });
    setFailReason("");
    setPhase("scanning");
    setStarting(false);
    beginStep(0, SAY.intro + " ");
    // Every camera frame, not a timer: a hand-moved laptop moves in quick
    // jerks, and sparse samples miss most of them.
    stopLoopRef.current = onEveryFrame(video, tick);
  }

  // ── per-frame loop ───────────────────────────────────────────────────────
  function tick() {
    const video = videoRef.current;
    const tracker = trackerRef.current;
    const st = s.current;
    if (!video || !tracker) return;
    const sample = tracker.sample(video);
    if (!sample) return;
    const now = performance.now();
    const step = STEPS[st.step];

    // Movement is always accumulated, even while a photo is being taken.
    st.rawH += sample.rightDeg;
    st.v += sample.upDeg;
    st.recent.push({ t: now, m: Math.abs(sample.rightDeg) + Math.abs(sample.upDeg), ok: sample.measurable });
    while (st.recent.length && now - st.recent[0].t > 1500) st.recent.shift();
    const anyMotion = st.recent.reduce((a, r) => a + r.m, 0) > 1.2;
    if (anyMotion) st.lastMotion = now;
    setMoving(anyMotion);
    setDot({ h: hOf(), v: st.v });
    if (st.busy) return;

    if (anyMotion && !st.movementLogged) {
      st.movementLogged = true;
      log("movement_detected", { step: step.id });
    }

    // Lighting / blur hints.
    const lastSecond = st.recent.filter((r) => now - r.t < 1000);
    const blurry = lastSecond.length >= 10 && lastSecond.filter((r) => !r.ok).length / lastSecond.length > 0.5;
    if (sample.brightness < 25 && now - st.lastDark > 10000) {
      st.lastDark = now;
      setWarning("It's too dark to see your surroundings — please turn on a light.");
      say(SAY.dark);
    } else if (blurry && sample.brightness >= 25 && now - st.lastTooFast > 6000) {
      st.lastTooFast = now;
      setWarning("You're moving too fast — please slow down.");
      say(SAY.tooFast);
      log("too_fast", { step: step.id });
    }

    const p = progressOf(step);
    if (p > st.best + 1) {
      st.best = p;
      st.lastProgress = now;
    }

    // Wrong direction — once per excursion, reset once they come back.
    const h = hOf(), v = st.v;
    const wrongNow =
      (step.id === "left" && h > SIDE_DEG + 15)
      || (step.id === "up" && v < -10)
      || (step.id === "down" && v > TILT_DEG + 13);
    const cleared =
      step.id === "right"
      || (step.id === "left" && h < SIDE_DEG + 5)
      || (step.id === "up" && v > -4)
      || (step.id === "down" && v < TILT_DEG + 6);
    if (wrongNow && !st.wrongActive) {
      st.wrongActive = true;
      st.lastProgress = now;
      setWarning(`Wrong direction — ${step.show.toLowerCase()}.`);
      say(SAY.wrongWay(step));
      log("wrong_direction", { step: step.id, expected: step.id });
    } else if (st.wrongActive && cleared) {
      st.wrongActive = false;
      setWarning("");
    }

    // Nothing achieved for a while: keep prompting until it is.
    if (now - st.lastProgress > NO_PROGRESS_MS) {
      st.lastProgress = now;
      if (now - st.lastMotion > STILL_MS) {
        setWarning("No camera movement detected. Please move your camera to continue the environment verification.");
        say(`${SAY.noMove} ${step.say}`);
        log("no_movement", { step: step.id, seconds_still: Math.round((now - st.lastMotion) / 1000) });
      } else {
        setWarning(`Keep going — ${step.show.toLowerCase()}.`);
        say(step.say);
        log("instruction_repeated", { step: step.id, instruction: step.say });
      }
    }

    if (p >= goalOf(step)) completeStep(p);
  }

  async function completeStep(measured: number) {
    const st = s.current;
    const step = STEPS[st.step];
    if (step.id === "right" && !st.sign) {
      // Their first real move sets which side is "right" from now on.
      st.sign = Math.sign(st.rawH) || 1;
      log("direction_calibrated", { camera_turn: st.sign > 0 ? "camera-left" : "camera-right" });
    }
    st.busy = true;
    // Where this photo was taken: the opposite move is measured from here.
    if (step.id === "right") st.hAtRight = hOf(st);
    if (step.id === "up") st.vAtUp = st.v;
    const blob = await snapshot(videoRef.current!);
    if (!blob) { st.busy = false; return; }
    setShots((x) => [...x.filter((y) => y.position !== step.id), { position: step.id, url: URL.createObjectURL(blob) }]);
    chime();
    const camera = streamRef.current?.getVideoTracks()[0]?.label || "";
    const upload = retry(() => environmentApi.capture(st.attempt, step.id, blob, measured, camera));
    st.uploads.push(upload);

    if (st.step === STEPS.length - 1) {
      stopLoop();
      try {
        await Promise.all(st.uploads);
        if (!(await liveCheck(st.attempt))) {
          fail("the identity check or the live check wasn't completed on camera");
          return;
        }
        setPhase("saving");
        say("Captured. Checking your scan.");
        const r = await retry(() => environmentApi.complete(st.attempt));
        setSummary(r);
        setPhase("passed");
        say(SAY.passed);
      } catch (e: any) {
        fail(e.message || "the images could not be saved");
      }
      return;
    }
    st.busy = false;
    beginStep(st.step + 1, "Captured. ");
  }

  /**
   * The live check (VAPT VULN-003): the server picks a random action, the
   * candidate does it, and a photo goes back within its time window. A
   * recording or injected video can't follow an instruction it never heard.
   * Another action is given if one wasn't seen, or if the server asks for two.
   */
  async function liveCheck(attempt: number): Promise<boolean> {
    setPhase("liveness");
    let said: "first" | "again" | "more" | "identity-done" = "first";
    for (let i = 0; i < LIVE_TRIES; i++) {
      const ch = await retry(() => environmentApi.livenessChallenge(attempt));
      setLive({ action: ch.instruction, count: ch.prepare_seconds, checking: false });
      say(ch.kind === "identity"
        ? (said === "first" ? SAY.identity : SAY.identityAgain)
        : said === "again" ? SAY.liveAgain(ch.instruction)
        : said === "more" || said === "identity-done" ? SAY.liveMore(ch.instruction) : SAY.liveFirst(ch.instruction));
      for (let n = ch.prepare_seconds; n > 0; n--) {
        setLive({ action: ch.instruction, count: n, checking: false });
        await new Promise((r) => setTimeout(r, 1000));
      }
      const blob = await snapshot(videoRef.current!);
      if (!blob) return false;
      chime();
      setLive({ action: ch.instruction, count: 0, checking: true });
      // Sent once: a retry would be refused as "already answered".
      const r = await environmentApi.liveness(attempt, ch.challenge_ref, blob);
      if (r.status !== "FAILED" && r.more_needed === 0) {
        setLive(null);
        return true;
      }
      said = r.status === "FAILED" ? "again" : r.kind === "identity" ? "identity-done" : "more";
    }
    setLive(null);
    return false;
  }

  async function fail(reason: string) {
    stopLoop();
    setFailReason(reason);
    setPhase("failed");
    stopSpeech();
    await log("attempt_incomplete", { reason, step: STEPS[s.current.step]?.id });
  }

  async function startOver() {
    await fail("restarted by the candidate");
    start();
  }

  async function continueUnverified() {
    try {
      const r = await environmentApi.continueUnverified();
      setSummary(r);
      router.push("/interview/room");
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  const step = STEPS[stepIdx];
  const DirIcon = ICONS[step.id];

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-8">
      <div className="grid w-full max-w-6xl gap-6 lg:grid-cols-[1fr_400px]">
        {/* ── camera ─────────────────────────────────────────────────────── */}
        <div className="relative overflow-hidden rounded-3xl border border-border bg-slate-950 shadow-xl">
          {/* Mirrored like a selfie, so it moves the way the candidate expects. */}
          <video ref={videoRef} autoPlay muted playsInline
            className="h-full min-h-[420px] w-full -scale-x-100 object-cover lg:min-h-[560px]" />

          {!camReady && phase !== "loading" && (
            <div className="absolute inset-0 grid place-items-center bg-slate-950/85 p-8 text-center">
              <div>
                <Camera className="mx-auto h-10 w-10 text-amber-400" />
                <p className="mt-3 text-lg font-medium text-white">Camera needed</p>
                <p className="mt-1 max-w-sm text-sm text-white/60">
                  Allow camera access in your browser&apos;s address bar, then press Start.
                </p>
              </div>
            </div>
          )}

          {phase === "liveness" && live && (
            <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-black/70 px-5 py-5 text-center backdrop-blur">
              <p className="text-xs font-medium uppercase tracking-wide text-white/50">
                {/CNIC/.test(live.action) ? "Identity check" : "Live check"}
              </p>
              <p className="mt-1 text-2xl font-semibold text-white">{live.action}</p>
              <p className="mt-2 flex items-center justify-center gap-2 text-sm text-white/70">
                {live.checking
                  ? <><Loader2 className="h-4 w-4 animate-spin" /> Checking…</>
                  : live.count > 0 ? <>Photo in <span className="text-lg font-bold text-white">{live.count}</span></> : "Hold it…"}
              </p>
            </div>
          )}

          {(phase === "scanning" || phase === "saving") && (
            <>
              <div className="absolute right-4 top-4 rounded-2xl bg-black/60 p-3 backdrop-blur">
                <Pad h={dot.h} v={dot.v} target={step.id} />
                <p className={cn("mt-2 flex items-center justify-center gap-1 text-xs",
                  moving ? "text-emerald-400" : "text-white/50")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", moving ? "animate-pulse bg-emerald-400" : "bg-white/40")} />
                  {moving ? "Movement detected" : "Waiting for movement"}
                </p>
              </div>
              <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-black/65 px-5 py-4 text-center backdrop-blur">
                <p className="text-xs font-medium uppercase tracking-wide text-white/50">
                  Step {stepIdx + 1} of {STEPS.length}
                </p>
                <p className="mt-1 flex items-center justify-center gap-2 text-xl font-semibold text-white">
                  {phase === "saving" ? <Loader2 className="h-5 w-5 animate-spin" /> : <DirIcon className="h-5 w-5" />}
                  {phase === "saving" ? "Saving your scan…" : step.show}
                </p>
                {warning && phase === "scanning" && (
                  <p className="mt-2 flex items-center justify-center gap-1.5 text-sm font-medium text-amber-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" /> {warning}
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        {/* ── instructions / steps ───────────────────────────────────────── */}
        <div className="flex flex-col rounded-3xl border border-border bg-card/85 p-7 shadow-xl backdrop-blur-2xl">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {who.name ? `${who.name} · ${who.role}` : " "}
          </p>
          <h1 className="mt-2 flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <ScanLine className="h-6 w-6" /> Environment verification
          </h1>

          {phase === "loading" && <Loader2 className="mt-6 h-6 w-6 animate-spin text-muted-foreground" />}

          {phase === "intro" && (
            <>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Before the interview we take four quick photos of your surroundings. From where you
                sit, a voice will ask you to point the camera to your right, to your left, up and
                down. Each photo is taken automatically once the camera has moved. Then you&apos;ll hold
                your CNIC next to your face, and do one quick action on camera, like a thumbs up.
                Keep your CNIC card with you.
              </p>
              <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
                {["Hold the laptop and turn it gently — about the angle of glancing to one side.",
                  "It's fine to come back to the middle between moves.",
                  "The dot on screen shows where the camera is pointing."].map((t) => (
                  <li key={t} className="flex gap-2"><span className="text-foreground">•</span>{t}</li>
                ))}
              </ul>
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
                <Volume2 className="mt-0.5 h-4 w-4 shrink-0" /> Turn your volume up — every instruction is spoken.
              </p>
              {!!summary?.failed_attempts && (
                <p className="mt-3 text-xs text-muted-foreground">
                  Previous attempts: {summary.attempts} ({summary.failed_attempts} not completed)
                </p>
              )}
              <Button size="lg" className="mt-6 h-12 w-full" onClick={start} loading={starting}>
                Start Environment Verification
              </Button>
            </>
          )}

          {(phase === "scanning" || phase === "liveness" || phase === "saving" || phase === "passed" || phase === "failed") && (
            <>
              <ol className="mt-5 space-y-2">
                {STEPS.map((x, i) => {
                  const shot = shots.find((y) => y.position === x.id);
                  const doneHere = phase === "passed" || phase === "liveness" || i < stepIdx
                    || (i === stepIdx && phase === "saving");
                  const current = i === stepIdx && phase === "scanning";
                  const Icon = ICONS[x.id];
                  return (
                    <li key={x.id} className={cn("flex items-center gap-3 rounded-xl border px-3 py-2 text-sm",
                      current ? "border-foreground bg-muted/60 font-medium"
                        : doneHere ? "border-success/30" : "border-border text-muted-foreground")}>
                      {shot
                        ? <img src={shot.url} alt={`Photo: ${x.show}`} className="h-10 w-14 shrink-0 rounded-md object-cover" />
                        : <span className="grid h-10 w-14 shrink-0 place-items-center rounded-md bg-muted">
                            <Icon className="h-4 w-4 text-muted-foreground" />
                          </span>}
                      <span className="flex-1 leading-snug">{x.show}</span>
                      {doneHere
                        ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                        : current ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : null}
                    </li>
                  );
                })}
              </ol>
              {phase === "scanning" && (
                <Button variant="ghost" size="sm" className="mt-3 self-start text-muted-foreground" onClick={startOver}>
                  <RotateCcw /> Start over
                </Button>
              )}
            </>
          )}

          {phase === "passed" && (
            <div className="mt-5 space-y-4">
              <p className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3 text-sm font-medium text-success">
                <CheckCircle2 className="h-4 w-4" /> Environment verified
              </p>
              <Button size="lg" className="h-12 w-full" onClick={() => router.push("/interview/room")}>
                Continue to the interview <ArrowRight />
              </Button>
            </div>
          )}

          {phase === "unverified" && (
            <div className="mt-6 space-y-4">
              <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-[hsl(var(--warning))]">
                Your environment verification wasn&apos;t completed. This has been noted for the hiring team.
              </p>
              <Button size="lg" className="h-12 w-full" onClick={() => router.push("/interview/room")}>
                Continue to the interview <ArrowRight />
              </Button>
            </div>
          )}

          {phase === "failed" && (
            <div className="mt-5 space-y-3">
              <p className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Verification not completed — {failReason}.
              </p>
              <Button size="lg" className="h-12 w-full" onClick={start} loading={starting}>
                <RotateCw /> Try again
              </Button>
              {summary?.can_continue_unverified && (
                <Button variant="ghost" className="w-full text-muted-foreground" onClick={continueUnverified}>
                  Continue without verification (this will be flagged for review)
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Where the camera is pointing, as a dot on a square: the centre is where it
 * started. The zone for the current step lights up; reach it and the photo is
 * taken.
 */
function Pad({ h, v, target }: { h: number; v: number; target: Dir }) {
  const S = 120;
  const toPx = (deg: number) => (Math.max(-PAD_RANGE, Math.min(PAD_RANGE, deg)) / PAD_RANGE) * (S / 2);
  const side = (SIDE_DEG / PAD_RANGE) * (S / 2);
  const tilt = (TILT_DEG / PAD_RANGE) * (S / 2);
  const zone = {
    right: { left: S / 2 + side, top: 0, width: S / 2 - side, height: S },
    left: { left: 0, top: 0, width: S / 2 - side, height: S },
    up: { left: 0, top: 0, width: S, height: S / 2 - tilt },
    down: { left: 0, top: S / 2 + tilt, width: S, height: S / 2 - tilt },
  }[target];
  return (
    <div className="relative overflow-hidden rounded-xl border border-white/20 bg-white/5" style={{ width: S, height: S }}>
      <div className="absolute bg-emerald-400/25" style={zone} />
      <div className="absolute left-1/2 top-0 h-full w-px bg-white/15" />
      <div className="absolute left-0 top-1/2 h-px w-full bg-white/15" />
      <div
        className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_3px_rgba(52,211,153,0.6)] transition-[left,top] duration-100"
        style={{ left: S / 2 + toPx(h), top: S / 2 - toPx(v) }}
      />
    </div>
  );
}
