import { microsoftToken } from "./msAuth.js";

const rawBase = import.meta.env.VITE_API_BASE_URL;
const BASE = rawBase
  ? rawBase.replace(/\/+$/, "").endsWith("/api")
    ? rawBase.replace(/\/+$/, "")
    : `${rawBase.replace(/\/+$/, "")}/api`
  : "/api";

async function failure(res, opts) {
  // An admin session is refused once it expires; the console listens for this and
  // returns to the login screen.
  if (res.status === 401 && opts.admin) window.dispatchEvent(new Event("jw-admin-unauthorized"));
  const body = await res.json().catch(() => ({ error: res.statusText }));
  const err = new Error(body.error || "Request failed");
  // callers that recover from specific failures (e.g. a 409 on a stale answer) need these
  err.status = res.status;
  err.body = body;
  return err;
}

async function req(path, opts = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    // keepalive lets a request (sign-out) finish even if the page navigates away
    keepalive: opts.keepalive || undefined
  });
  if (!res.ok) throw await failure(res, opts);
  return res.json();
}

/* The employee side. Before the interview starts, calls carry their Microsoft
   sign-in (when sign-in is on); /start then returns a token for that one interview,
   which every later call carries instead. */
let signInOn = false;
let interviewToken = "";

/* A Jazzmin session handed off from Nucleus (People Nucleus) — stored so a page
   reload keeps the employee signed in without Microsoft. */
let ssoToken = "";
try { ssoToken = localStorage.getItem("jw_sso_token") || ""; } catch { /* private mode */ }
export function setSsoToken(t) {
  ssoToken = t || "";
  try { t ? localStorage.setItem("jw_sso_token", t) : localStorage.removeItem("jw_sso_token"); } catch { /* ignore */ }
}
export function hasSso() { return Boolean(ssoToken); }

async function employeeAuth() {
  if (interviewToken) return { Authorization: `Bearer ${interviewToken}` };
  if (ssoToken) return { Authorization: `Bearer ${ssoToken}` };   // handed off from Nucleus
  if (signInOn) return { Authorization: `Bearer ${await microsoftToken()}` };
  return {};
}

async function employeeReq(path, opts = {}) {
  return req(path, { ...opts, headers: { ...(await employeeAuth()), ...(opts.headers || {}) } });
}

const adminReq = (path, token, opts = {}) => req(path, { ...opts, admin: true, headers: { Authorization: `Bearer ${token}` } });

