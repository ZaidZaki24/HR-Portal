// ── Backend API client + adapters ───────────────────────────────────────────
// Talks to the FastAPI backend. Adapters map backend response shapes onto the
// frontend's domain types (src/lib/types.ts). Pages/components that have no
// backend endpoint keep using the mock data in src/lib/data/* (hardcoded).
import type { Job, Candidate, Recommendation, CandidateStage } from "@/lib/types";

// Same-origin reverse proxy: every call goes to /api on the page's own origin,
// and next.config.mjs forwards /api/* to the backend. This holds on every domain
// the app is served from — the internal cluster route and the WAF domain
// (people-nucleus.jazz.com.pk) alike — so no absolute API host is baked into the
// bundle. (Local dev proxies /api too; see API_PROXY_TARGET in next.config.mjs.)
export const API_BASE = "/api";

// ── Sessions ────────────────────────────────────────────────────────────────
// The session token is an HttpOnly cookie the API sets at sign-in: script on
// this page can't read it, so an injected script can't steal it. The browser
// sends it with `credentials: "include"`, and every call carries the
// X-Requested-With header the API requires alongside the cookie (a page on
// another origin can't add it, which stops cross-site request forgery).
//
// What's kept in localStorage is only a display marker: role, name, email and
// expiry, returned by sign-in. It decides what the UI shows, never what the
// API allows.
const SESSION_KEY = "nucleus_session";
const TENANT_KEY = "moxiv_tenant";
// Where earlier builds kept the raw token. Removed on sight.
const LEGACY_KEYS = ["moxiv_token", "moxiv_role"];

export const BROWSER_HEADERS: Record<string, string> = { "X-Requested-With": "nucleus" };

export type Session = {
  role?: string; tenant_id?: string; name?: string; email?: string; sub?: string;
  expires_at?: number;
};

function readMarker(key: string): Session | null {
  if (typeof window === "undefined") return null;
  try {
    LEGACY_KEYS.forEach((k) => localStorage.removeItem(k));
    const s = JSON.parse(localStorage.getItem(key) || "null") as Session | null;
    if (!s || (s.expires_at && s.expires_at * 1000 < Date.now())) return null;
    return s;
  } catch { return null; }
}

export function getSession(): Session | null { return readMarker(SESSION_KEY); }
export function setSession(s: Session | undefined) {
  if (s) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    // A non-secret hint the server middleware reads to keep authenticated app
    // pages from being served to logged-out requests (VAPT-008). This is NOT the
    // auth boundary — every API call still requires the real HttpOnly session.
    try { document.cookie = `nx_auth=1; path=/; max-age=${8 * 60 * 60}; SameSite=Lax`; } catch {}
  }
}
export function clearToken() {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(TENANT_KEY);
  LEGACY_KEYS.forEach((k) => localStorage.removeItem(k));
  try { document.cookie = "nx_auth=; path=/; max-age=0; SameSite=Lax"; } catch {}
}

/** End the session on the server: the cookie is cleared and the token is
 *  revoked, so even a copy of it stops working. keepalive lets the request
 *  finish while the page navigates away. */
export function revokeSession(scope: "session" | "careers" = "session") {
  try {
    void fetch(`${API_BASE}/auth/logout?scope=${scope}`, {
      method: "POST", keepalive: true, credentials: "include", headers: BROWSER_HEADERS,
    }).catch(() => {});
  } catch { /* signing out locally still happens */ }
}

export function signOut() {
  revokeSession("session");
  clearToken();
}
export function getRole(): string | null {
  return getSession()?.role || null;
}
export function setTenant(t: string) { localStorage.setItem(TENANT_KEY, t); }
export function getTenant() { return typeof window === "undefined" ? null : localStorage.getItem(TENANT_KEY); }

