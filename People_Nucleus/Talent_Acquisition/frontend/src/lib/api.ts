// ── Backend API client + adapters ───────────────────────────────────────────
// Talks to the FastAPI backend. Adapters map backend response shapes onto the
// frontend's domain types (src/lib/types.ts). There is no mock data: every page
// shows live data from the backend.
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
          window.location.pathname + window.location.search)}`;
      }
    }
    throw new Error(
      expired ? "Your session expired — please sign in again." : `401: ${body}`);
  }

  if (!res.ok) {
    const text = await res.text();
    // A feature an admin switched off (People & permissions): show the plain
    // sentence the API sends, not "403: {...}".
    if (res.status === 403) {
      let detail = "";
      try {
        const j = JSON.parse(text);
        if (j?.code === "permission_denied") detail = String(j.detail || "");
      } catch { /* not JSON */ }
      if (detail) throw new Error(detail);
    }
    throw new Error(`${res.status}: ${text}`);
  }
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
  // Single sign-in: one work email + emailed code. The role (admin / HR /
  // manager / employee) is resolved server-side — the user never picks one.
  login: (email: string, code?: string) =>
    api("/auth/login", { method: "POST", body: code ? { email, code } : { email } }),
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
  remove: (id: string) => api(`/jobs/${id}`, { method: "DELETE" }),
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
  // The HR dashboard's figures, from live data (backend hr_dashboard.py).
  hrDashboard: (params: { year?: string; division?: string } = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return api(`/ta/dashboard${q ? `?${q}` : ""}`);
  },
  listRequisitions: () => api("/ta/requisitions"),
  allCandidates: () => api("/candidates"),
  // Read-only: a role's competencies (with required levels) from the skills taxonomy.
  roleCompetencies: (title: string, grade = "", division = "") =>
    api(`/ta/role-competencies?title=${encodeURIComponent(title)}&grade=${encodeURIComponent(grade)}&division=${encodeURIComponent(division)}`),
  // Line manager / HOD dashboard: their requisitions, stages, team, recent logs.
  managerSummary: () => api("/ta/manager/summary"),
  // Hiring activity log, scoped to what the caller can see.
  activityLogs: (requisitionId?: string) =>
    api(`/activity-logs${requisitionId ? `?requisition_id=${encodeURIComponent(requisitionId)}` : ""}`),
  getRequisition: (id: string) => api(`/ta/requisitions/${id}`),
  deleteRequisition: (id: string) => api(`/ta/requisitions/${id}`, { method: "DELETE" }),
  createRequisition: (body: any) => api("/ta/requisitions", { method: "POST", body }),
  // HRBP completes an HM-raised requisition (panel, internal/external, window) and posts it.
  hrbpComplete: (id: string, body: any) =>
    api(`/ta/requisitions/${id}/hrbp-complete`, { method: "POST", body }),
  // Conversational HRBP completion — Alex asks the panel, internal/external and window.
  hrbpChat: (id: string, messages: any[], slots: any) =>
    api(`/ta/requisitions/${id}/hrbp-chat`, { method: "POST", body: { messages, slots } }),
  // Conversational requisition builder (Alex chat).
  requisitionChat: (messages: any[], slots: any) =>
    api("/ta/requisition-chat", { method: "POST", body: { messages, slots } }),
  // Attach a supporting document in the requisition chat: presigned upload, then read.
  requisitionDocUrl: (filename: string): Promise<{ upload_url: string; key: string }> =>
    api("/ta/requisitions/document-url", { method: "POST", body: { filename } }),
  readRequisitionDoc: (key: string): Promise<{ key: string; text: string; truncated: boolean }> =>
    api("/ta/requisitions/read-document", { method: "POST", body: { key } }),
  editJd: (id: string, instruction: string) =>
    api(`/ta/requisitions/${id}/jd/edit`, { method: "POST", body: { instruction } }),
  resendApprovals: (id: string) => api(`/ta/requisitions/${id}/resend`, { method: "POST" }),
  // After approval: formulate the JD (draft), edit it, then approve → publish.
  formulateJd: (id: string, body: any) => api(`/ta/requisitions/${id}/post`, { method: "POST", body }),
  saveJd: (id: string, jd: any) => api(`/ta/requisitions/${id}/jd`, { method: "PUT", body: { jd } }),
  approveJd: (id: string) => api(`/ta/requisitions/${id}/jd/approve`, { method: "POST" }),
  // Single approval: signs off the requisition AND its JD, then posts.
  approveRequisition: (id: string) => api(`/ta/requisitions/${id}/approve`, { method: "POST" }),
  returnRequisition: (id: string, note: string) =>
    api(`/ta/requisitions/${id}/return`, { method: "POST", body: { note } }),
  remindRequisition: (id: string) => api(`/ta/requisitions/${id}/remind`, { method: "POST" }),
  resubmitRequisition: (id: string) => api(`/ta/requisitions/${id}/resubmit`, { method: "POST" }),
  // Offboarding Buddy single sign-on: a short-lived URL that signs the user into Jazzmin.
  offboardingSsoUrl: () => api(`/ta/offboarding/sso-url`) as Promise<{ url: string }>,
  ascendSsoUrl: () => api(`/ta/ascend/sso-url`) as Promise<{ url: string }>,
  // Admin-only test-data cleanup. confirm=false is a dry run (counts only).
  // scope "full" also trims every other module to one record; "jobs" is jobs+candidates only.
  cleanupDemoData: (keepTitles: string[], confirm: boolean, scope: "jobs" | "full" = "jobs") =>
    api(`/ta/admin/cleanup-demo-data`, { method: "POST", body: { keep_titles: keepTitles, confirm, scope } }),
  regenerateJd: (id: string) => api(`/ta/requisitions/${id}/jd/regenerate`, { method: "POST" }),
  listPostings: () => api("/ta/postings"),
  postingApplicants: (jobId: string) => api(`/ta/postings/${jobId}/applicants`),
  // Hiring pipeline board (per job)
  jobPipeline: (jobId: string) => api(`/ta/jobs/${jobId}/pipeline`),
  movePipelineStage: (candidateId: string, stage: string) =>
    api(`/ta/candidates/${candidateId}/pipeline-stage`, { method: "POST", body: { stage } }),
  // Permanently remove a candidate and everything attached to them.
  deleteCandidate: (candidateId: string) =>
    api(`/ta/candidates/${candidateId}`, { method: "DELETE" }) as Promise<{ ok: boolean; name?: string }>,
  // Hiring decision (per job): everyone interviewed + the hire/reject/later tag
  jobDecisions: (jobId: string) => api(`/ta/jobs/${jobId}/decisions`),
  setDecision: (candidateId: string, decision: string | null) =>
    api(`/ta/candidates/${candidateId}/decision`, { method: "POST", body: { decision: decision || "" } }),
  runShortlist: (jobId: string) =>
    api(`/ta/jobs/${jobId}/shortlist/run`, { method: "POST" }),
  undoShortlist: (jobId: string) =>
    api(`/ta/jobs/${jobId}/shortlist/undo`, { method: "POST" }),
  // Remove a job from the LinkedIn XML feed (excluded: true) or add it back.
  setJobLinkedin: (jobId: string, excluded: boolean) =>
    api(`/ta/jobs/${jobId}/linkedin-exclude`, { method: "POST", body: { excluded } }),
  // Recruiter job controls: pause/resume hiring, and extend the application deadline.
  pauseJob: (jobId: string, paused: boolean) =>
    api(`/ta/jobs/${jobId}/pause`, { method: "POST", body: { paused } }),
  extendJobDeadline: (jobId: string, lastDateToApply: string) =>
    api(`/ta/jobs/${jobId}/extend-deadline`, { method: "POST", body: { last_date_to_apply: lastDateToApply } }),
  // Manual stage gates: Moxiv → Culture Quotient (top %), Culture Quotient → Panel (all)
  promoteToCulture: (jobId: string) =>
    api(`/ta/jobs/${jobId}/culture/run`, { method: "POST" }),
  promoteToPanel: (jobId: string) =>
    api(`/ta/jobs/${jobId}/panel/run`, { method: "POST" }),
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
  directorySearch: (q: string) => api(`/ta/directory/search?q=${encodeURIComponent(q)}`),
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
  parseResume: (b: { key: string }) =>
    careersFetch(`/careers/parse-resume`, { method: "POST", body: b }),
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
      if (res.status === 429 && typeof window !== "undefined") {
        // Today's spoken replies are used up: Alex falls back to the basic
        // browser voice (free). The panel says so once.
        window.dispatchEvent(new CustomEvent("alex:voice-limit"));
      }
      if (!res.ok || res.status === 204) return null;
      const blob = await res.blob();
      return blob.size > 0 ? blob : null;
    } catch { return null; }
  },
};
/** The plain message when Alex refused because of the daily allowance (or an
 *  admin switched it off for this person), else null. api() throws "429: {…}". */
export function alexLimitMessage(err: unknown): string | null {
  const msg = String((err as any)?.message || err || "");
  if (!/^(429|403)\b/.test(msg)) return null;
  try {
    const body = JSON.parse(msg.slice(msg.indexOf("{")));
    const d = body?.detail;
    if (d && (d.code === "alex_limit" || d.code === "alex_blocked")) return String(d.message || "");
  } catch { /* not ours */ }
  return null;
}

/** Which area someone opened from the Nucleus home page. Fire-and-forget,
 *  with keepalive so it still arrives when the page navigates away (for
 *  example to Offboarding, which is a separate site). */
export const hubApi = {
  open: (area: string, soon = false) => {
    try {
      void fetch(`${API_BASE}/me/hub-open`, {
        method: "POST", keepalive: true, credentials: "include",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ area, soon }),
      }).catch(() => { /* never block opening the area */ });
    } catch { /* */ }
  },
  visits: (days = 7) => api(`/admin/hub-visits?days=${days}`),
};

/** People & permissions (Admin Console) and what the signed-in person may use. */
export type MyPermissions = {
  role: string | null; grid_role: string | null; all: boolean;
  features: string[] | null; pages: Record<string, boolean>;
  alumni_admin?: boolean;
};
export const peopleApi = {
  myPermissions: () => api<MyPermissions>("/me/permissions"),
  grid: () => api("/admin/permissions"),
  saveGrid: (roles: Record<string, string[]>) => api("/admin/permissions", { method: "PUT", body: { roles } }),
  resetGrid: () => api("/admin/permissions/reset", { method: "POST" }),
  people: () => api("/admin/people"),
  person: (email: string) => api(`/admin/people/${encodeURIComponent(email)}`),
  savePerson: (email: string, allow: string[], deny: string[]) =>
    api(`/admin/people/${encodeURIComponent(email)}/permissions`, { method: "PUT", body: { allow, deny } }),
  /** Which page someone opened, for the admin's Logs. Fire-and-forget. */
  pageOpen: (path: string) => {
    try {
      void fetch(`${API_BASE}/me/page-open`, {
        method: "POST", keepalive: true, credentials: "include",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ path }),
      }).catch(() => { /* never block the page */ });
    } catch { /* */ }
  },
};

/** Alumni App (JazzWorld Connect) admin console. */
export type AlumniAdmin = {
  email: string; seed: boolean; added_by: string | null; added_at: string | null;
};
export type AlumniEvent = {
  event_id: string; title: string; event_type: string;
  start_at: string; end_at?: string; description?: string; organizer?: string;
  venue?: string; city?: string; is_online?: boolean; join_url?: string; image_url?: string;
  capacity?: number | null; max_guests?: number; is_ticketed?: boolean; price_label?: string;
  tags?: string[]; going_count?: number; maybe_count?: number; created_at?: string;
};
/** Admin-managed app content (stored snake_case, as the admin list endpoints return). */
export type AlumniNews = {
  news_id: string; title: string; summary?: string; body?: string; category: string;
  published_at?: string; author?: string; image_url?: string; tags?: string[];
  read_minutes?: number; is_featured?: boolean; related_alumni_id?: string; created_at?: string;
};
export type AlumniInterviewQA = { question: string; answer: string };
export type AlumniSpotlight = {
  spotlight_id: string; name: string; alumni_id?: string; previous_jazz_role?: string;
  current_role?: string; current_company?: string; headline?: string; journey?: string;
  published_at?: string; photo_url?: string; achievements?: string[];
  interview?: AlumniInterviewQA[]; period_label?: string; created_at?: string;
};
export type AlumniBenefit = {
  benefit_id: string; brand: string; title: string; description?: string;
  discount_label?: string; category: string; expires_at?: string; logo_url?: string;
  brand_color_hex?: string; coupon_code?: string; terms?: string; redeem_url?: string;
  is_featured?: boolean; redemptions_left?: number | null; created_at?: string;
};
export type AlumniCard = {
  email: string; card_number: string; member_name?: string; member_since_year?: number;
  status: string; issued_at?: string; expires_at?: string; tier?: string;
  avatar_url?: string; last_designation?: string;
};
export type AlumniHomeHero = {
  title?: string; subtitle?: string; image_url?: string; cta_label?: string; cta_route?: string;
};
export type AlumniHomeWelcome = { title?: string; body?: string };
export type AlumniHomeWhatsNewItem = {
  id?: string; title: string; body?: string; published_at?: string; image_url?: string; route?: string;
};
export type AlumniHomeContent = {
  hero?: AlumniHomeHero; welcome?: AlumniHomeWelcome;
  whats_new?: { items?: AlumniHomeWhatsNewItem[] };
};
/** Community / social (admin surfaces). Reads come back in the app's camelCase
 *  wire shape (see backend app/modules/alumni/community.py & groups.py). */
export type AlumniAuthorRef = {
  id: string; fullName: string; avatarUrl?: string | null;
  headline?: string | null; isVerified?: boolean;
};
export type AlumniReport = {
  report_id: string; target_type: string; target_id: string; post_id?: string;
  reason: string; details?: string | null; reporter?: string | null;
  author_id?: string | null; author_name?: string | null; snippet?: string;
  status: string; created_at?: string; resolved_at?: string;
};
export type AlumniCommunity = {
  id: string; name: string; tagline: string; description: string; category: string;
  memberCount: number; createdAt?: string; iconKey: string; colorHex: string;
  isFeatured: boolean; requiresApproval: boolean; myRole: string;
  postCount: number; newPostCount: number; tags: string[];
  moderators: AlumniAuthorRef[]; rules: string[];
};
export type AlumniCommunityDraft = {
  name: string; tagline?: string; description?: string; category?: string;
  isFeatured?: boolean; requiresApproval?: boolean; tags?: string[]; rules?: string[];
};
export type AlumniAttachment = {
  id: string; fileName: string; url: string; mimeType: string; sizeBytes: number;
};
export type AlumniParticipant = AlumniAuthorRef & { role: string };
export type AlumniLastMessage = {
  id: string; body: string; senderId: string; createdAt?: string; hasAttachments: boolean;
};
export type AlumniMessage = {
  id: string; conversationId: string; sender: AlumniAuthorRef; body: string;
  attachments: AlumniAttachment[]; createdAt?: string; readBy: string[];
};
export type AlumniThread = {
  id: string; participants: AlumniParticipant[]; isAdminThread: boolean;
  lastMessage?: AlumniLastMessage | null; unreadCount: number;
  updatedAt?: string; createdAt?: string; messages?: AlumniMessage[];
};
/** A row from the alumni activity log (admin actions + notification mirrors).
 *  Shape mirrors the HiringActivityLogs rows, filtered to meta.area "alumni*". */
export type AlumniActivityRow = {
  sk?: string; at?: string; action?: string; message?: string;
  actor_email?: string | null; actor_name?: string | null; actor_role?: string | null;
  meta?: {
    area?: string; label?: string; ntype?: string; recipient?: string | null;
    route?: string | null; request_id?: string; status?: string;
    [k: string]: unknown;
  };
};
export const alumniApi = {
  admins: () => api<{ admins: AlumniAdmin[] }>("/alumni/admins"),
  addAdmin: (email: string) => api<AlumniAdmin>("/alumni/admins", { method: "POST", body: { email } }),
  removeAdmin: (email: string) =>
    api<{ removed: string }>(`/alumni/admins/${encodeURIComponent(email)}`, { method: "DELETE" }),
  events: () => api<{ events: AlumniEvent[] }>("/alumni/events"),
  createEvent: (body: Partial<AlumniEvent>) => api<AlumniEvent>("/alumni/events", { method: "POST", body }),
  updateEvent: (id: string, body: Partial<AlumniEvent>) =>
    api<AlumniEvent>(`/alumni/events/${encodeURIComponent(id)}`, { method: "PUT", body }),
  deleteEvent: (id: string) =>
    api<{ deleted: string }>(`/alumni/events/${encodeURIComponent(id)}`, { method: "DELETE" }),
  businessReferrals: () => api<{ referrals: AlumniBusinessReferral[] }>("/alumni/business"),

  // News
  news: () => api<{ news: AlumniNews[] }>("/alumni/news"),
  createNews: (body: Partial<AlumniNews>) => api<AlumniNews>("/alumni/news", { method: "POST", body }),
  updateNews: (id: string, body: Partial<AlumniNews>) =>
    api<AlumniNews>(`/alumni/news/${encodeURIComponent(id)}`, { method: "PUT", body }),
  deleteNews: (id: string) =>
    api<{ deleted: string }>(`/alumni/news/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Spotlight
  spotlight: () => api<{ spotlight: AlumniSpotlight[] }>("/alumni/spotlight"),
  createSpotlight: (body: Partial<AlumniSpotlight>) =>
    api<AlumniSpotlight>("/alumni/spotlight", { method: "POST", body }),
  updateSpotlight: (id: string, body: Partial<AlumniSpotlight>) =>
    api<AlumniSpotlight>(`/alumni/spotlight/${encodeURIComponent(id)}`, { method: "PUT", body }),
  deleteSpotlight: (id: string) =>
    api<{ deleted: string }>(`/alumni/spotlight/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Benefits
  benefits: () => api<{ benefits: AlumniBenefit[] }>("/alumni/benefits"),
  createBenefit: (body: Partial<AlumniBenefit>) =>
    api<AlumniBenefit>("/alumni/benefits", { method: "POST", body }),
  updateBenefit: (id: string, body: Partial<AlumniBenefit>) =>
    api<AlumniBenefit>(`/alumni/benefits/${encodeURIComponent(id)}`, { method: "PUT", body }),
  deleteBenefit: (id: string) =>
    api<{ deleted: string }>(`/alumni/benefits/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Cards (read-only + status)
  cards: () => api<{ cards: AlumniCard[] }>("/alumni/cards"),
  setCardStatus: (email: string, status: string) =>
    api<AlumniCard>(`/alumni/cards/${encodeURIComponent(email)}/status`, { method: "POST", body: { status } }),

  // Home content
  home: () => api<AlumniHomeContent>("/alumni/home"),
  saveHomeBlock: (key: string, payload: any) =>
    api<{ key: string; payload: any }>(`/alumni/home/${encodeURIComponent(key)}`, { method: "PUT", body: payload }),

  // Community moderation
  communityReports: (status?: string) =>
    api<{ reports: AlumniReport[] }>(`/alumni/community/reports${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  deleteCommunityPost: (id: string) =>
    api<{ deleted: string }>(`/alumni/community/posts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  deleteCommunityComment: (id: string) =>
    api<{ deleted: string }>(`/alumni/community/comments/${encodeURIComponent(id)}`, { method: "DELETE" }),
  pinCommunityPost: (id: string, pinned: boolean) =>
    api<AlumniCommunity>(`/alumni/community/posts/${encodeURIComponent(id)}/pin`, { method: "POST", body: { pinned } }),

  // Communities CRUD
  communities: () => api<{ communities: AlumniCommunity[] }>("/alumni/communities"),
  createCommunity: (body: AlumniCommunityDraft) =>
    api<AlumniCommunity>("/alumni/communities", { method: "POST", body }),
  updateCommunity: (id: string, body: Partial<AlumniCommunityDraft>) =>
    api<AlumniCommunity>(`/alumni/communities/${encodeURIComponent(id)}`, { method: "PUT", body }),
  deleteCommunity: (id: string) =>
    api<{ deleted: string }>(`/alumni/communities/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Member → admin direct messages
  messageThreads: () => api<{ threads: AlumniThread[] }>("/alumni/messages"),
  messageThread: (id: string) => api<AlumniThread>(`/alumni/messages/${encodeURIComponent(id)}`),
  replyThread: (id: string, body: string) =>
    api<AlumniMessage>(`/alumni/messages/${encodeURIComponent(id)}/reply`, { method: "POST", body: { body } }),

  // Activity log (alumni admin actions + notification mirrors)
  activity: (limit?: number) =>
    api<{ activity: AlumniActivityRow[] }>(`/alumni/activity${limit ? `?limit=${limit}` : ""}`),

  // Image upload (browser multipart). We can't use api() here: it forces a JSON
  // Content-Type, and a multipart body must let the browser set its own
  // Content-Type with the boundary. So a dedicated fetch replicates exactly the
  // auth api() uses — apiHeaders() (X-Requested-With + X-Tenant-Id) plus
  // credentials:"include" for the HttpOnly session cookie — but WITHOUT any
  // Content-Type header.
  uploadImage: async (
    file: File,
  ): Promise<{ url: string; fileName?: string; id?: string; mimeType?: string; sizeBytes?: number }> => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE}/alumni/uploads`, {
      method: "POST",
      headers: apiHeaders(), // no Content-Type — the browser adds the multipart boundary
      credentials: "include",
      body: form,
    });
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return res.json();
  },

  // Mobile-app sign-in log ("who is using the app").
  loginAudit: (limit?: number) =>
    api<{ events: AlumniLoginEvent[] }>(`/alumni/login-audit${limit ? `?limit=${limit}` : ""}`),
};
export type AlumniLoginEvent = {
  id: string; email: string; name?: string; platform?: string;
  appVersion?: string; at: string;
};
export type AlumniBusinessReferral = {
  referral_id: string; company_name: string; contact_name: string;
  contact_email?: string; contact_phone?: string; business_line?: string;
  requirement?: string; city?: string; estimated_seats?: number | null;
  status?: string; referrer_email?: string; referrer_name?: string; created_at?: string;
};

