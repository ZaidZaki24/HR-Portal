// ── API client ──────────────────────────────────────────────────────────────
// The candidate's session is an HttpOnly cookie the API sets: no script here can
// read it, so an injected one couldn't steal it. sessionStorage only keeps what
// the pages display (name, role), for this tab. There is no admin session —
// hiring runs in Nucleus.

// Where the API lives, as the browser sees it. "/" means "same origin as this
// page" — how it is deployed behind one host (OpenShift route: / → web,
// /api → api), which avoids cross-origin requests altogether.
const CONFIGURED = (process.env.NEXT_PUBLIC_API_BASE ?? "").trim();
export const SAME_ORIGIN = CONFIGURED === "/" || CONFIGURED === "same-origin";
export const API_BASE = SAME_ORIGIN ? "" : (CONFIGURED || "http://localhost:8000").replace(/\/$/, "");

const CANDIDATE_KEY = "ai_interview_session";
const INVITE_KEY = "ai_interview_invite";

/** Sent with every call; the API refuses interview calls without it (cross-site request guard). */
const CLIENT_HEADER = { "X-Moxiv-Client": "web" };

export type CandidateSession = {
  interview_id: string;
  role_title: string;
  candidate_name: string;
  total_questions: number;
};

function read<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export const candidateSession = {
  get: () => read<CandidateSession>(CANDIDATE_KEY),
  set: (s: CandidateSession) => sessionStorage.setItem(CANDIDATE_KEY, JSON.stringify(s)),
  clear: () => {
    try { sessionStorage.removeItem(CANDIDATE_KEY); } catch { /* storage blocked */ }
    // The cookie is HttpOnly, so only the API can remove it.
    void request("/api/interview/session", { method: "DELETE" }).catch(() => {});
  },
};

/**
 * An invitation link's code, kept for this tab once the page has taken it out
 * of the address bar (so it doesn't linger in history), and so a reload still works.
 */
export const pendingInvite = {
  get: () => read<string>(INVITE_KEY),
  set: (ref: string) => { try { sessionStorage.setItem(INVITE_KEY, JSON.stringify(ref)); } catch { /* storage blocked */ } },
  clear: () => { try { sessionStorage.removeItem(INVITE_KEY); } catch { /* storage blocked */ } },
};

/** Drop query parameters (an invitation code) from the address bar, keeping the page. */
export function scrubAddressBar() {
  if (typeof window !== "undefined" && window.location.search) {
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }
}

