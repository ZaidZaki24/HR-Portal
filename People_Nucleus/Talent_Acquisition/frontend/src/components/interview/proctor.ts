// Browser lockdown + cheating detection. Streams typed signals to
// /interview/signal. Rekognition on sampled frames is the authoritative
// identity check (server-side); this is the cheap continuous net.
import { interviewApi, api } from "@/lib/api";

export type ProctorEvent = { type: string; at: number };

export interface ProctorHandle {
  stop: () => void;
  requestFullscreen: () => Promise<void>;
}

export function startProctor(
  interviewId: string,
  videoEl: HTMLVideoElement | null,
  onViolation: (type: string, count: number) => void,
): ProctorHandle {
  let violations = 0;
  let stopped = false;

  const send = (type: string, meta: any = {}) => {
    if (stopped) return;
    violations += 1;
    onViolation(type, violations);
    interviewApi.signal(interviewId, type, meta).catch(() => {});
  };

  // ── screen / focus lockdown ──────────────────────────────────────────────
  const onVis = () => { if (document.hidden) send("tab_switch"); };
  const onBlur = () => send("window_blur");
  const onFs = () => { if (!document.fullscreenElement) send("fullscreen_exit"); };
  const onCopy = () => send("copy_paste", { action: "copy" });
  const onPaste = () => send("copy_paste", { action: "paste" });
  const onCtx = (e: Event) => e.preventDefault();          // no right-click menu
  const onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    // block devtools / print / save / new tab / switch
    const blocked =
      (e.metaKey || e.ctrlKey) && ["c", "v", "p", "s", "t", "n", "u", "f"].includes(k);
    const devtools = k === "f12" || ((e.ctrlKey || e.metaKey) && e.shiftKey && ["i", "j", "c"].includes(k));
    if (blocked || devtools) {
      e.preventDefault();
      send("blocked_shortcut", { key: k });
    }
  };

  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("blur", onBlur);
  document.addEventListener("fullscreenchange", onFs);
  document.addEventListener("copy", onCopy);
  document.addEventListener("paste", onPaste);
  document.addEventListener("contextmenu", onCtx);
  document.addEventListener("keydown", onKey, true);

  // ── sampled frame → S3 → Rekognition face-match (every 30s) ─────────────
  const frameTimer = setInterval(() => captureFrame(interviewId, videoEl), 30_000);

  const requestFullscreen = async () => {
    try { await document.documentElement.requestFullscreen(); } catch { /* user denied */ }
  };

  return {
    requestFullscreen,
    stop() {
      stopped = true;
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("contextmenu", onCtx);
      document.removeEventListener("keydown", onKey, true);
      clearInterval(frameTimer);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
  };
}

async function captureFrame(interviewId: string, videoEl: HTMLVideoElement | null) {
  try {
    if (!videoEl || videoEl.readyState < 2) return;
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 240;
    canvas.getContext("2d")!.drawImage(videoEl, 0, 0, 320, 240);
    const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), "image/jpeg", 0.7));
    const { upload_url, frame_key }: any = await api("/interview/frame-url", {
      method: "POST", body: { interview_id: interviewId },
    });
    await fetch(upload_url, { method: "PUT", body: blob, headers: { "Content-Type": "image/jpeg" } });
    await api("/interview/check-frame", {
      method: "POST", body: { interview_id: interviewId, frame_key },
    });
  } catch { /* best effort */ }
}
