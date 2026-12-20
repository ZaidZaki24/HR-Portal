/**
 * Alex action executor.
 *
 * Takes the structured action Alex produced (client quick-parse or the LLM
 * interpreter) and runs it against the portal's existing, tested APIs — moving
 * candidates, running the shortlisting agent, navigating, etc. Returns a plain
 * summary of what actually happened, which the UI shows and speaks back.
 */
import type { QueryClient } from "@tanstack/react-query";
import { taApi, getRole, candidatesApi, jobsApi } from "@/lib/api";
import { isLineManager, pathAllowedForRole } from "@/config/nav";
import { APPROVE_RE, requisitionChatPhase, resetRequisitionChat, sendRequisitionChat } from "./alex-form-bus";
import { STAGE_LABEL, normStage, norm, sameWord } from "./alex-rules";

export { STAGE_LABEL, normStage };
export { ruleParse } from "./alex-rules";

// The conversational page, not the classic form under /new/classic.
const onNewReqPage = () => (typeof location !== "undefined" ? location.pathname : "").replace(/\/$/, "") === "/talent-acquisition/new";

/** The words to hand the requisition chat: what the user said, or (typed
 *  shortcuts, older callers) a sentence rebuilt from the action's args. */
function chatText(action: AlexAction): string {
  const said = (action.transcript || "").trim();
  if (said) return said;
  const a = action.args || {};
  const f = { ...a, ...(a.fields && typeof a.fields === "object" ? a.fields : {}) };
  if (f.replacing) return `Raise a replacement for ${f.replacing}`;
  const bits = [
    f.job_title && `Open a new ${f.job_title} role`,
    f.location && `in ${f.location}`,
    f.grade && `at grade ${f.grade}`,
    f.division && `in the ${f.division} division`,
    f.jobs_to_be_done && `. It will ${f.jobs_to_be_done}`,
  ].filter(Boolean);
  return bits.length ? bits.join(" ") : "I want to raise a new requisition";
}

export type AlexAction = { tool: string; args?: Record<string, any>; say?: string; transcript?: string };
/** awaitChat: the words went to the requisition chat; its reply is what Alex says next. */
export type AlexResult = { summary: string; navigate?: string; needs?: "job"; ask?: string; awaitChat?: boolean };
export type AlexCtx = { currentJobId?: string; currentJobTitle?: string };

const PAGE_PATH: Record<string, string> = {
  dashboard: "/dashboard", pipeline: "/pipeline", "talent-acquisition": "/talent-acquisition",
  marketplace: "/marketplace", candidates: "/candidates", interviews: "/interviews",
  jobs: "/jobs", "culture-quotient": "/culture-quotient", analytics: "/dashboard", agents: "/agents",
  logs: "/logs", requisitions: "/talent-acquisition",
  "teams-interviews": "/teams-interviews", crm: "/crm", opportunities: "/marketplace/opportunities",
  "talent-pool": "/marketplace/talent", referral: "/referral", resignation: "/resignation",
  automation: "/automation", organization: "/organization", settings: "/settings",
  "admin-console": "/admin-console",
};

// Cache-first reads keep Alex snappy: the pipeline page already holds these in
// react-query, so we avoid a network round-trip when the data is loaded.
async function getPostings(qc?: QueryClient): Promise<any[]> {
  const cached = qc?.getQueryData(["ta-postings"]) as any[] | undefined;
  if (Array.isArray(cached) && cached.length) return cached;
  return ((await taApi.listPostings())?.postings || []) as any[];
}
async function getBoard(jobId: string, qc?: QueryClient): Promise<any> {
  const cached = qc?.getQueryData(["ta-pipeline", jobId]) as any;
  if (cached?.columns) return cached;
  return taApi.jobPipeline(jobId);
}