/** Signed media links come back as API-relative paths. */
export const mediaUrl = (u?: string | null) =>
  !u ? "" : /^https?:\/\//.test(u) ? u : `${API_BASE}${u}`;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T = any>(
  path: string,
  opts: { method?: string; body?: any; form?: FormData; raw?: Blob; timeoutMs?: number } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...CLIENT_HEADER };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.raw) {
    body = opts.raw;
    headers["Content-Type"] = opts.raw.type || "application/octet-stream";
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["Content-Type"] = "application/json";
  }

  let res: Response;
  // A request that never answers would leave the candidate waiting forever;
  // past the limit it fails like a lost connection, and the caller recovers.
  const abort = new AbortController();
  const timer = opts.timeoutMs ? setTimeout(() => abort.abort(), opts.timeoutMs) : undefined;
  try {
    // "include" so the session cookie also travels in local development, where
    // the API is on another port; deployed, everything is one origin anyway.
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method || "GET", headers, body, credentials: "include", signal: abort.signal,
    });
  } catch {
    throw new ApiError(0, abort.signal.aborted
      ? "The server is taking too long to answer."
      : "Can't reach the server. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = await res.json();
      detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch { /* not JSON */ }
    throw new ApiError(res.status, detail || `Request failed (${res.status})`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

// ── Public (no session) ─────────────────────────────────────────────────────
export type PublicRole = {
  role_id: string;
  title: string;
  department?: string;
  experience_level?: string;
  description?: string;
  required_skills?: string[];
  total_questions: number;
  language: string;
  /** A general interview: no fixed job, each candidate is interviewed for the role their CV describes. */
  cv_based?: boolean;
};

export const publicApi = {
  config: () =>
    request<{ company_name: string; public_registration: boolean; cnic_entry: boolean }>(
      "/api/public/config"),
  roles: () => request<PublicRole[]>("/api/public/roles"),
  role: (id: string) => request<PublicRole>(`/api/public/roles/${encodeURIComponent(id)}`),
  register: (form: FormData) =>
    request<CandidateSession & { cv_used: boolean }>("/api/interview/register", {
      method: "POST",
      form,
    }),
  /**
   * Enter a scheduled interview, from an invitation link (its reference plus
   * the CNIC) or the home page (the CNIC alone). For an interview booked under
   * a CNIC the first call asks for a code by email ({otp_required}); the same
   * call again with that code opens the interview. A CV-added interview's link
   * opens it directly.
   */
  begin: (ref: string | null, cnic: string, otp?: string) =>
    request<CandidateSession | { otp_required: true }>("/api/interview/begin", {
      method: "POST",
      body: { ...(ref ? { ref } : {}), cnic, ...(otp ? { otp } : {}) },
    }),
};

// ── Candidate (interview session) ───────────────────────────────────────────

/**
 * The longest a candidate waits for the next question. The server gives up on
 * a slow AI call well before this and asks a fallback question instead.
 */
const TURN_TIMEOUT_MS = 75_000;

/**
 * The server only takes an answer while the page's integrity monitoring is
 * reaching it, the interview video is arriving, and any random live check due
 * has been done. It answers 428 with the reason; we put it right and retry:
 *
 *   monitoring_required   send a heartbeat now
 *   recording_required    wait for the next video chunk (they're cut every 5 s)
 *   live_check_required   show the live check (the room page registers it)
 */
let monitorHook: (() => Promise<void>) | null = null;
export function setMonitorHook(fn: (() => Promise<void>) | null) {
  monitorHook = fn;
}
let liveCheckHook: (() => Promise<void>) | null = null;
export function setLiveCheckHook(fn: (() => Promise<void>) | null) {
  liveCheckHook = fn;
}

const RECORDING_WAIT_MS = 6000;

async function withMonitoring<T>(send: () => Promise<T>): Promise<T> {
  let videoWaits = 0, liveChecks = 0, beats = 0;
  for (;;) {
    try {
      return await send();
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 428) throw e;
      const why = e.message;
      if (why === "live_check_required" && liveCheckHook && liveChecks < 4) {
        liveChecks++;
        await liveCheckHook();
      } else if (why === "recording_required" && videoWaits < 3) {
        videoWaits++;
        await new Promise((r) => setTimeout(r, RECORDING_WAIT_MS));
      } else if (why !== "recording_required" && why !== "live_check_required" && monitorHook && beats < 1) {
        beats++;
        await monitorHook();
      } else if (why === "recording_required") {
        throw new ApiError(428, "Your camera recording isn't reaching us. Check that your camera is on and " +
          "your connection is working, then try again.");
      } else {
        throw new ApiError(428, "The interview's connection check isn't reaching us. " +
          "Check your internet connection and any browser extensions that block requests, then try again.");
      }
    }
  }
}

export type LiveCheck = { challenge_ref: string; instruction: string; prepare_seconds: number; seconds: number };
export type LiveCheckResult = { status: "PASSED" | "FAILED" | "UNVERIFIED"; done: boolean; tries_left: number };

export const interviewApi = {
  status: () => request("/api/interview/status"),
  start: () => request("/api/interview/start", { method: "POST" }),
  answer: (question_id: string, transcript: string) =>
    withMonitoring(() =>
      request("/api/interview/answer", { method: "POST", body: { question_id, transcript }, timeoutMs: TURN_TIMEOUT_MS })),
  // `spoken` is what the candidate said while working — it carries more weight
  // in scoring than the artefact itself.
  submitTask: (task_id: string, submission: any, spoken: string) =>
    withMonitoring(() =>
      request("/api/interview/task", { method: "POST", body: { task_id, submission, spoken }, timeoutMs: TURN_TIMEOUT_MS })),
  /** The random action owed before the current question. */
  liveCheckChallenge: () => request<LiveCheck>("/api/interview/live-check/challenge", { method: "POST" }),
  liveCheck: (challengeRef: string, image: Blob) => {
    const form = new FormData();
    form.set("challenge_ref", challengeRef);
    form.set("image", image, "live-check.jpg");
    return request<LiveCheckResult>("/api/interview/live-check", { method: "POST", form });
  },
  signal: (type: string, meta: Record<string, any> = {}) =>
    request("/api/interview/signal", { method: "POST", body: { type, meta } }),
  // Always sent as WebM: the server refuses any other type (and checks the bytes).
  recordingChunk: (segment: number, part: number, blob: Blob) =>
    request(`/api/interview/recording/${segment}/${part}`, {
      method: "PUT",
      raw: blob.type.startsWith("video/webm") || blob.type.startsWith("audio/webm")
        ? blob : new Blob([blob], { type: "video/webm" }),
    }),
  complete: () => request("/api/interview/complete", { method: "POST" }),
};

// ── Environment verification (360° room scan before the interview) ─────────
export type EnvSummary = {
  status: "NOT_STARTED" | "IN_PROGRESS" | "PASSED" | "FAILED";
  attempts: number;
  failed_attempts: number;
  positions_completed: string[];
  can_continue_unverified: boolean;
  required_positions: string[];
};

export type LivenessChallenge = {
  challenge_ref: string; instruction: string; kind: "identity" | "action"; prepare_seconds: number;
  seconds: number; needed: number; passed: number;
};
export type LivenessResult = {
  status: "PASSED" | "FAILED" | "UNVERIFIED"; kind: "identity" | "action"; needed: number; passed: number; more_needed: number;
};

export const environmentApi = {
  status: () => request<EnvSummary>("/api/interview/environment"),
  event: (type: string, attempt: number, data: Record<string, any> = {}) =>
    request<EnvSummary>("/api/interview/environment/event", {
      method: "POST",
      body: { type, attempt, data, client_ts: new Date().toISOString() },
    }),
  /** `position`: 90 | 180 | 270 | 360 | up | down | left | right */
  capture: (attempt: number, position: string, image: Blob, measuredDegrees: number, camera = "") => {
    const form = new FormData();
    form.set("attempt", String(attempt));
    form.set("position", position);
    form.set("estimated_degrees", measuredDegrees.toFixed(1));
    form.set("client_ts", new Date().toISOString());
    // The camera's name travels with every photo too, so the scan never fails
    // just because the separate "camera_info" report was lost on the way.
    if (camera) form.set("camera_label", camera.slice(0, 120));
    form.set("image", image, `env-${position}.jpg`);
    return request<EnvSummary>("/api/interview/environment/capture", { method: "POST", form });
  },
  /** The live check: a random action chosen by the server, to do on camera now. */
  livenessChallenge: (attempt: number) =>
    request<LivenessChallenge>("/api/interview/environment/liveness/challenge", {
      method: "POST", body: { attempt },
    }),
  /** The photo of that action; timed and checked on the server. */
  liveness: (attempt: number, challengeRef: string, image: Blob) => {
    const form = new FormData();
    form.set("attempt", String(attempt));
    form.set("challenge_ref", challengeRef);
    form.set("image", image, "live-check.jpg");
    return request<LivenessResult>("/api/interview/environment/liveness", { method: "POST", form });
  },
  complete: (attempt: number) =>
    request<EnvSummary>("/api/interview/environment/complete", { method: "POST", body: { attempt } }),
  continueUnverified: () =>
    request<EnvSummary>("/api/interview/environment/continue", { method: "POST" }),
};