/** Headers for a direct fetch() to the API (most calls go through api()). */
export function apiHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { ...BROWSER_HEADERS, ...extra };
  const tenant = getTenant();
  if (tenant) h["X-Tenant-Id"] = tenant;
  return h;
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: any } = {},
): Promise<T> {
  const headers = apiHeaders({ "Content-Type": "application/json" });

  const res = await fetch(`${API_BASE}${path}`, {
    method: opts.method || "GET",
    headers,
    credentials: "include",
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });

  if (res.status === 401) {
    // An expired session was surfacing as a raw "Invalid token: Signature has
    // expired" on every panel of every page, which reads as the whole product
    // being down rather than as "sign in again". Clear it and send them to the
    // login screen once.
    const body = await res.text();
    const expired = /expired|invalid token|session (ended|invalidated)|missing bearer token/i.test(body);
    if (typeof window !== "undefined" && expired) {
      clearToken();
      const onLogin = window.location.pathname.startsWith("/login");
      if (!onLogin) {
        window.location.href = `/login?expired=1&next=${encodeURIComponent(
          window.location.pathname)}`;
      }
    }
    throw new Error(
      expired ? "Your session expired — please sign in again." : `401: ${body}`);
  }

  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  if (res.status === 204) return undefined as T;
  return res.json();
}

// ── Auth ────────────────────────────────────────────────────────────────────
export const authApi = {
  // Staff sign-in now needs a password. The old /auth/dev-login took a CNIC
  // alone and returned an admin token; it is gone and returns 410.
  staffLogin: (cnic: string, password: string) =>
    api("/auth/staff-login", { method: "POST", body: { cnic, password } }),
  // Line manager / HOD: work email, resolved against the company directory.
  // Two steps: the email alone sends a one-time code to that mailbox
  // ({ otp_required: true }); the email with the code signs in.
  managerLogin: (email: string, code?: string) =>
    api("/auth/manager-login", { method: "POST", body: code ? { email, code } : { email } }),
  // Employee / HR / Admin: the same two-step work-email + emailed one-time code as
  // the manager flow. The email alone sends a code ({ otp_required: true }); the
  // email with the code signs in.
  employeeLogin: (email: string, code?: string) =>
    api("/auth/employee-login", { method: "POST", body: code ? { email, code } : { email } }),
  hrLogin: (email: string, code?: string) =>
    api("/auth/hr-login", { method: "POST", body: code ? { email, code } : { email } }),
  adminLogin: (email: string, code?: string) =>
    api("/auth/admin-login", { method: "POST", body: code ? { email, code } : { email } }),
  // scope the token to one application
  selectRole: (candidate_id: string) =>
    api("/auth/select-role", { method: "POST", body: { candidate_id } }),
  redeemInvite: (invite_token: string) =>
    api("/auth/redeem-invite", { method: "POST", body: { invite_token } }),
};

// ── Employee self-service (Referral + Resignation) ───────────────────────────
export const referralApi = {
  jobs: () => api("/me/referral/jobs"),
  resumeUrl: (filename: string) =>
    api("/me/referral/resume-url", { method: "POST", body: { filename } }),
  submit: (body: { job_id: string; name: string; email: string; phone?: string; note?: string; resume_key?: string }) =>
    api("/me/referral", { method: "POST", body }),
  mine: () => api("/me/referrals"),
};

export const resignationApi = {
  profile: () => api("/me/resignation/profile"),
  submit: (body: any) => api("/me/resignation", { method: "POST", body }),
  mine: () => api("/me/resignations"),
};

// ── Staff data ───────────────────────────────────────────────────────────────
export const jobsApi = {
  list: () => api("/jobs"),
  publicList: () => api("/public/jobs"),
  create: (body: any) => api("/jobs", { method: "POST", body }),
  update: (id: string, body: any) => api(`/jobs/${id}`, { method: "PUT", body }),
  get: (id: string) => api(`/jobs/${id}`),
  setCompetencies: (id: string, competencies: any[]) =>
    api(`/jobs/${id}/competencies`, { method: "PUT", body: { competencies } }),
  invite: (id: string, email: string) =>
    api(`/jobs/${id}/invite`, { method: "POST", body: { email } }),
  rankings: (id: string) => api(`/jobs/${id}/rankings`),
  pipeline: (id: string) => api(`/jobs/${id}/pipeline`),
};

export const candidatesApi = {
  list: () => api("/candidates"),
  get: (id: string) => api(`/candidates/${id}`),
  timeline: (id: string) => api(`/candidates/${id}/timeline`),
  message: (id: string, channel: string, body: string) =>
    api(`/candidates/${id}/message`, { method: "POST", body: { channel, body } }),
};