async function resolveJob(name: string | undefined, ctx?: AlexCtx, qc?: QueryClient): Promise<{ job_id: string; job_title: string } | null> {
  const postings = await getPostings(qc);
  if (!postings.length) return null;
  const byId = (id?: string) => { const p = id ? postings.find((x) => x.job_id === id) : null; return p ? { job_id: p.job_id, job_title: p.job_title } : null; };
  // No role named → use the one you're looking at, else the only one.
  if (!name || !name.trim()) {
    return byId(ctx?.currentJobId) || (postings.length === 1 ? { job_id: postings[0].job_id, job_title: postings[0].job_title } : null);
  }
  const n = norm(name);
  let m = postings.find((p) => norm(p.job_title) === n)
       || postings.find((p) => norm(p.job_title).includes(n) || n.includes(norm(p.job_title)));
  if (!m) {
    const toks = n.split(" ").filter((t) => t.length > 2);
    m = postings.find((p) => toks.some((t) => norm(p.job_title).includes(t)));
  }
  // A named-but-unmatched role returns null (not the current one): silently
  // switching to the job you're already on looks like "nothing happened" when you
  // asked to open a different role. The caller then says so, or asks which role.
  return m ? { job_id: m.job_id, job_title: m.job_title } : null;
}

// Speech-to-text mangles names ("move Sara" → "Munh Sara"), so match leniently,
// but never guess between two people: "move Ali" with Ali Raza and Ali Hassan on
// the board comes back as ambiguous so Alex can ask which one.
type Found = { cand: any | null; ambiguous?: string[] };
function findCandidate(all: any[], name?: string): Found {
  if (!name) return { cand: null };
  const n = norm(name);
  const exact = all.filter((c) => norm(c.name) === n);
  if (exact.length) return { cand: exact[0] };
  const qToks = n.split(" ").filter(Boolean);
  const words = (c: any) => norm(c.name).split(" ").filter(Boolean);
  // Every word said is (close to) a word of the name: "sara" → Sara Khan.
  const full = all.filter((c) => qToks.every((t) => words(c).some((w) => w === t || (t.length > 2 && sameWord(t, w)))));
  const people = (list: any[]) => [...new Map(list.map((c) => [norm(c.name), c])).values()];
  if (full.length) {
    const ps = people(full);
    return ps.length === 1 ? { cand: ps[0] } : { cand: null, ambiguous: ps.map((c) => c.name) };
  }
  // Otherwise the person sharing the most (long) words with what was heard.
  const longToks = qToks.filter((t) => t.length > 2);
  if (!longToks.length) return { cand: null };
  let best: any[] = [], bestScore = 0;
  for (const c of all) {
    const overlap = longToks.filter((t) => words(c).some((w) => sameWord(t, w))).length;
    if (overlap > bestScore) { bestScore = overlap; best = [c]; }
    else if (overlap && overlap === bestScore) best.push(c);
  }
  const need = longToks.length >= 3 ? 2 : 1; // longer (noisier) queries need 2 matching words
  if (bestScore < need) return { cand: null };
  const ps = people(best);
  return ps.length === 1 ? { cand: ps[0] } : { cand: null, ambiguous: ps.map((c) => c.name) };
}

const whichOne = (names: string[]) =>
  `I found ${names.length} people who match: ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}. Say the full name of the one you mean.`;

const NEED_JOB: AlexResult = { summary: "", needs: "job", ask: "Which role should I use?" };