export const api = {
  languages: () => req("/interview/languages"),
  interviewAuthConfig: async () => {
    const config = await req("/interview/auth-config");
    signInOn = Boolean(config && config.microsoft);
    return config;
  },
  employeeMe: () => employeeReq("/interview/me"),
  // HR context preview for the "confirm your details" screen before the interview.
  employeeContext: () => employeeReq("/interview/context"),

  // Single sign-on hand-off from Nucleus.
  exchangeSso: token => req("/sso", { method: "POST", body: { token } }),
  // An admin who wants to take the interview themselves.
  selfInterview: adminToken => req("/sso/self-interview", { method: "POST", headers: { Authorization: `Bearer ${adminToken}` } }),
  start: async (employeeTenure, language, employeeName) => {
    interviewToken = "";
    const s = await employeeReq("/interview/start", { method: "POST", body: { employeeTenure, language, employeeName } });
    interviewToken = s.interviewToken || "";
    return s;
  },
  sendMessage: (sessionId, answerText, replyTo) =>
    employeeReq(`/interview/${sessionId}/message`, { method: "POST", body: { answerText, replyTo } }),
  consentNotes: sessionId => employeeReq(`/interview/${sessionId}/consent`),
  decideConsent: (sessionId, audience, decision) =>
    employeeReq(`/interview/${sessionId}/consent`, { method: "POST", body: { audience, decision } }),
  complete: (sessionId, payload) => employeeReq(`/interview/${sessionId}/complete`, { method: "POST", body: payload }),
  avatarToken: language => employeeReq("/avatar/session-token", { method: "POST", body: { language } }),
  transcribeAudio: async (audioBlob, language) => {
    const query = language && language !== "en" ? `?lang=${encodeURIComponent(language)}` : "";
    const res = await fetch(`${BASE}/interview/transcribe${query}`, {
      method: "POST",
      headers: { "Content-Type": audioBlob.type || "audio/webm", ...(await employeeAuth()) },
      body: audioBlob
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || "Transcription failed");
    }
    return res.json();
  },

  // Admin console: a one-time code emailed to an address on the backend's ADMIN_EMAILS.
  adminAuthConfig: () => req("/admin/auth-config"),
  adminRequestCode: email => req("/admin/code", { method: "POST", body: { email } }),
  adminVerifyCode: (email, code) => req("/admin/verify", { method: "POST", body: { email, code } }),
  adminMe: token => adminReq("/admin/me", token),
  adminLogout: token => adminReq("/admin/logout", token, { method: "POST", keepalive: true }),
  adminTrends: token => adminReq("/admin/trends", token),
  adminInterviews: token => adminReq("/admin/interviews", token),
  adminInterview: (token, id) => adminReq(`/admin/interviews/${id}`, token),
  // Access tab: who can open the console, with their role and entities
  adminAccess: token => adminReq("/admin/access", token),
  adminGrantAccess: (token, grant) => adminReq("/admin/access", token, { method: "POST", body: grant }),
  adminChangeAccess: (token, email, change) => adminReq(`/admin/access/${encodeURIComponent(email)}`, token, { method: "PATCH", body: change }),
  adminRemoveAccess: (token, email) => adminReq(`/admin/access/${encodeURIComponent(email)}`, token, { method: "DELETE" }),
  // Employee Relations only: disclosures, kept out of the HR record
  adminIncidents: token => adminReq("/admin/incidents", token),
  adminIncident: (token, id) => adminReq(`/admin/incidents/${id}`, token),
  adminUpdateIncident: (token, id, change) => adminReq(`/admin/incidents/${id}`, token, { method: "PATCH", body: change }),

  // the insight layer: exit record, quarterly report, alerts, Ask Jazzmin, HR data
  exitRecord: (token, id) => adminReq(`/admin/exits/${id}`, token),
  exitReveal: (token, id) => adminReq(`/admin/exits/${id}/reveal`, token, { method: "POST" }),
  exitRecode: (token, id) => adminReq(`/admin/exits/${id}/recode`, token, { method: "POST", body: {} }),
  exitConfirm: (token, id, change) => adminReq(`/admin/exits/${id}/coding`, token, { method: "PATCH", body: change }),
  exitAsk: (token, id, question) => adminReq(`/admin/exits/${id}/ask`, token, { method: "POST", body: { question } }),
  exitSend: (token, id, body) => adminReq(`/admin/exits/${id}/send`, token, { method: "POST", body }),
  exitShareConsent: (token, id) => adminReq(`/admin/exits/${id}/share-consent`, token, { method: "POST" }),
  insights: (token, params = {}) => adminReq(`/admin/insights?${new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()}`, token),
  analytics: (token, params = {}) => adminReq(`/admin/analytics?${new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()}`, token),
  analyticsTheme: (token, code, params = {}) => adminReq(`/admin/analytics/theme/${encodeURIComponent(code)}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()}`, token),
  insightsAsk: (token, params, question) => adminReq("/admin/insights/ask", token, { method: "POST", body: { ...params, question } }),
  alerts: token => adminReq("/admin/alerts", token),
  alertsRecheck: token => adminReq("/admin/alerts/recheck", token, { method: "POST" }),
  alertStatus: (token, id, status, note) => adminReq(`/admin/alerts/${id}`, token, { method: "PATCH", body: { status, note } }),
  // Jazzmin, the console assistant
  assistant: (token, body) => adminReq("/admin/assistant", token, { method: "POST", body }),
  assistantVoiceToken: token => adminReq("/admin/assistant/voice-token", token, { method: "POST" }),
  async assistantTranscribe(token, blob) {
    const res = await fetch(`${BASE}/admin/assistant/transcribe`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": blob.type || "audio/webm" }, body: blob });
    if (!res.ok) throw await failure(res, { admin: true });
    return res.json();
  },
  hrStatus: token => adminReq("/admin/hr/status", token),
  hrBatch: (token, id) => adminReq(`/admin/hr/batches/${id}`, token),
  hrCommit: (token, id) => adminReq(`/admin/hr/batches/${id}/commit`, token, { method: "POST" }),
  hrRollback: (token, id) => adminReq(`/admin/hr/batches/${id}/rollback`, token, { method: "POST" }),
  hrDiscard: (token, id) => adminReq(`/admin/hr/batches/${id}/discard`, token, { method: "POST" }),
  async hrUpload(token, file) {
    const res = await fetch(`${BASE}/admin/hr/upload`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream", "X-File-Name": file.name }, body: file });
    if (!res.ok) throw await failure(res, { admin: true });
    return res.json();
  },
  async hrTemplate(token) {
    const res = await fetch(`${BASE}/admin/hr/template`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw await failure(res, { admin: true });
    return res.blob();
  }
};