export const interviewsApi = {
  list: () => api("/interviews"),
  status: (id: string) => api(`/interview/status/${id}`),
};

export const analyticsApi = { dashboard: () => api("/analytics/dashboard") };

// ── Autonomous agents + monitoring ───────────────────────────────────────────
export const agentsApi = {
  list: () => api("/agents"),
  get: (id: string) => api(`/agents/${id}`),
  activity: (limit = 50) => api(`/agents/activity?limit=${limit}`),
  agentActivity: (id: string, limit = 100) => api(`/agents/${id}/activity?limit=${limit}`),
  toggle: (id: string, enabled: boolean) =>
    api(`/agents/${id}/toggle`, { method: "POST", body: { enabled } }),
  configure: (id: string, config: Record<string, any>) =>
    api(`/agents/${id}/config`, { method: "PUT", body: config }),
  runNow: (id: string) => api(`/agents/${id}/run-now`, { method: "POST" }),
};

// ── Microsoft Teams human interviews ─────────────────────────────────────────
export const teamsApi = {
  list: () => api("/interviews/teams"),
  schedule: (body: { candidate_id: string; line_manager_email?: string; start_time?: string; minutes?: number }) =>
    api("/interviews/teams/schedule", { method: "POST", body }),
  deliverTranscript: (interviewId: string, transcript: string) =>
    api(`/interviews/teams/${interviewId}/transcript`, { method: "POST", body: { transcript } }),
};
// ── Talent Acquisition (requisitions → approval → posting → applicants) ──────
export const taApi = {
  listRequisitions: () => api("/ta/requisitions"),
  // Line manager / HOD dashboard: their requisitions, stages, team, recent logs.
  managerSummary: () => api("/ta/manager/summary"),
  // Hiring activity log, scoped to what the caller can see.
  activityLogs: (requisitionId?: string) =>
    api(`/activity-logs${requisitionId ? `?requisition_id=${encodeURIComponent(requisitionId)}` : ""}`),
  getRequisition: (id: string) => api(`/ta/requisitions/${id}`),
  createRequisition: (body: any) => api("/ta/requisitions", { method: "POST", body }),
  // Conversational requisition builder (Alex chat).
  requisitionChat: (messages: any[], slots: any) =>
    api("/ta/requisition-chat", { method: "POST", body: { messages, slots } }),
  editJd: (id: string, instruction: string) =>
    api(`/ta/requisitions/${id}/jd/edit`, { method: "POST", body: { instruction } }),
  resendApprovals: (id: string) => api(`/ta/requisitions/${id}/resend`, { method: "POST" }),
  // After approval: formulate the JD (draft), edit it, then approve → publish.
  formulateJd: (id: string, body: any) => api(`/ta/requisitions/${id}/post`, { method: "POST", body }),
  saveJd: (id: string, jd: any) => api(`/ta/requisitions/${id}/jd`, { method: "PUT", body: { jd } }),
  approveJd: (id: string) => api(`/ta/requisitions/${id}/jd/approve`, { method: "POST" }),
  // Single approval: signs off the requisition AND its JD, then posts.
  approveRequisition: (id: string) => api(`/ta/requisitions/${id}/approve`, { method: "POST" }),
  regenerateJd: (id: string) => api(`/ta/requisitions/${id}/jd/regenerate`, { method: "POST" }),
  listPostings: () => api("/ta/postings"),
  postingApplicants: (jobId: string) => api(`/ta/postings/${jobId}/applicants`),
  // Hiring pipeline board (per job)
  jobPipeline: (jobId: string) => api(`/ta/jobs/${jobId}/pipeline`),
  movePipelineStage: (candidateId: string, stage: string) =>
    api(`/ta/candidates/${candidateId}/pipeline-stage`, { method: "POST", body: { stage } }),
  runShortlist: (jobId: string) =>
    api(`/ta/jobs/${jobId}/shortlist/run`, { method: "POST" }),
  undoShortlist: (jobId: string) =>
    api(`/ta/jobs/${jobId}/shortlist/undo`, { method: "POST" }),
  // Culture Quotient
  cqConfig: () => api("/ta/culture-quotient/config"),
  cqSchedule: (candidateId: string, body: any) =>
    api(`/ta/candidates/${candidateId}/culture-quotient/schedule`, { method: "POST", body }),
  cqFetchReport: (candidateId: string) =>
    api(`/ta/candidates/${candidateId}/culture-quotient/fetch-report`, { method: "POST" }),
  cqRecordResult: (candidateId: string, report: any) =>
    api(`/ta/candidates/${candidateId}/culture-quotient/result`, { method: "POST", body: { report } }),
  // Moxiv AI interview. Same rule as Culture Quotient: every call goes through
  // our backend, so the Moxiv admin key never reaches the browser bundle.
  moxiv: {
    schedule: (candidateId: string, body: any = {}) =>
      api(`/ta/candidates/${candidateId}/ai-interview/schedule`, { method: "POST", body }),
    fetchResult: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview/fetch-result`, { method: "POST" }),
    // Always fetched fresh: its recording, photo and CV links are signed and
    // expire after two hours, so a cached report shows dead media.
    report: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview/report`),
    resend: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview/resend`, { method: "POST" }),
    reEvaluate: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview/re-evaluate`, { method: "POST" }),
    reviewRoom: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview/review-room`, { method: "POST" }),
    again: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview/again`, { method: "POST" }),
    remove: (candidateId: string) =>
      api(`/ta/candidates/${candidateId}/ai-interview`, { method: "DELETE" }),
  },
  // Culture Quotient admin — CQ's own console, driven from here. Every call
  // goes through our backend so the CQ admin key never reaches the browser.
  cqAdmin: {
    candidates: () => api("/ta/cq/candidates"),
    report: (id: string) => api(`/ta/cq/candidates/${id}/report`),
    answers: (id: string) => api(`/ta/cq/candidates/${id}/answers`),
    star: (id: string) => api(`/ta/cq/candidates/${id}/star`),
    jdFit: (id: string) => api(`/ta/cq/candidates/${id}/jd-fit`),
    create: (body: { name: string; email: string; role?: string; send_email?: boolean }) =>
      api("/ta/cq/candidates", { method: "POST", body }),
    remove: (id: string) => api(`/ta/cq/candidates/${id}`, { method: "DELETE" }),
    clearResult: (id: string) => api(`/ta/cq/candidates/${id}/result`, { method: "DELETE" }),
    // Generates the coaching report and EMAILS it to the candidate.
    approve: (id: string, body: { role: string; language: string; email: string }) =>
      api(`/ta/cq/candidates/${id}/approve`, { method: "POST", body }),
    override: (id: string, body: any) => api(`/ta/cq/candidates/${id}/override`, { method: "POST", body }),
    applicants: (q?: string) => api(`/ta/cq/scheduling/applicants${q ? `?${q}` : ""}`),
    invited: () => api("/ta/cq/scheduling/invited"),
    campaign: (body: { workable_ids: string[]; scheduled_at: string; note?: string }) =>
      api("/ta/cq/scheduling/campaign", { method: "POST", body }),
    syncWorkable: () => api("/ta/cq/scheduling/sync", { method: "POST" }),
    roles: () => api("/ta/cq/roles"),
    jd: (role: string) => api(`/ta/cq/roles/${encodeURIComponent(role)}/job-description`),
    setJd: (role: string, body: any) =>
      api(`/ta/cq/roles/${encodeURIComponent(role)}/job-description`, { method: "PUT", body }),
    missionCritical: (role: string) =>
      api(`/ta/cq/roles/${encodeURIComponent(role)}/mission-critical`),
    setMissionCritical: (role: string, body: any) =>
      api(`/ta/cq/roles/${encodeURIComponent(role)}/mission-critical`, { method: "PUT", body }),
    roleSummary: (role: string) => api(`/ta/cq/roles/${encodeURIComponent(role)}/summary`),
    questions: () => api("/ta/cq/question-bank"),
    addQuestion: (body: any) => api("/ta/cq/question-bank", { method: "POST", body }),
    updateQuestion: (id: string, body: any) =>
      api(`/ta/cq/question-bank/${id}`, { method: "PATCH", body }),
    deleteQuestion: (id: string) => api(`/ta/cq/question-bank/${id}`, { method: "DELETE" }),
    evaluation: () => api("/ta/cq/evaluation"),
    setEvaluation: (body: any) => api("/ta/cq/evaluation", { method: "PATCH", body }),
    analytics: () => api("/ta/cq/analytics"),
    audit: () => api("/ta/cq/audit"),
  },
  // The whole Moxiv AI interview platform (HR): every interview + admin actions.
  moxivAdmin: {
    status: () => api("/ta/moxiv/status"),
    list: () => api("/ta/moxiv/interviews"),
    get: (iid: string) => api(`/ta/moxiv/interviews/${iid}`),
    evaluate: (iid: string) => api(`/ta/moxiv/interviews/${iid}/evaluate`, { method: "POST" }),
    roomReview: (iid: string) => api(`/ta/moxiv/interviews/${iid}/environment-review`, { method: "POST" }),
    invite: (iid: string) => api(`/ta/moxiv/interviews/${iid}/invite`, { method: "POST" }),
    again: (iid: string) => api(`/ta/moxiv/interviews/${iid}/again`, { method: "POST" }),
    remove: (iid: string) => api(`/ta/moxiv/interviews/${iid}`, { method: "DELETE" }),
  },
  directory: () => api("/ta/directory"),
  // resignations (PeopleHub trigger → accept → route TM/TA)
  listResignations: () => api("/ta/resignations"),
  getResignation: (id: string) => api(`/ta/resignations/${id}`),
  createResignation: (body: any) => api("/ta/resignations", { method: "POST", body }),
  acceptResignation: (id: string) => api(`/ta/resignations/${id}/accept`, { method: "POST" }),
  // public (no auth) — the LinkedIn redirect target
  publicJob: (jobId: string) => api(`/public/jobs/${jobId}`),
  apply: (body: any) => api("/public/apply", { method: "POST", body }),
};

