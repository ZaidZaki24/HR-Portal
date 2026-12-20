// Browser lockdown + integrity signals. Each violation is reported to
// /api/interview/signal, where it lowers the interview's integrity score. It
// flags; it never ends the interview — the admin decides with the timeline.
//
// A heartbeat goes to the same endpoint every HEARTBEAT_MS with the running
// count of every signal and the camera in use. The server:
//   - adds any signal the page counted that never arrived on its own,
//   - refuses the next answer if no heartbeat has arrived recently,
//   - flags long silences and virtual cameras.
// So blocking the monitoring endpoint stops the interview instead of hiding
// what happened in it.
import { interviewApi, setMonitorHook } from "@/lib/api";

export interface ProctorHandle {
  stop: () => void;
  requestFullscreen: () => Promise<void>;
  /** Send a heartbeat now (used before retrying a refused answer). */
  beat: () => Promise<void>;
}

const HEARTBEAT_MS = 15_000;

function pageId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function startProctor(
  onViolation: (type: string, count: number) => void,
  stream?: MediaStream | null,
): ProctorHandle {
  let violations = 0;
  let stopped = false;
  // One id per page load: the server reconciles counts per page, so a reload
  // (which restarts the counts at zero) is never mistaken for missing signals.
  const page = pageId();
  const counts: Record<string, number> = {};

  const camera = () => {
    const track = stream?.getVideoTracks?.()[0];
    return track ? track.label || "(unnamed camera)" : "";
  };

  const send = (type: string, meta: Record<string, any> = {}) => {
    if (stopped) return;
    violations += 1;
    counts[type] = (counts[type] || 0) + 1;
    onViolation(type, violations);
    interviewApi.signal(type, { ...meta, page }).catch(() => {});
  };

  const beat = async () => {
    if (stopped) return;
    try {
      await interviewApi.signal("heartbeat", { page, counts: { ...counts }, camera: camera() });
    } catch {
      /* the server refuses the next answer until a heartbeat gets through */
    }
  };

  const onVis = () => {
    if (document.hidden) send("tab_switch");
    else beat(); // back on the page: report straight away (timers were throttled)
  };
  // Switching tabs fires blur AND visibilitychange. Count it once, as the tab
  // switch; a blur that leaves the page visible is another window taking focus.
  const onBlur = () => setTimeout(() => { if (!document.hidden) send("window_blur"); }, 150);
  const onFs = () => { if (!document.fullscreenElement) send("fullscreen_exit"); };
  const onCopy = () => send("copy_paste", { action: "copy" });
  const onPaste = () => send("copy_paste", { action: "paste" });
  const onCtx = (e: Event) => e.preventDefault();
  const onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    const blocked = (e.metaKey || e.ctrlKey) && ["c", "v", "p", "s", "t", "n", "u", "f"].includes(k);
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

  const timer = setInterval(beat, HEARTBEAT_MS);
  setMonitorHook(beat);
  beat();

  return {
    beat,
    async requestFullscreen() {
      try { await document.documentElement.requestFullscreen(); } catch { /* user denied */ }
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      setMonitorHook(null);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("contextmenu", onCtx);
      document.removeEventListener("keydown", onKey, true);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
  };
}