export async function executeAlex(action: AlexAction, qc: QueryClient, ctx?: AlexCtx): Promise<AlexResult> {
  const tool = action.tool;
  const a = action.args || {};

  if (tool === "navigate") {
    const path = PAGE_PATH[String(a.to || "").toLowerCase()];
    if (!path) return { summary: action.say || "I'm not sure which page you mean." };
    // Line managers / HODs have four pages; say so rather than bounce them.
    const role = getRole();
    if (!pathAllowedForRole(path, role)) {
      return { summary: "That page isn't available with your access. Ask me what you can do here and I'll show you." };
    }
    const name = path === "/talent-acquisition" && isLineManager(role) ? "requisitions" : String(a.to).replace(/-/g, " ");
    return { summary: `Opening ${name}.`, navigate: path };
  }

  if (tool === "open_pipeline") {
    if (!String(a.job || "").trim()) return { summary: "Opening the pipeline.", navigate: "/pipeline" };
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return a.job
      ? { summary: `I couldn't find a live role called ${a.job}. Here's the pipeline.`, navigate: "/pipeline" }
      : NEED_JOB;
    return { summary: `Opening the pipeline for ${job.job_title}.`, navigate: `/pipeline?job=${job.job_id}` };
  }

  if (tool === "run_shortlisting" || tool === "undo_shortlisting") {
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return NEED_JOB;
    if (tool === "undo_shortlisting") {
      const r: any = await taApi.undoShortlist(job.job_id);
      qc.invalidateQueries({ queryKey: ["ta-pipeline", job.job_id] });
      return { summary: r?.reverted > 0 ? `Sent ${r.reverted} back to the Longlist for ${job.job_title}.` : `Nothing to undo for ${job.job_title}.`, navigate: `/pipeline?job=${job.job_id}` };
    }
    const r: any = await taApi.runShortlist(job.job_id);
    qc.invalidateQueries({ queryKey: ["ta-pipeline", job.job_id] });
    const summary = r?.shortlisted > 0
      ? `Shortlisted the top ${Math.round(r.top_percent ?? 10)}%: ${r.shortlisted} of ${r.pool} moved to Shortlist for ${job.job_title}.`
      : r?.pool > 0 ? `The top slice is already shortlisted for ${job.job_title}.`
      : `No screened candidates on the Longlist for ${job.job_title} yet.`;
    return { summary, navigate: `/pipeline?job=${job.job_id}` };
  }

  if (tool === "move_top_percent") {
    const toStage = normStage(a.to_stage);
    if (!toStage) return { summary: "Which stage should I move them to?" };
    const percent = Math.max(1, Math.min(100, Number(a.percent) || 0));
    if (!percent) return { summary: "What percentage should I move?" };
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return NEED_JOB;
    const board: any = await getBoard(job.job_id, qc);
    const pool = (board.columns || [])
      .filter((c: any) => c.key !== "REJECTED" && c.key !== toStage)
      .flatMap((c: any) => c.candidates)
      .filter((c: any) => c.screening_score != null)
      .sort((x: any, y: any) => (y.screening_score || 0) - (x.screening_score || 0));
    if (!pool.length) return { summary: `No ranked candidates available to move for ${job.job_title}.`, navigate: `/pipeline?job=${job.job_id}` };
    const n = Math.max(1, Math.ceil(pool.length * (percent / 100)));
    const picked = pool.slice(0, n);
    await Promise.all(picked.map((c: any) => taApi.movePipelineStage(c.candidate_id, toStage)));
    qc.invalidateQueries({ queryKey: ["ta-pipeline", job.job_id] });
    return {
      summary: `Moved the top ${percent}% (${picked.length} candidate${picked.length > 1 ? "s" : ""}) to ${STAGE_LABEL[toStage]} for ${job.job_title}.`,
      navigate: `/pipeline?job=${job.job_id}`,
    };
  }

  if (tool === "move_candidate") {
    const toStage = normStage(a.to_stage);
    if (!toStage) return { summary: "Which stage should I move them to?" };
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return NEED_JOB;
    const board: any = await getBoard(job.job_id, qc);
    const all = (board.columns || []).flatMap((c: any) => c.candidates);
    const { cand, ambiguous } = findCandidate(all, a.candidate_name);
    if (ambiguous) return { summary: whichOne(ambiguous), navigate: `/pipeline?job=${job.job_id}` };
    if (!cand) return { summary: `I couldn't find ${a.candidate_name || "that candidate"} in ${job.job_title}.`, navigate: `/pipeline?job=${job.job_id}` };
    await taApi.movePipelineStage(cand.candidate_id, toStage);
    qc.invalidateQueries({ queryKey: ["ta-pipeline", job.job_id] });
    return { summary: `Moved ${cand.name} to ${STAGE_LABEL[toStage]} for ${job.job_title}.`, navigate: `/pipeline?job=${job.job_id}` };
  }

  if (tool === "move_candidates") {
    const toStage = normStage(a.to_stage);
    if (!toStage) return { summary: "Which stage should I move them to?" };
    const names: string[] = Array.isArray(a.candidate_names) ? a.candidate_names : [];
    if (!names.length) return { summary: "Which candidates should I move?" };
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return NEED_JOB;
    const board: any = await getBoard(job.job_id, qc);
    const all = (board.columns || []).flatMap((c: any) => c.candidates);
    const moved: string[] = [];
    const missing: string[] = [];
    const seen = new Set<string>();
    const unclear: string[] = [];
    for (const nm of names) {
      const { cand, ambiguous } = findCandidate(all, nm);
      if (cand && !seen.has(cand.candidate_id)) { seen.add(cand.candidate_id); moved.push(cand.name); await taApi.movePipelineStage(cand.candidate_id, toStage); }
      else if (ambiguous) unclear.push(`${nm} (${ambiguous.join(" or ")})`);
      else if (!cand) missing.push(nm);
    }
    qc.invalidateQueries({ queryKey: ["ta-pipeline", job.job_id] });
    const unsure = unclear.length ? ` I didn't move ${unclear.join(", ")}: say the full name.` : "";
    if (!moved.length) {
      return { summary: unclear.length ? unsure.trim() : `I couldn't find ${names.join(" or ")} in ${job.job_title}.`, navigate: `/pipeline?job=${job.job_id}` };
    }
    const list = moved.length === 1 ? moved[0] : `${moved.slice(0, -1).join(", ")} and ${moved[moved.length - 1]}`;
    const miss = (missing.length ? ` I couldn't find ${missing.join(" or ")}.` : "") + unsure;
    return { summary: `Moved ${list} to ${STAGE_LABEL[toStage]} for ${job.job_title}.${miss}`, navigate: `/pipeline?job=${job.job_id}` };
  }

  // ── Requisitions: the New Requisition page is a conversation, so Alex hands it
  //    the user's own words and speaks its replies (see onChatReply). ──────────
  if (tool === "create_requisition") {
    // Continue a conversation already under way; otherwise start a fresh one.
    if (!(onNewReqPage() && requisitionChatPhase() === "chat")) resetRequisitionChat();
    sendRequisitionChat(chatText(action));
    return { summary: "", awaitChat: true, navigate: onNewReqPage() ? undefined : "/talent-acquisition/new" };
  }

  if (tool === "requisition_chat" || tool === "fill_requisition" || tool === "submit_requisition"
      || (tool === "approve_requisition" && onNewReqPage())) {
    if (!onNewReqPage()) {
      if (tool === "submit_requisition") return { summary: "There's no requisition open. Tell me the role and I'll start one." };
      resetRequisitionChat();
      sendRequisitionChat(chatText(action));
      return { summary: "", awaitChat: true, navigate: "/talent-acquisition/new" };
    }
    // A bare "submit it" before the JD exists still has to reach the chat as words.
    sendRequisitionChat((action.transcript || "").trim() || (tool === "fill_requisition" ? chatText(action) : "approve"));
    return { summary: "", awaitChat: true };
  }

  if (tool === "approve_requisition") {
    const m = (typeof location !== "undefined" ? location.pathname : "").match(/\/talent-acquisition\/([^/?#]+)/);
    const rid = m?.[1];
    if (!rid || rid === "new") return { summary: "Open the requisition you want to approve first, then say approve." };
    await taApi.approveRequisition(rid);
    qc.invalidateQueries({ queryKey: ["ta-requisition", rid] });
    return { summary: "Approved the requisition and its JD. The Job Posting Agent is publishing the role.", navigate: `/talent-acquisition/${rid}` };
  }

  if (tool === "count_stage") {
    const stg = normStage(a.stage);
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return NEED_JOB;
    const board: any = await getBoard(job.job_id, qc);
    if (!stg) {
      const total = board.total ?? (board.columns || []).reduce((s: number, c: any) => s + c.candidates.length, 0);
      return { summary: `${job.job_title} has ${total} candidate${total === 1 ? "" : "s"} in the pipeline.` };
    }
    const col = (board.columns || []).find((c: any) => c.key === stg);
    const n = col ? col.candidates.length : 0;
    return { summary: `There ${n === 1 ? "is" : "are"} ${n} candidate${n === 1 ? "" : "s"} in ${STAGE_LABEL[stg] || stg} for ${job.job_title}.` };
  }

  if (tool === "pipeline_summary") {
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return NEED_JOB;
    const board: any = await getBoard(job.job_id, qc);
    const cols = (board.columns || []).filter((c: any) => c.key !== "REJECTED");
    const total = board.total ?? cols.reduce((s: number, c: any) => s + c.candidates.length, 0);
    const parts = cols.filter((c: any) => c.candidates.length > 0).map((c: any) => `${c.candidates.length} in ${STAGE_LABEL[c.key] || c.key}`);
    return { summary: `${job.job_title} has ${total} in the pipeline${parts.length ? `: ${parts.join(", ")}` : ""}.` };
  }

  if (tool === "open_candidate") {
    const postings = await getPostings(qc);
    const boards = await Promise.all(postings.map((p) => getBoard(p.job_id, qc).catch(() => null)));
    for (const b of boards as any[]) {
      if (!b) continue;
      const all = (b.columns || []).flatMap((c: any) => c.candidates);
      const { cand, ambiguous } = findCandidate(all, a.candidate_name);
      if (ambiguous) return { summary: whichOne(ambiguous) };
      if (cand) return { summary: `Opening ${cand.name}.`, navigate: `/candidates/${cand.candidate_id}` };
    }
    return { summary: `I couldn't find ${a.candidate_name || "that candidate"}.`, navigate: "/candidates" };
  }

  if (tool === "panel_status") {
    // Find the candidate — within a named role, else across every board.
    const job = a.job ? await resolveJob(a.job, ctx, qc) : null;
    const boards = job
      ? [await getBoard(job.job_id, qc).catch(() => null)]
      : await Promise.all((await getPostings(qc)).map((p) => getBoard(p.job_id, qc).catch(() => null)));
    let found: any = null;
    for (const b of boards as any[]) {
      if (!b) continue;
      const all = (b.columns || []).flatMap((c: any) => c.candidates);
      const { cand, ambiguous } = findCandidate(all, a.candidate_name);
      if (ambiguous) return { summary: whichOne(ambiguous) };
      if (cand) { found = cand; break; }
    }
    if (!found) {
      return { summary: `I couldn't find ${a.candidate_name || "that candidate"}${job ? ` in ${job.job_title}` : ""}.`, navigate: job ? `/pipeline?job=${job.job_id}` : "/candidates" };
    }
    const nav = `/candidates/${found.candidate_id}`;
    let full: any;
    try { full = await candidatesApi.get(found.candidate_id); }
    catch { return { summary: `I couldn't load ${found.name}'s record just now.`, navigate: nav }; }
    const p = full.panel_interview;
    if (!p) return { summary: `${found.name} hasn't reached the panel interview stage yet.`, navigate: nav };
    return { summary: panelStatusLine(found.name, p), navigate: nav };
  }

  if (tool === "publication_status") {
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return a.job ? { summary: `I couldn't find a role called ${a.job}.`, navigate: "/jobs" } : NEED_JOB;
    const nav = `/jobs/${job.job_id}`;
    let full: any;
    try { full = await jobsApi.get(job.job_id); }
    catch { return { summary: `I couldn't load the ${job.job_title} role just now.`, navigate: nav }; }
    return { summary: publicationStatusLine(job.job_title, full.publication), navigate: nav };
  }

  // answer / unknown → say it, and open the page the answer points to (the
  // product guide sets args.open) when this role may open it and it isn't open.
  const open = typeof a.open === "string" ? a.open : "";
  const here = typeof location !== "undefined" ? location.pathname : "";
  if (open.startsWith("/") && open !== here && pathAllowedForRole(open, getRole())) {
    return { summary: action.say || "Okay.", navigate: open };
  }
  return { summary: action.say || "Okay." };
}

/** A spoken answer about a candidate's MS Teams panel interview, led by the
 *  thing people ask about most: did the invitation actually go out? */
function panelStatusLine(name: string, p: any): string {
  if (!p.scheduled_at) {
    return `${name}'s panel interview is set up, but no time is booked yet, so no invitation has gone out. They'll get the invite once they pick a slot.`;
  }
  const when = p.when_label ? `${p.when_label} PKT` : null;
  const status = p.invite?.status;
  let lead: string;
  if (status === "failed") lead = `the Microsoft Teams invitation failed to send, so nothing has reached ${name} yet. The time is saved, so you can reschedule to try again`;
  else if (status === "partial") lead = `the Teams meeting was created, but the confirmation email to ${name} did not send`;
  else if (status === "simulated") lead = `no live invitation was sent, because the Microsoft integration is in simulation mode`;
  else lead = `the Microsoft Teams invitation was sent to ${name} and the panel`;
  let s = when
    ? `${name}'s panel interview is scheduled for ${when}, and ${lead}.`
    : `${name}'s panel interview is scheduled, and ${lead}.`;
  if (p.evaluated && p.overall_score != null) {
    const rec = p.recommendation ? `, recommendation ${String(p.recommendation).replace(/_/g, " ").toLowerCase()}` : "";
    s += ` It has been scored ${Math.round(p.overall_score)} out of 100${rec}.`;
  } else if (p.has_transcript) {
    s += ` The transcript is in, and the Interview Agent is scoring it now.`;
  }
  return s;
}

/** A spoken answer about whether a role is advertised, from the backend's honest
 *  publication status (never "published" for a draft, closed or failed role). */
function publicationStatusLine(title: string, pub: any): string {
  if (!pub) return `I don't have a publication status for ${title} yet.`;
  const byState: Record<string, string> = {
    published: `${title} is published and live on LinkedIn and the careers site.`,
    careers_only: `${title} is on the careers site, but held back from LinkedIn.`,
    failed: `${title} failed to publish, so it is not live. ${pub.detail || ""}`.trim(),
    paused: `${title} is paused, so it is not currently advertised.`,
    unpublished: `${title} is not published: it is closed and off LinkedIn and the careers site.`,
    draft: `${title} is still a draft and is not advertised yet. ${pub.detail || ""}`.trim(),
  };
  let s = byState[pub.state] || `${title}: ${pub.detail || pub.label || "status unknown"}.`;
  if (pub.live && pub.linkedin_last_crawl) s += ` LinkedIn last fetched the job feed ${agoShort(pub.linkedin_last_crawl)}.`;
  return s;
}

function agoShort(iso?: string): string {
  if (!iso) return "recently";
  const d = new Date(iso); if (isNaN(+d)) return "recently";
  const mins = Math.floor((Date.now() - +d) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** Swap what was heard for what it refers to (the real role title and the
 *  candidates' full names) before Alex asks "shall I?", so the question names
 *  exactly who will be moved: "Move Sara Khan…", not "Move sarah con…". */
export async function canonicalize(action: AlexAction, qc: QueryClient, ctx?: AlexCtx): Promise<AlexAction> {
  const tools = ["move_candidate", "move_candidates", "move_top_percent", "run_shortlisting", "undo_shortlisting"];
  if (!tools.includes(action.tool)) return action;
  try {
    const a = { ...(action.args || {}) };
    const job = await resolveJob(a.job, ctx, qc);
    if (!job) return action;
    a.job = job.job_title;
    if (action.tool === "move_candidate" || action.tool === "move_candidates") {
      const board: any = await getBoard(job.job_id, qc);
      const all = (board.columns || []).flatMap((c: any) => c.candidates);
      if (action.tool === "move_candidate") a.candidate_name = findCandidate(all, a.candidate_name).cand?.name || a.candidate_name;
      else a.candidate_names = (Array.isArray(a.candidate_names) ? a.candidate_names : []).map((nm: string) => findCandidate(all, nm).cand?.name || nm);
    }
    return { ...action, args: a };
  } catch { return action; }
}

/** A short spoken confirmation for actions that change data. Returns null for
 *  read-only actions (navigate / open / answer) that run without asking. */
export function confirmText(action: AlexAction): string | null {
  const a = action.args || {};
  const stg = (s?: string) => STAGE_LABEL[normStage(s) || ""] || s || "that stage";
  switch (action.tool) {
    case "move_top_percent": return `Move the top ${a.percent}% to ${stg(a.to_stage)}${a.job ? ` for ${a.job}` : ""}?`;
    case "move_candidate": return `Move ${a.candidate_name || "them"} to ${stg(a.to_stage)}${a.job ? ` for ${a.job}` : ""}?`;
    case "move_candidates": {
      const ns: string[] = Array.isArray(a.candidate_names) ? a.candidate_names : [];
      const list = ns.length <= 1 ? (ns[0] || "them") : `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;
      return `Move ${list} to ${stg(a.to_stage)}${a.job ? ` for ${a.job}` : ""}?`;
    }
    case "run_shortlisting": return `Run the shortlisting agent${a.job ? ` for ${a.job}` : ""}?`;
    case "undo_shortlisting": return `Undo the shortlist${a.job ? ` for ${a.job}` : ""}?`;
    case "approve_requisition":
    case "submit_requisition":
    case "requisition_chat":
    case "fill_requisition": {
      // In the requisition chat only the final "approve" publishes anything;
      // every other turn is just conversation and runs straight away.
      if (onNewReqPage()) {
        const words = (action.transcript || "").trim() || (action.tool === "fill_requisition" ? "" : "approve");
        return requisitionChatPhase() === "review" && APPROVE_RE.test(words)
          ? "Approve this requisition and publish the role?" : null;
      }
      return action.tool === "approve_requisition" ? "Approve this requisition and its JD, and publish the role?" : null;
    }
    default: return null;
  }
}
export const isMutating = (action: AlexAction) => confirmText(action) !== null;

// Words that make a sentence more than "take me somewhere": "open a requisition
// for X" must create one, "show me the shortlist for X" must count, so these go
// to the interpreter instead of the navigation shortcut.
const NOT_JUST_NAV = /\b(create|raise|make|new|add|hire|hiring|replace|replacement|backfill|move|run|shortlist(ing)?|undo|approve|submit|reject|how many|count|summary|for|with|in the)\b/;

/** Zero-latency client parse for the most latency-sensitive command: navigation. */
export function quickParse(transcript: string): AlexAction | null {
  const s = transcript.toLowerCase();
  if (NOT_JUST_NAV.test(s)) return null;
  const pages: [string, string][] = [
    // more specific names first ("teams interview" before "interviews")
    ["teams interview", "teams-interviews"], ["talent pool", "talent-pool"], ["opportunit", "opportunities"],
    ["crm", "crm"], ["referral", "referral"], ["resignation", "resignation"], ["automation", "automation"],
    ["organization", "organization"], ["organisation", "organization"], ["settings", "settings"],
    ["admin console", "admin-console"], ["moxiv", "interviews"],
    ["dashboard", "dashboard"], ["pipeline", "pipeline"], ["talent acquisition", "talent-acquisition"],
    ["logs", "logs"], ["log", "logs"], ["activity", "logs"],
    ["requisition", "talent-acquisition"], ["marketplace", "marketplace"], ["candidates", "candidates"],
    ["interviews", "interviews"], ["jobs", "jobs"], ["culture", "culture-quotient"],
    ["analytics", "analytics"], ["agents", "agents"],
  ];
  if (/\b(go to|open|show|take me to|navigate to|switch to)\b/.test(s)) {
    for (const [kw, to] of pages) if (s.includes(kw)) return { tool: "navigate", args: { to } };
  }
  return null;
}