// ── Internal Talent Marketplace (employees ↔ opportunities, AI matching) ──────
export const marketplaceApi = {
  overview: () => api("/marketplace/overview"),
  seed: () => api("/marketplace/seed", { method: "POST" }),
  // Talent pool
  employees: () => api("/marketplace/employees"),
  employee: (id: string) => api(`/marketplace/employees/${id}`),
  saveEmployee: (body: any) => api("/marketplace/employees", { method: "POST", body }),
  recommendations: (id: string) => api(`/marketplace/employees/${id}/recommendations`),
  // Opportunities
  opportunities: (status?: string) =>
    api(`/marketplace/opportunities${status ? `?status=${status}` : ""}`),
  opportunity: (id: string) => api(`/marketplace/opportunities/${id}`),
  createOpportunity: (body: any) =>
    api("/marketplace/opportunities", { method: "POST", body }),
  runMatch: (id: string, rationale = true) =>
    api(`/marketplace/opportunities/${id}/match`, { method: "POST", body: { rationale } }),
  // Full, explainable match analysis of one employee vs one opportunity/role.
  candidateMatch: (opportunityId: string, employeeId: string) =>
    api(`/marketplace/opportunities/${opportunityId}/candidates/${employeeId}`),
  setStatus: (id: string, status: string) =>
    api(`/marketplace/opportunities/${id}/status`, { method: "POST", body: { status } }),
  // Interests / applications
  applications: () => api("/marketplace/applications"),
  expressInterest: (opportunityId: string, employeeId: string, note = "") =>
    api(`/marketplace/opportunities/${opportunityId}/interest`,
      { method: "POST", body: { employee_id: employeeId, note, source: "employee" } }),
  decideApplication: (applicationId: string, status: string) =>
    api(`/marketplace/applications/${applicationId}/decide`, { method: "POST", body: { status } }),
};

