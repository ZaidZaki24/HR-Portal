"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { ScanFace, Check, AlertCircle, ArrowRight, RefreshCw, Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { interviewApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type Result = null | { ok: boolean; label: string; detail: string };

export default function IdentityPage() {
  const { token } = useParams<{ token: string }>();   // token === candidate_id
  const router = useRouter();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const [shot, setShot] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<Result>(null);

  const startCamera = React.useCallback(async () => {
    try {
      // reuse a live stream if we still have one, else acquire a fresh one
      let s = streamRef.current;
      if (!s || !s.getVideoTracks().some((t) => t.readyState === "live")) {
        s = await navigator.mediaDevices.getUserMedia({ video: true });
        streamRef.current = s;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = s;
        await videoRef.current.play().catch(() => {});
      }
    } catch {
      toast.error("Camera is required for identity verification");
    }
  }, []);

  React.useEffect(() => {
    startCamera();
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [startCamera]);

  // Whenever we return to the live preview (retake), re-bind the stream —
  // the <video> is behind the captured photo and can lose its srcObject.
  React.useEffect(() => {
    if (!shot) startCamera();
  }, [shot, startCamera]);

  async function capture() {
    if (!videoRef.current) return;
    setBusy(true); setResult(null);
    try {
      const c = document.createElement("canvas");
      c.width = 640; c.height = 480;
      c.getContext("2d")!.drawImage(videoRef.current, 0, 0, 640, 480);
      setShot(c.toDataURL("image/jpeg", 0.8));
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.85));

      // upload → Rekognition liveness / face presence
      const { upload_url, selfie_key }: any = await interviewApi.selfieUrl(token);
      await fetch(upload_url, { method: "PUT", body: blob, headers: { "Content-Type": "image/jpeg" } });
      const r: any = await interviewApi.enroll(token, selfie_key);

      // keep the key so the live room re-binds it to the real interview id
      sessionStorage.setItem("moxiv_selfie_key", selfie_key);

      // Two checks: a clear single face (liveness), and — if we hold their CNIC
      // scan — that the live face is the SAME person as on the ID.
      const cnic = r.cnic_check || {};
      if (r.liveness !== "PASS") {
        setResult({ ok: false, label: "We couldn't verify you",
          detail: "No clear single face was detected. Make sure you're alone, well-lit, and looking straight at the camera." });
      } else if (cnic.matched === false) {
        setResult({ ok: false, label: "Face doesn't match your CNIC",
          detail: cnic.status === "no_face_detected"
            ? "We couldn't read a face from your CNIC or your capture. Please retake, well-lit and face-on."
            : "The person on camera doesn't match the photo on your CNIC. Please make sure it's really you." });
      } else if (cnic.matched === true) {
        setResult({ ok: true, label: "Identity confirmed",
          detail: `Your face matches the photo on your CNIC (${Math.round(cnic.similarity)}% match). You're clear to begin.` });
      } else {
        setResult({ ok: true, label: "Identity confirmed",
          detail: "Face captured and matched to your application. You're clear to begin." });
      }
    } catch (e: any) {
      // "Something went wrong" sends the candidate round the retry loop forever
      // when the cause is server-side and retrying cannot possibly help. Name
      // what actually failed, and log the detail for whoever has to fix it.
      const msg = String(e?.message || "");
      console.error("identity verification failed:", e);
      const notFound = msg.includes("404");
      const serverSide = /\b(500|502|503)\b/.test(msg);
      const denied = msg.includes("403");
      setResult({
        ok: false,
        label: notFound ? "No matching application"
          : serverSide || denied ? "Verification is temporarily unavailable"
          : "Verification failed",
        detail: notFound
          ? "We couldn't find an application for this CNIC. Please apply through the careers site first."
          : serverSide || denied
            ? "Our identity check service isn't responding. This is on our side, not yours — please tell your recruiter, or try again in a few minutes."
            : "We couldn't capture or upload your photo. Check your connection and camera, then try again.",
      });
    } finally { setBusy(false); }
  }

  const retry = () => { setShot(null); setResult(null); };

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <div className="grid w-full max-w-6xl gap-6 lg:grid-cols-[380px_1fr]">
        {/* instructions left */}
        <div className="rounded-3xl border border-white/15 bg-white/70 p-8 shadow-2xl backdrop-blur-2xl dark:bg-slate-900/60">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)] text-primary-foreground shadow-lg">
            <ScanFace className="h-7 w-7" />
          </div>
          <h1 className="mt-6 text-3xl font-semibold tracking-tight">Verify it's you</h1>
          <p className="mt-2 text-muted-foreground">
            We take one photo and match it to the application filed under your CNIC.
            It stays your reference for the whole interview.
          </p>

          <ul className="mt-6 space-y-2.5 text-sm text-muted-foreground">
            {["Look straight at the camera", "Make sure your face is fully visible", "No one else in frame", "Remove sunglasses or a cap"].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {t}
              </li>
            ))}
          </ul>

          {result && (
            <div className={cn("mt-6 flex items-start gap-3 rounded-2xl border p-4",
              result.ok ? "border-emerald-500/30 bg-emerald-500/10" : "border-red-500/30 bg-red-500/10")}>
              {result.ok
                ? <Check className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                : <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />}
              <div>
                <p className="font-medium">{result.label}</p>
                <p className="mt-1 text-sm text-muted-foreground">{result.detail}</p>
              </div>
            </div>
          )}

          <div className="mt-6 space-y-2.5">
            {!result?.ok && (
              <Button size="lg" className="h-14 w-full rounded-2xl text-base" onClick={shot ? retry : capture} disabled={busy}>
                {busy ? "Verifying…" : shot ? <><RefreshCw className="h-5 w-5" /> Retake photo</> : <><Camera className="h-5 w-5" /> Capture photo</>}
              </Button>
            )}
            {result?.ok && (
              <Button size="lg" className="h-14 w-full rounded-2xl text-base"
                onClick={() => router.push(`/session/${token}/live`)}>
                Start interview <ArrowRight className="h-5 w-5" />
              </Button>
            )}
          </div>
        </div>

        {/* camera big right */}
        <div className="relative overflow-hidden rounded-3xl border border-white/15 bg-slate-950 shadow-2xl">
          {/* the video stays mounted so its camera stream is never lost; the
              captured photo is overlaid on top and removed on retake. */}
          <video ref={videoRef} autoPlay muted playsInline
            className="h-full min-h-[420px] w-full object-cover lg:min-h-[560px]" />
          {shot && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shot} alt="Your captured photo"
              className="absolute inset-0 h-full w-full object-cover" />
          )}
          {/* face guide */}
          {!shot && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="h-64 w-52 rounded-[50%] border-2 border-dashed border-white/50" />
            </div>
          )}
          <span className="absolute left-4 top-4 rounded-full bg-black/50 px-3 py-1 text-xs font-medium text-white backdrop-blur">
            {shot ? "Captured" : "Position your face in the oval"}
          </span>
        </div>
      </div>
    </div>
  );
}