/** Go-live reset (Admin Console): preview counts, then delete with a phrase. */
export const dataResetApi = {
  preview: () => api("/admin/data-reset"),
  start: (phrase: string) => api("/admin/data-reset", { method: "POST", body: { phrase } }),
};

export const hrSyncApi = {
  status: () => api("/admin/hr-sync"),
  check: () => api("/admin/hr-sync/check", { method: "POST" }),
  run: () => api("/admin/hr-sync/run", { method: "POST" }),
};

export const dbAdminApi = {
  tables: () => api("/admin/db/tables"),
  table: (table: string, q = "", offset = 0, limit = 50) =>
    api(`/admin/db/table?${new URLSearchParams({ table, q, offset: String(offset), limit: String(limit) })}`),
  add: (table: string, record: Record<string, any>) => api("/admin/db/rows", { method: "POST", body: { table, record } }),
  edit: (table: string, key: Record<string, string>, record: Record<string, any>) =>
    api("/admin/db/rows", { method: "PUT", body: { table, key, record } }),
  remove: (table: string, key: Record<string, string>) => api("/admin/db/rows/delete", { method: "POST", body: { table, key } }),
  field: (body: { table: string; action: "add" | "rename" | "delete"; name: string; new_name?: string; default?: any; confirm?: string }) =>
    api("/admin/db/fields", { method: "POST", body }),
};

export const alexLimitsApi = {
  mine: () => api("/copilot/limits/me"),
  usage: (days = 1) => api(`/admin/alex-usage?days=${days}`),
  save: (body: { roles?: Record<string, { text: number | null; voice: number | null }>; people?: Record<string, any> }) =>
    api("/admin/alex-limits", { method: "PUT", body }),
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
  // The Nucleus House: agent health, rooms, problems, and one timeline of
  // everything people and agents did (admin only).
  house: () => api("/admin/house"),
  activity: (params: Record<string, string | number | undefined> = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    const qs = q.toString();
    return api(`/admin/activity${qs ? `?${qs}` : ""}`);
  },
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
    decision: c.hiring_decision || undefined,
  };
}