// ── Careers site: candidate accounts (their own cookie, separate from staff) ──
// Same scheme as staff sessions: an HttpOnly cookie plus a display marker.
const CAREERS_SESSION = "nucleus_careers_session";
export const careersToken = {
  get: (): Session | null => {
    if (typeof window !== "undefined") localStorage.removeItem("careers_token");   // pre-cookie builds
    return readMarker(CAREERS_SESSION);
  },
  set: (s: Session | undefined) => { if (s) localStorage.setItem(CAREERS_SESSION, JSON.stringify(s)); },
  clear: () => { revokeSession("careers"); localStorage.removeItem(CAREERS_SESSION); },
};

async function careersFetch<T = any>(
  path: string, opts: { method?: string; body?: any; auth?: boolean } = {},
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: opts.method || "GET",
    headers: { ...BROWSER_HEADERS, "Content-Type": "application/json" },
    credentials: "include",
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const careersApi = {
  openJobs: () => careersFetch(`/public/jobs`, { auth: false }),
  job: (id: string) => careersFetch(`/public/jobs/${id}`, { auth: false }),
  signup: (b: { email: string; password: string; name: string }) =>
    careersFetch(`/careers/signup`, { method: "POST", body: b, auth: false }),
  login: (b: { email: string; password: string }) =>
    careersFetch(`/careers/login`, { method: "POST", body: b, auth: false }),
  me: () => careersFetch(`/careers/me`),
  apply: (b: any) => careersFetch(`/careers/apply`, { method: "POST", body: b }),
  applications: () => careersFetch(`/careers/applications`),
  resumeUrl: (b: { filename: string; content_type: string }) =>
    careersFetch(`/careers/resume-url`, { method: "POST", body: b }),
};

export const copilotApi = { query: (question: string) => api("/copilot/query", { method: "POST", body: { question } }) };

export const alexApi = {
  interpret: (transcript: string, context: Record<string, any> = {}) =>
    api<{ tool: string; args: Record<string, any>; say?: string }>(
      "/copilot/alex", { method: "POST", body: { transcript, context } }),
  // Server-side voice (ElevenLabs). Returns the MP3 blob, or null to fall back
  // to the browser voice (204 = TTS not configured).
  tts: async (text: string): Promise<Blob | null> => {
    try {
      const res = await fetch(`${API_BASE}/copilot/tts`, {
        method: "POST", headers: apiHeaders({ "Content-Type": "application/json" }),
        credentials: "include", body: JSON.stringify({ text }),
      });
      if (!res.ok || res.status === 204) return null;
      const blob = await res.blob();
      return blob.size > 0 ? blob : null;
    } catch { return null; }
  },
};
export const resultsApi = {
  get: (interviewId: string) => api(`/results/${interviewId}`),
  // Everything the evaluation tab needs in one call: scores, AI narrative,
  // per-answer analysis, CV verification, integrity, transcript, recording.
  report: (interviewId: string) => api(`/results/${interviewId}/report`),
};

// ── Candidate interview flow ─────────────────────────────────────────────────
export const interviewApi = {
  consent: (flags: any) => api("/consent", { method: "POST", body: { flags } }),
  cvUploadUrl: () => api("/cv/upload-url", { method: "POST" }),
  cvParse: (cv_key: string) => api("/cv/parse", { method: "POST", body: { cv_key } }),
  selfieUrl: (interview_id: string) => api("/identity/selfie-url", { method: "POST", body: { interview_id } }),
  enroll: (interview_id: string, selfie_key: string) => api("/identity/enroll", { method: "POST", body: { interview_id, selfie_key } }),
  start: () => api("/interview/start", { method: "POST", body: {} }),
  answer: (interview_id: string, question_id: string, transcript: string) =>
    api("/interview/answer", { method: "POST", body: { interview_id, question_id, transcript } }),
  signal: (interview_id: string, type: string, meta?: any) =>
    api("/interview/signal", { method: "POST", body: { interview_id, type, meta } }),
  // Submit a completed interactive exercise. `spoken` is what the candidate
  // said while working — it carries more weight in scoring than the artefact.
  submitTask: (interview_id: string, task_id: string, submission: any, spoken: string) =>
    api("/interview/task", {
      method: "POST",
      body: { interview_id, task_id, submission, spoken },
    }),
  complete: (interview_id: string) => api("/interview/complete", { method: "POST", body: { interview_id } }),
  recordingUrl: (interview_id: string, part: number) =>
    api("/interview/recording-url", { method: "POST", body: { interview_id, part } }),
};

// ── Super-admin platform ─────────────────────────────────────────────────────
// ── Workable data (read model over AI_Hiring) ───────────────────────────────
const qs = (q: Record<string, any>) =>
  new URLSearchParams(
    Object.entries(q).filter(([, v]) => v !== "" && v != null && v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export const workableApi = {
  overview: () => api("/workable/overview"),
  candidates: (q: Record<string, any> = {}) =>
    api(`/workable/candidates?${qs(q)}`),
  // Dropdown options with counts, derived from the data rather than hardcoded.
  candidateFacets: () => api("/workable/candidates-facets"),
  // Headline counts for the ACTIVE filter, so the stat row is never decoration.
  candidateSummary: (q: Record<string, any> = {}) =>
    api(`/workable/candidates-summary?${qs(q)}`),
  candidate: (id: string) => api(`/workable/candidates/${id}`),
  jobs: () => api("/workable/jobs"),
  job: (shortcode: string) => api(`/workable/jobs/${shortcode}`),
  pipeline: () => api("/workable/pipeline"),
  members: () => api("/workable/members"),
  events: (page = 1, size = 50) => api(`/workable/events?page=${page}&size=${size}`),
  settings: () => api("/workable/settings"),
  analytics: (job = "", year?: number) =>
    api(`/workable/analytics?job=${job}${year ? `&year=${year}` : ""}`),
  silverMedallists: (sinceYear = 2022) =>
    api(`/workable/talent/silver-medallists?since_year=${sinceYear}`),
  repeatApplicants: () => api("/workable/talent/repeat-applicants"),
  talentSearch: (title: string, stageKind = "", sinceYear = 2020) =>
    api(`/workable/talent/search?title=${encodeURIComponent(title)}&stage_kind=${stageKind}&since_year=${sinceYear}`),
  aiVsOutcome: () => api("/workable/insights/ai-vs-outcome"),
  // Archive candidates who could be pulled into a Moxiv AI interview, and the
  // action that actually pulls them in.
  invitePool: (q: Record<string, any> = {}) => api(`/workable/invite-pool?${qs(q)}`),
  inviteToInterview: (body: {
    job_id: string;
    candidates: any[];
    send_email?: boolean;
  }) => api("/workable/invite-to-interview", { method: "POST", body }),
  syncHealth: () => api("/workable/sync-health"),
  rebuildFlat: () => api("/workable/rebuild-flat", { method: "POST" }),
};

export const platformApi = {
  overview: () => api("/admin/platform/overview"),
  live: () => api("/admin/platform/live"),
  tenants: () => api("/admin/platform/tenants"),
  integrity: () => api("/admin/platform/integrity"),
  audit: () => api("/admin/platform/audit"),
  health: () => api("/admin/platform/health"),
};

// ── Admin console: login/audit history + manage-HR-access ─────────────────────
export const adminConsoleApi = {
  loginAudit: (params: { limit?: number; method?: string; event?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.limit) q.set("limit", String(params.limit));
    if (params.method) q.set("method", params.method);
    if (params.event) q.set("event", params.event);
    const qs = q.toString();
    return api(`/admin/login-audit${qs ? `?${qs}` : ""}`);
  },
  listUsers: () => api("/tenant/users"),
  // role: "hr" | "admin" (login-granting) or any other managed role
  addUser: (email: string, role: string, department = "") =>
    api("/tenant/users", { method: "POST", body: { email, role, department } }),
  disableUser: (userId: string) =>
    api(`/tenant/users/${userId}`, { method: "DELETE" }),
  // AI monitoring: token use + cost per user / per AI system-agent / per model,
  // plus the raw per-call log; and the Alex-voice on/off switch.
  aiUsage: (days = 7) => api(`/admin/ai-usage?days=${days}`),
  aiSettings: () => api("/admin/ai-settings"),
  setVoice: (enabled: boolean) =>
    api("/admin/ai-settings", { method: "PUT", body: { alex_voice_enabled: enabled } }),
};

// ── Adapters: backend shape -> frontend types ────────────────────────────────
const RECO_MAP: Record<string, Recommendation> = {
  STRONG_HIRE: "strong-hire", SHORTLIST: "hire", REVIEW: "lean-hire",
  WEAK_FIT: "no-hire", REJECT: "no-hire",
};
export const mapReco = (v?: string): Recommendation | undefined => (v ? RECO_MAP[v] : undefined);

export function adaptJob(j: any): Job {
  // Missing values stay EMPTY. They used to become the literal string "—",
  // which rendered as "— · —" under half the job titles and read as broken
  // data rather than as an unset optional field.
  return {
    id: j.job_id,
    title: j.title || "Untitled role",
    department: j.department || "",
    domain: j.technical_domain || "",
    location: j.location || "",
    workModel: (j.work_model as any) || "",
    experience: j.experience_level || "",
    status: (j.status || "OPEN").toLowerCase() === "open" ? "open" : "draft",
    salaryMin: j.salary?.min ?? 0,
    salaryMax: j.salary?.max ?? 0,
    hiringManager: j.hiring_manager || "",
    // No recruiter assignment exists yet. This used to be hardcoded to "r1",
    // which is why one invented person appeared as the recruiter on every job.
    recruiterId: j.recruiter_id || "",
    applicants: j.applicants ?? 0,
    interviewed: j.interviewed ?? 0,
    shortlisted: j.shortlisted ?? 0,
    createdAt: (j.created_at || "").slice(0, 10),
    requiredSkills: j.required_skills || [],
    preferredSkills: j.preferred_skills || [],
    competencies: [],
    pipeline: ["Application", "AI Avatar Interview", "Technical Review", "Offer"],
  };
}

/** Integrity flag level -> the risk badge. Absent when nothing was assessed. */
function riskFromFlag(level?: string): any {
  const v = String(level || "").toUpperCase();
  if (v === "HIGH") return "high";
  if (v === "MEDIUM") return "medium";
  if (v === "LOW" || v === "NONE") return "low";
  return undefined;
}

export function adaptCandidate(c: any, jobTitleById?: Record<string, string>): Candidate {
  const stageMap: Record<string, CandidateStage> = {
    AI_INTERVIEW: "AI Interview", SHORTLISTED: "Technical Review", REJECTED: "Rejected",
  };
  return {
    id: c.candidate_id,
    name: c.name || (c.cnic ? `Candidate ${String(c.cnic).slice(-4)}` : c.email || "Candidate"),
    email: c.email?.startsWith("cnic:") ? "" : (c.email || ""),
    phone: c.phone || "",
    location: c.location || "",
    title: c.headline || "",
    jobId: c.job_id || "",
    jobTitle: (jobTitleById && c.job_id && jobTitleById[c.job_id]) || "",
    stage: (stageMap[c.stage] || c.stage || "Applied") as CandidateStage,
    appliedAt: (c.created_at || "").slice(0, 10),
    resumeMatch: c.resume_match,
    jobMatch: c.job_match,
    skillGap: c.skill_gap?.length ?? 0,
    overallScore: c.overall_score,
    percentile: c.percentile,
    // Undefined until an evaluation exists. These used to default to
    // "Pending" and riskLevel: "low" — every candidate showed "Low risk"
    // whether or not anyone had ever assessed them, which is a finding the
    // system had not made.
    recommendation: c.recommendation ? mapReco(c.recommendation) : undefined,
    riskLevel: riskFromFlag(c.integrity_flag_level),
    integrityScore: c.integrity_score,
    interviewStatus: c.interview_status,
    interviewCount: c.interview_count ?? 0,
    experienceYears: c.experience_years ?? 0,
    skills: c.skills || [],
    education: c.education || "",
    currentCompany: c.current_company || "",
    tags: c.tags || [],
    source: c.source || "Direct",
    // Internal vs external (P1) and reapplication history (P5).
    isInternal: c.is_internal === true || c.source === "Internal Marketplace",
    priorApplications: c.prior_applications ?? 0,
    prevEvalNotShortlisted: c.previously_evaluated_not_shortlisted === true,
  };
}
