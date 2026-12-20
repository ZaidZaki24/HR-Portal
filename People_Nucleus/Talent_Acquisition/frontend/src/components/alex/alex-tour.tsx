"use client";

/**
 * Guided product tour, led by the animated Alex star mascot.
 *
 * Two phases:
 *  - "intro": a cinematic entrance, the big star zooms in and introduces himself.
 *  - "steps": a PRACTICAL, teacher-led walkthrough. On each step Alex not only
 *    explains a feature but actually performs it live (fills and submits a
 *    requisition, approves it, runs the shortlisting agent, opens a candidate and
 *    flips through the AI reports), narrating as he goes. Every live action is
 *    best-effort and wrapped so a hiccup never breaks the tour.
 *
 * Auto-starts right after the boot splash (every login). Panel stays fully on
 * screen at any step count.
 */

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { X, ArrowRight, ArrowLeft, Sparkles, Loader2, Check, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { alexApi, taApi, marketplaceApi, getSession } from "@/lib/api";
import { readSpokenReplies, writeSpokenReplies, SPOKEN_REPLIES_EVENT } from "./spoken-replies";
import { sendRequisitionChat, resetRequisitionChat, onRequisitionCreated, showRequisitionReview } from "./alex-form-bus";
import { openCandidate, setCandidateTab, moveCandidate } from "./alex-pipeline-bus";
import { AlexMascot } from "./alex-mascot";
import { cn } from "@/lib/utils";

// Seeded demo anchors the walkthrough drives.
const DEMO_JOB = "job_519b6e9b63334dfd8b6ccfc7"; // Senior Data Scientist (seeded + candidate-visible)
const DEMO_CANDIDATE = "demo_sds_17";             // a strong, fully-scored candidate
const DEMO_EMPLOYEE = "emp_seed_bilal";           // an internal employee (Data Scientist)
const DEMO_INTERVIEW = "intv_demo_sds_17";        // a completed AI interview (seeded report + transcript)

// The AI takes ~20s to draft a JD. So we create the demo requisition in the
// background the moment the tour starts, and by the time the walkthrough reaches
// the JD step the description is already written and ready to show.
let demoReqPromise: Promise<any> | null = null;
// Pre-warm the Zaid replacement requisition in the background at tour start, so its
// JD is already drafted by the time the chat section arrives — the tour then shows
// it instantly instead of waiting ~20s for a live draft. Reused for the
// internal-matches + approve steps too.
function startDemoReq() {
  demoReqPromise = taApi.createRequisition({
    hiring_type: "backfill", reason_for_hiring: "Replacement", replacement_details: "Zaid Ahmed",
    job_title: "Senior Backend Engineer", department: "Engineering",
    division: "Software & Data Analytics", location: "Islamabad", grade: "L3", headcount: 1,
    hiring_manager: "Mustafa Khan", requisition_owner: "Nadia Ali", worktype: "Full-time",
    jobs_to_be_done: "Own and scale JazzWorld's core payment APIs, lead reliability for the billing service, and mentor two engineers on backend best practices.",
    approvers: [],
  }).then((r: any) => {
    if (r?.requisition_id) { resolved.demoReqId = r.requisition_id; resolved.chatReq = r.requisition_id; resolved.replReq = r; }
    return r;
  }).catch(() => null);
}
function ensureDemoReq() {
  if (!demoReqPromise) startDemoReq();
  return demoReqPromise!;
}

// The walkthrough prefers the seeded demo records, but falls back to whatever
// real postings/candidates/employees exist (so it works on deployed too, not
// just the local seed). Resolved once when the tour begins.
const resolved = {
  job: DEMO_JOB, candidate: DEMO_CANDIDATE, employee: DEMO_EMPLOYEE,
  req: null as string | null,       // a real posted requisition (internal-first / approve / LinkedIn steps)
  pulled: null as any,              // a real employee's record, shown in the replacement pull-card
  competencies: null as any,        // that role's competencies, from the skills framework
  moxivCandidate: null as string | null, // a real candidate WITH a scored Moxiv report
  cqCandidate: null as string | null,    // a real candidate WITH a Culture Quotient result
  chatReq: null as string | null,   // requisition opened for the internal/approve steps
  demoReqId: null as string | null, // pre-warmed fallback requisition id
  replReq: null as any,             // the pre-warmed replacement requisition (with JD)
};

// A fully synthetic job description for the read-only requisition walkthrough:
// Alex SHOWS the drafted JD (rendered straight from this object by the chat's JD
// card) without creating anything. Nothing here is written to the system.
const SAMPLE_JD = {
  title: "Senior Backend Engineer", grade: "L3", location: "Islamabad", company: "JazzWorld",
  tagline: "Own the payment APIs that move millions of transactions a day.",
  intro: [
    "We're hiring a Senior Backend Engineer to own and scale JazzWorld's core payment APIs and lead reliability for the billing service.",
    "You'll work at the heart of Pakistan's largest digital-services platform, where the systems you build run at national scale.",
  ],
  what_you_own: [
    "The core payment and billing APIs end to end: design, delivery and reliability.",
    "The service-level objectives for billing, and the on-call that protects them.",
    "Mentoring two engineers on backend best practices and code quality.",
  ],
  success_looks_like: [
    "Payment APIs that stay fast and correct as transaction volume grows.",
    "Fewer incidents, faster recovery, and clear runbooks for the team.",
    "Two engineers visibly levelling up under your guidance.",
  ],
  strong_fit_if: [
    "You've built and scaled production APIs in Python or a similar stack.",
    "You care about reliability, observability and clean service design.",
    "You've mentored engineers and raised the bar around you.",
  ],
  why_jazz:
    "JazzWorld is building Pakistan's next-generation digital services platform: connectivity, fintech and entertainment for millions. Here, the systems you build reach the whole country, and you grow as fast as the problems you take on.",
};

// Read-only "drag": fly a clone of a candidate card into the next column and then
// float it back — purely visual, it moves NOTHING (unlike dragDemoAct, which
// commits the move). Used in the live, no-writes tour.
async function dragGhostReadOnly() {
  const cols = Array.from(document.querySelectorAll("[data-col]")) as HTMLElement[];
  let srcCol: HTMLElement | null = null, src: HTMLElement | null = null;
  for (const col of cols) {
    const card = col.querySelector("[data-cid]") as HTMLElement | null;
    if (card) { srcCol = col; src = card; break; }
  }
  if (!src || !srcCol) return;
  const col = cols[cols.indexOf(srcCol) + 1] || srcCol;
  const s = src.getBoundingClientRect();
  const c = col.getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.style.cssText =
    `position:fixed;left:${s.left}px;top:${s.top}px;width:${s.width}px;z-index:210;` +
    `pointer-events:none;transition:left .9s cubic-bezier(.22,1,.36,1),top .9s cubic-bezier(.22,1,.36,1),transform .9s,opacity .5s;` +
    `transform:rotate(-4deg) scale(1.03);filter:drop-shadow(0 22px 40px rgba(16,24,40,.28));`;
  ghost.innerHTML = src.innerHTML;
  document.body.appendChild(ghost);
  await sleep(60);
  ghost.style.left = `${c.left + 8}px`; ghost.style.top = `${c.top + 10}px`;
  ghost.style.transform = "rotate(0deg) scale(1)";
  await sleep(1150);
  ghost.style.left = `${s.left}px`; ghost.style.top = `${s.top}px`; ghost.style.opacity = "0";
  await sleep(520);
  try { ghost.remove(); } catch { /* */ }
}

// Zaid's record, shown in the chat's "pulled from records" card during the tour.
const ZAID_PULLED = {
  name: "Zaid Ahmed", current_title: "Senior Backend Engineer", department: "Engineering",
  division: "Software & Data Analytics", grade: "L3", location: "Islamabad",
  manager: "Mustafa Khan", worktype: "Full-time",
  jobs_to_be_done: "Own and scale JazzWorld's core payment APIs, lead reliability for the billing service, and mentor two engineers on backend best practices.",
};
async function resolveDemoTargets() {
  resolved.job = DEMO_JOB; resolved.candidate = DEMO_CANDIDATE; resolved.employee = DEMO_EMPLOYEE;
  try {
    const posts: any[] = (await taApi.listPostings()).postings || [];
    if (posts.length) {
      const n = (p: any) => p.applicant_count ?? 0;
      const demo = posts.find((p) => p.job_id === DEMO_JOB && n(p) > 0);
      const top = [...posts].sort((a, b) => n(b) - n(a))[0];
      resolved.job = (demo || top || posts[0]).job_id;
    }
  } catch { /* keep default */ }
  try {
    const board: any = await taApi.jobPipeline(resolved.job);
    const all: any[] = (board?.columns || []).flatMap((c: any) => c.candidates || []);
    const pick = all.find((c) => c.candidate_id === DEMO_CANDIDATE)
      || all.find((c) => c.screening_score != null) || all[0];
    if (pick?.candidate_id) resolved.candidate = pick.candidate_id;
    // Stage order tells us who already has which result: a candidate at or past
    // Culture Quotient finished Moxiv; one at or past the Panel finished CQ. These
    // are real Nucleus candidate ids, so their card tabs show a genuine report.
    const ORDER = ["APPLIED", "LONGLIST", "SHORTLIST", "INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2", "OFFER", "HIRED"];
    const at = (c: any) => ORDER.indexOf(String(c.stage || "").toUpperCase());
    const moxiv = all.filter((c) => at(c) >= ORDER.indexOf("CULTURE_QUOTIENT"))[0]
      || all.filter((c) => String(c.stage || "").toUpperCase() === "INTERVIEW_1")[0];
    if (moxiv?.candidate_id) resolved.moxivCandidate = moxiv.candidate_id;
    const cq = all.filter((c) => at(c) >= ORDER.indexOf("INTERVIEW_2"))[0]
      || all.filter((c) => String(c.stage || "").toUpperCase() === "CULTURE_QUOTIENT")[0];
    if (cq?.candidate_id) resolved.cqCandidate = cq.candidate_id;
  } catch { /* keep default */ }
  try {
    // Most reliable: candidates whose assessment is actually COMPLETED (real
    // Nucleus ids), so the report tabs show a genuine result, not an invite form.
    const cands: any[] = await taApi.allCandidates();
    const moxivDone = (c: any) => String(c.moxiv_status || "").toUpperCase() === "COMPLETED" || c.moxiv_score != null;
    const cqDone = (c: any) => String(c.cq_status || "").toUpperCase() === "COMPLETED" || !!c.cq_report || c.cq_score != null;
    const both = cands.find((c) => c.candidate_id && moxivDone(c) && cqDone(c));
    const m = both || cands.find((c) => c.candidate_id && moxivDone(c));
    const q = both || cands.find((c) => c.candidate_id && cqDone(c));
    if (m) resolved.moxivCandidate = m.candidate_id;
    if (q) resolved.cqCandidate = q.candidate_id;
  } catch { /* keep the board / admin picks */ }
  try {
    // A REAL employee, for the replacement pull-card + their role's competencies.
    const emps: any[] = (await marketplaceApi.employees()).employees || [];
    if (emps.length) {
      // Prefer the people the demo is built around (they have rich, relevant
      // roles), then anyone with skills on record, then anyone at all.
      const named = emps.find((x) => /zaid\s*bin\s*zaki|abduhu\s*khan/i.test(String(x.name || "")));
      const e = named
        || emps.find((x) => (x.skills?.length || x.inferred_skills?.length) && x.current_title)
        || emps.find((x) => x.current_title) || emps[0];
      resolved.employee = e.employee_id || resolved.employee;
      resolved.pulled = {
        name: e.name, current_title: e.current_title, department: e.department,
        division: e.division, grade: e.level || e.grade, location: e.location,
        manager: e.manager, worktype: "Full-time",
      };
      const roleHdr = { title: e.current_title, grade: e.level || e.grade, division: e.division, job_family: e.department };
      // Real competencies WITH levels + definitions, exactly as the requisition
      // chat pulls them from the skills taxonomy for this person's role.
      try {
        const rc: any = await taApi.roleCompetencies(e.current_title || "", e.level || e.grade || "", e.division || e.department || "");
        if (rc?.competencies?.length) resolved.competencies = { role: roleHdr, source: "taxonomy", items: rc.competencies };
      } catch { /* fall through to skill-name list */ }
      if (!resolved.competencies) {
        const sk: string[] = (e.skills?.length ? e.skills : e.inferred_skills) || [];
        if (sk.length) resolved.competencies = { role: roleHdr, source: "taxonomy", items: sk.slice(0, 8).map((s) => ({ skill: s })) };
      }
    }
  } catch { /* keep default */ }
  try {
    // A real posted requisition, for the internal-first / posting / LinkedIn steps.
    const reqs: any[] = (await taApi.listRequisitions()).requisitions || [];
    const posted = reqs.find((r) => String(r.status || "").toUpperCase() === "POSTED" && r.job_id)
      || reqs.find((r) => r.job_id) || reqs[0];
    if (posted?.requisition_id) resolved.req = posted.requisition_id;
  } catch { /* keep default */ }
  if (!resolved.moxivCandidate) try {
    // Fallback: any scored Moxiv interview across all jobs.
    const ivs: any[] = (await taApi.moxivAdmin.list()).interviews || [];
    const done = ivs.find((i) => i.candidate_id && (i.score != null || i.overall_score != null
      || /scored|complete|evaluat|done|finish/i.test(String(i.status || i.state || ""))));
    const any = done || ivs.find((i) => i.candidate_id);
    if (any?.candidate_id) resolved.moxivCandidate = any.candidate_id;
  } catch { /* keep default */ }
  try {
    // Prefer a candidate who actually has a Culture Quotient RESULT (so the tab
    // shows a report, not the schedule form) over the board's in-stage pick.
    const r: any = await taApi.cqAdmin.candidates();
    const cqs: any[] = r.candidates || r || [];
    const done = cqs.find((c) => (c.candidate_id || c.id) && (c.score != null || c.overall != null
      || c.result || c.report || /scored|complete|done|returned|ready|approved/i.test(String(c.status || ""))));
    if (done) resolved.cqCandidate = done.candidate_id || done.id;
    else if (!resolved.cqCandidate && cqs[0]) resolved.cqCandidate = cqs[0].candidate_id || cqs[0].id;
  } catch { /* keep default */ }
  resolved.moxivCandidate = resolved.moxivCandidate || resolved.candidate;
  resolved.cqCandidate = resolved.cqCandidate || resolved.candidate;
}

// The requisition page for the walkthrough: a real posted one, or the TA list as
// a safe fallback (its content still spotlights fine).
function reqRoute() {
  return resolved.req ? `/talent-acquisition/${resolved.req}` : "/talent-acquisition";
}

type Phase = "idle" | "intro" | "steps";

type Step = {
  route?: string;
  routeFn?: () => string;      // dynamic route (resolved demo targets)
  iframeFn?: () => string;     // dynamic iframe src
  selector?: string;
  click?: string;              // click this first (preference-ordered, comma separated)
  fireTab?: string;            // switch a Radix tab (needs mousedown, not click)
  act?: (ctx: ActCtx) => void | Promise<void>; // a live action Alex performs on this step
  iframe?: string;             // show a page (e.g. the candidate's view) in a frame
  side?: "candidate" | "admin"; // badge on the card
  slow?: boolean;              // this step waits on a slow live action (e.g. JD draft)
  title: string;
  text: string;
  spoken?: string;             // voice line (defaults to text)
  writes?: boolean;            // this step creates, approves, posts or moves real data
};

// The live system: the tour only shows, it never creates, approves, publishes,
// shortlists or moves anything (it used to raise and publish a sample
// requisition and move a real candidate). A demo environment can switch the
// full scripted walkthrough back on with NEXT_PUBLIC_TOUR_DEMO_WRITES=true.
const DEMO_WRITES = process.env.NEXT_PUBLIC_TOUR_DEMO_WRITES === "true";

// Overview steps reveal a whole feature page; app-shell wraps every page in
// `main > div`, so that one selector spotlights any feature's content.
const PAGE = "main > div";

// Cache TTS audio by text, so a line is fetched at most once (instant on Back)
// and the next step's audio can be warmed while the current one is still
// playing — this removes the fetch delay between the spotlight and the voice.
const ttsCache = new Map<string, Promise<Blob | null>>();
function fetchTts(text?: string): Promise<Blob | null> {
  const key = (text || "").trim();
  if (!key) return Promise.resolve(null);
  let p = ttsCache.get(key);
  if (!p) { p = alexApi.tts(key).catch(() => null); ttsCache.set(key, p); }
  return p;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(sel: string, tries = 30, gap = 180): Promise<HTMLElement | null> {
  for (let i = 0; i < tries; i++) {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (el) return el;
    await sleep(gap);
  }
  return null;
}
async function clickWhenReady(sel: string, tries = 30): Promise<boolean> {
  for (const one of sel.split(",")) {
    const el = await waitFor(one.trim(), Math.ceil(tries / sel.split(",").length));
    if (el) { el.click(); return true; }
  }
  return false;
}
function pressEscape() {
  try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); } catch { /* */ }
}

// Live "drag": fly a clone of a candidate card from its column into the next one,
// then commit the real move so the board updates. Data-agnostic (works on any
// board): takes the first card of the first populated column and moves it on.
async function dragDemoAct() {
  const cols = Array.from(document.querySelectorAll("[data-col]")) as HTMLElement[];
  let srcCol: HTMLElement | null = null, src: HTMLElement | null = null;
  for (const col of cols) {
    const card = col.querySelector("[data-cid]") as HTMLElement | null;
    if (card) { srcCol = col; src = card; break; }
  }
  if (!src || !srcCol) return;
  const cid = src.getAttribute("data-cid") || "";
  const col = cols[cols.indexOf(srcCol) + 1] || srcCol; // next stage column
  const toStage = col.getAttribute("data-col") || "LONGLIST";
  const s = src.getBoundingClientRect();
  const c = col.getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.style.cssText =
    `position:fixed;left:${s.left}px;top:${s.top}px;width:${s.width}px;z-index:210;` +
    `pointer-events:none;transition:left .95s cubic-bezier(.22,1,.36,1),top .95s cubic-bezier(.22,1,.36,1),transform .95s;` +
    `transform:rotate(-4deg) scale(1.03);filter:drop-shadow(0 22px 40px rgba(16,24,40,.28));`;
  ghost.innerHTML = src.innerHTML;
  document.body.appendChild(ghost);
  await sleep(60);
  ghost.style.left = `${c.left + 8}px`;
  ghost.style.top = `${c.top + 10}px`;
  ghost.style.transform = "rotate(0deg) scale(1)";
  await sleep(1000);
  moveCandidate(cid, toStage);
  await sleep(80);
  try { ghost.remove(); } catch { /* */ }
}

type ActCtx = {
  qc: ReturnType<typeof useQueryClient>;
  note: (s: string | null) => void;
  router: ReturnType<typeof useRouter>;
};

const HR_INTRO = {
  title: "Hi, I'm Alex!",
  text: "I'm your personal guide to Nucleus, JazzWorld's AI HR Platform. Sit back. I'll actually run the whole thing for you, right here, and explain every step as we go. Shall we?",
  spoken:
    "Hi there! I'm Alex, your personal guide. Welcome to Nucleus, JazzWorld's A.I. H.R. platform. Sit back, because I'm going to run the whole thing for you, right here, and explain every step as we go. Ready? Let's go!",
};

// Fallback competencies, so the requisition chat's competencies card always shows
// even when a resolved employee has no skills on record.
const SAMPLE_COMPETENCIES = {
  role: { title: "the role", grade: "", division: "JazzWorld", job_family: "" },
  source: "taxonomy",
  items: [
    { skill: "Domain expertise" }, { skill: "Problem solving" },
    { skill: "Stakeholder management" }, { skill: "Delivery & ownership" },
  ],
};

// Build a coherent drafted JD from the real person being replaced, so the title
// and the description match the record Alex just pulled. Nothing is written.
function draftJdFor(p: any, comps: any) {
  const title = p?.current_title || "the role";
  const skills: string[] = (comps?.items || []).map((i: any) => i.skill).filter(Boolean);
  return {
    title: p?.current_title, grade: p?.grade, location: p?.location, company: "JazzWorld",
    tagline: `A pivotal ${title} role at the heart of ${p?.division || "JazzWorld"}.`,
    intro: [
      `We're hiring a ${title} to strengthen ${p?.department || p?.division || "the team"} at JazzWorld, where your work reaches customers at national scale.`,
      `You'll take on the mandate of a valued team member who is moving on, and make it your own.`,
    ],
    what_you_own: skills.length
      ? skills.slice(0, 5).map((s) => `${s}: set the standard and lift the team's capability.`)
      : ["The team's core deliverables, owned end to end."],
    success_looks_like: [
      "Clear, measurable impact within your first two quarters.",
      "A team that is stronger and more capable for your being here.",
    ],
    strong_fit_if: skills.length
      ? [`You're strong across ${skills.slice(0, 3).join(", ")}.`, "You raise the bar for the people around you."]
      : ["You bring deep expertise and lift the team around you."],
    why_jazz: SAMPLE_JD.why_jazz,
  };
}

const HR_STEPS: Step[] = [
  // ── Dashboard: one holistic look ─────────────────────────────────────────────
  { route: "/dashboard", selector: '[data-tour="dashboard-kpis"]', side: "admin",
    title: "Your command center",
    text: "Your whole hiring operation on one screen, from live data. Up top: open requisitions, people to hire, live jobs, applicants, hires and average days to hire. The Year and Division filters re-slice everything, and the charts below show your funnel, open roles by division and grade, and where candidates come from. Tap the little “i” on any card to see what a number means.",
    spoken: "Welcome to your command center, your whole hiring operation on one screen, all from live data. Up top: open requisitions, people to hire, live jobs, applicants, hires, and your average days to hire. The year and division filters re-slice everything at once, and the charts below show your funnel, your open roles by division and grade, and where your candidates come from. One place for the whole picture." },
  { route: "/dashboard", selector: '[data-tour="dash-breakdown"]', side: "admin",
    title: "The funnel and the trends",
    text: "Where every applicant sits right now, stage by stage, your open roles by division, grade and vacancy type, and month-by-month applications, hires and days to hire. Now let me show you how a hire actually happens.",
    spoken: "Here you can see where every applicant is right now, stage by stage, your open roles by division and grade, and your trends month by month. Now, let me show you how a hire actually happens, from start to finish." },

  // ── Requisition: the full raise-a-role chat with Alex (read-only) ────────────
  { route: "/talent-acquisition", selector: PAGE, side: "admin",
    title: "Where every hire begins",
    text: "Raise a role and the agents take over: drafting, checking your own people, approving and posting. Two ways in: new headcount, or replacing someone who left. Let me walk you through a replacement, the way you'd actually do it.",
    spoken: "Every hire begins here. You raise a role, and the agents do the rest. There are two ways in: open new headcount, or replace someone who left. Let me walk you through a replacement, exactly the way you would do it." },
  { route: "/talent-acquisition/new", selector: PAGE, side: "admin",
    title: "Just talk to Alex",
    text: "No forms. For new headcount you describe the role in plain English and the Requisition Agent asks only for what's missing, offering clickable options for fixed fields like division and grade. For a replacement, you simply name the person. Watch.",
    spoken: "There are no forms here. For new headcount, you just describe the role in plain English, and the Requisition Agent asks only for what it still needs, offering clickable options for the fixed fields. For a replacement, you simply name the person. Watch." },
  { route: "/talent-acquisition/new", selector: '[data-tour="chat-pulled"]', side: "admin",
    act: async () => {
      await sleep(800); resetRequisitionChat(); await sleep(400);
      const p = resolved.pulled || ZAID_PULLED;
      const comps = resolved.competencies || SAMPLE_COMPETENCIES;
      const first = String(p.name || "this person").split(" ")[0];
      const bits = [p.current_title, p.grade, p.division].filter(Boolean).join(", ");
      showRequisitionReview({
        userText: `Raise a replacement hire for ${p.name || "our colleague"}`,
        sayText: `Perfect. I've pulled ${first}'s record: ${bits}${p.location ? `, in ${p.location}` : ""}${p.manager ? `, reporting to ${p.manager}` : ""}. Everything's filled in for you.`,
        pulled: p, competencies: comps, req: { jd: draftJdFor(p, comps) },
      });
      await sleep(400);
    },
    title: "It pulls the real record",
    text: "You only name the person. The Requisition Agent instantly pulls their real role, grade, division, location and manager from your HR records. You retype nothing.",
    spoken: "You only name the person. And instantly, the agent pulls their real record from your H.R. system. Their role, grade, division, location, and who they reported to. You retype nothing." },
  { route: "/talent-acquisition/new", selector: '[data-tour="chat-competencies"]', side: "admin",
    title: "And the role's competencies",
    text: "Next it pulls the competencies that role maps to, straight from the JazzWorld skills framework, so the job is defined by the real skills it needs, not guesswork.",
    spoken: "Next, it pulls the competencies that role maps to, straight from the JazzWorld skills framework. So the job is defined by the real skills it actually needs, not by guesswork." },
  { route: "/talent-acquisition/new", selector: '[data-tour="chat-jd"]', side: "admin",
    title: "It drafts the job description",
    text: "From the record and those competencies, the agent writes the whole job description. You can tweak it just by talking (say, “make it more senior”), or say “approve” to route it for sign-off.",
    spoken: "From the record and those competencies, the agent drafts the entire job description. And you can refine it just by talking. Say, make it more senior, and it rewrites it. Or say approve, and it routes it for sign-off." },
  { routeFn: reqRoute, click: '[data-tour="req-internal"]', selector: '[role="dialog"]', side: "admin",
    title: "It checks your own people first",
    text: "Before posting anywhere, the Marketplace Agent scans your real employees and shows the ones who fit this role, ranked by a skills match built from their current role. These are your actual internal candidates, surfaced first.",
    spoken: "And here is something special. Before posting anywhere outside, the agent scans your own employees and shows the ones who fit, ranked by a real skills match. These are your actual internal candidates, surfaced before you ever hire outside." },
  { routeFn: reqRoute, act: async () => { pressEscape(); await sleep(450); },
    selector: '[data-tour="req-actions"]', side: "admin",
    title: "Approve, post, and LinkedIn",
    text: "Approve and the Posting Agent publishes the role automatically, no job boards to log into. It flows into your LinkedIn feed too, and this row is where you pull a role off LinkedIn or add it back, so you control where it's advertised.",
    spoken: "Once approved, the Posting Agent publishes the role automatically. No job boards to log into. It also flows into your LinkedIn feed, and right here you can pull a role off LinkedIn or add it back. You decide exactly where it's advertised." },
  { iframeFn: () => `/apply/${resolved.job}`, side: "candidate",
    title: "What a candidate sees",
    text: "The live posting a candidate lands on: the AI-written description and an Apply button. A profile, a résumé, and they're in.",
    spoken: "And this is the exact page a candidate lands on. The A.I. written description, and an apply button. A profile, a résumé, and they're in." },

  // ── Pipeline: the agents do the work, humans can step in ─────────────────────
  { routeFn: () => `/pipeline?job=${resolved.job}`, selector: '[data-tour="pipeline-board"]', side: "admin",
    title: "Your pipeline runs itself",
    text: "Applicants flow left to right through Applied, Longlist, Shortlist, Moxiv (the AI interview), Culture Quotient and the Panel Interview, ending in Offer or Not selected. An agent owns each stage: it reads profiles, scores assessments, and moves people on by their results. No human is required, but you can step in and move anyone yourself at any time.",
    spoken: "This is your pipeline, and it runs itself. Applicants flow left to right, through Applied, Longlist, Shortlist, then Moxiv, our A.I. interview, then Culture Quotient, then the human Panel Interview, ending in an offer, or not selected. An agent owns every stage. It reads profiles, scores assessments, and moves people on by their results. No human is required at all, but you can step in and move anyone yourself, any time." },
  { selector: '[data-col="APPLIED"]', side: "admin",
    title: "Applied: the Screening Agent",
    text: "Every new applicant is read by the Screening Agent. It turns the résumé into a structured ATS profile, scores fit against the role out of 100, and moves those above the bar to Longlist automatically. No résumé goes unread, and you can override any call.",
    spoken: "Every applicant in Applied is read by the Screening Agent. It turns each résumé into a structured profile, scores their fit against the role out of a hundred, and moves those who clear the bar into the Longlist, automatically. Not one résumé goes unread, and you can override any decision it makes." },
  { selector: '[data-col="LONGLIST"]', side: "admin",
    title: "Longlist: a clean, qualified pool",
    text: "The agent has set clear mismatches aside and left you a pool of genuinely qualified people to review, or you can just let it carry on to shortlisting.",
    spoken: "The Longlist is your pool of genuinely qualified people. The agent has already set the clear mismatches aside, so you review a clean list, or simply let it carry on to shortlisting." },
  { selector: '[data-tour="pipeline-board"]', act: dragGhostReadOnly, side: "admin",
    title: "You're always in control",
    text: "Whenever you want to decide for yourself, just drag a candidate's card into the next stage. The agents and your judgement work side by side.",
    spoken: "And whenever you want to decide for yourself, just drag a candidate's card into the next stage. The agents and your own judgement work side by side." },
  { selector: '[data-tour="run-shortlisting"]', side: "admin",
    title: "The Shortlisting Agent",
    text: "One click and the Shortlisting Agent scores every applicant, promotes the top performers (about the top 15%) from Longlist to Shortlist, sets clear mismatches aside, and books each advanced candidate's first assessment. Hours of screening, in a click.",
    spoken: "One click, and the Shortlisting Agent scores every applicant, promotes the top performers, roughly the top fifteen percent, into the shortlist, sets the mismatches aside, and books the first assessment for everyone it advances. Hours of screening, in a single click." },
  { selector: '[data-col="INTERVIEW_1"]', side: "admin",
    title: "Moxiv: the AI interview",
    text: "Reaching this stage auto-schedules Moxiv, our AI interviewer, and the invite goes out by email and SMS. The candidate sits it on their own time; the Interview Agent scores it and moves them on by the result.",
    spoken: "When a candidate reaches Moxiv, our A.I. interview is scheduled automatically, and the invite goes out instantly, by email and by S.M.S. The candidate sits it on their own time, and the Interview Agent scores every answer, then moves them on by the result." },
  { selector: '[data-col="CULTURE_QUOTIENT"]', side: "admin",
    title: "Culture Quotient",
    text: "The Culture Agent sends a short values-based assessment, again auto-scheduled with an email and SMS invite, and returns a culture-fit profile. Skills open the door; this shows whether they'll thrive here.",
    spoken: "Next, Culture Quotient. The Culture Agent sends a short, values-based assessment, auto-scheduled with an email and S.M.S. invite, and returns a culture-fit profile. Skills open the door, but this shows whether they will truly thrive here." },
  { selector: '[data-col="INTERVIEW_2"]', side: "admin",
    title: "Panel Interview",
    text: "For the final round the candidate gets a link to pick a slot from the panel's real availability. A Microsoft Teams meeting is booked, and the Interview Agent scores the recorded conversation from its transcript. Every stage runs on its own, with you free to step in.",
    spoken: "And the Panel Interview, the human round. The candidate picks a time from the panel's real availability, a Microsoft Teams meeting is booked automatically, and afterwards the Interview Agent scores the whole conversation from its transcript. Every stage runs on its own, and you are always free to step in." },

  // ── Candidate card: real profile and real results ────────────────────────────
  { routeFn: () => `/candidates/${resolved.moxivCandidate}?tab=screening`, selector: PAGE, side: "admin",
    title: "Inside a candidate: the ATS profile",
    text: "Open any candidate for their full dossier. This is the Screening Agent's ATS profile: a fit score out of 100, skills matched and missing, every requirement scored, with a clear recommendation. Explainable, never a black box.",
    spoken: "Open any candidate and you get their full dossier. This is the Screening Agent's A.T.S. profile. A fit score out of a hundred, the skills matched and missing, every requirement scored, and a clear recommendation. Fully explainable, never a black box." },
  { routeFn: () => `/candidates/${resolved.moxivCandidate}?tab=ai-interview`, selector: PAGE, side: "admin",
    title: "The Moxiv interview result",
    text: "The Interview Agent's full report from the AI interview: one overall score and a hire recommendation, the competencies and behaviour scored with the agent's reasoning, an integrity check, and the complete transcript. This is a real, scored interview.",
    spoken: "This is the Moxiv interview result the Interview Agent produces. One overall score, a hire recommendation, the competencies and behaviour scored with the agent's reasoning, an integrity check, and the full transcript. Everything you need, from one A.I. interview." },
  { routeFn: () => `/candidates/${resolved.cqCandidate}?tab=culture`, selector: PAGE, side: "admin",
    title: "The Culture Quotient result",
    text: "And their culture-fit result, scored across the values that matter at Jazz, returned straight to the card.",
    spoken: "And their Culture Quotient result, scored across the values that matter at Jazz, returned straight to the candidate's card." },
  { routeFn: () => `/candidates/${resolved.moxivCandidate}?tab=comms`, selector: PAGE, side: "admin",
    title: "Every message, logged",
    text: "A complete communication log: every email and SMS the candidate was sent, at every stage, with when it went and whether it was delivered. Full transparency on what the candidate heard from you.",
    spoken: "And a complete communication log. Every email and every S.M.S. the candidate was sent, at every stage, with when it went out. Total transparency on exactly what the candidate heard from you." },

  // ── Internal Marketplace ─────────────────────────────────────────────────────
  { route: "/marketplace", selector: PAGE, side: "admin",
    title: "The Internal Talent Marketplace",
    text: "Every open role is also matched against your own workforce. The Marketplace Agent scores real employees for each opportunity using the company skills taxonomy, the competencies their current role is mapped to.",
    spoken: "This is the Internal Talent Marketplace. Every open role is also matched against your own people. The Marketplace Agent scores real employees for each opportunity, using the company skills taxonomy, the competencies their current role is mapped to." },
  // ── The rest of the platform ─────────────────────────────────────────────────
  { route: "/jobs", selector: PAGE, side: "admin",
    title: "Jobs",
    text: "Every open role in one place, with its description, competencies, LinkedIn status and its own pipeline.",
    spoken: "Every open role lives here, with its description, its competencies, its LinkedIn status, and its own pipeline." },
  { route: "/candidates", selector: PAGE, side: "admin",
    title: "Candidates",
    text: "One searchable database of everyone who ever applied, with résumé, scores and full history.",
    spoken: "Your candidates database. Everyone who ever applied, searchable, with their résumé, scores, and full history." },
  { route: "/logs", selector: PAGE, side: "admin",
    title: "Logs: a complete audit trail",
    text: "Every action on every role is recorded here: what you did, what each agent did, and every approver's decision, with who and when. Full accountability, nothing hidden.",
    spoken: "These are the logs. Every action on every role is recorded here. What you did, what each agent did, and every approver's decision, with who, and when. Complete accountability." },
  { route: "/agents", selector: PAGE, side: "admin",
    title: "Agent Monitoring",
    text: "Everything you've seen is run by AI agents: Requisition, Posting, Screening, Shortlisting, Interview, Culture and Marketplace. This is where you watch them work, live.",
    spoken: "Everything you watched is run by A.I. agents. Requisition, Posting, Screening, Shortlisting, Interview, Culture, and Marketplace. This is mission control, where you watch every one of them work, as it happens." },
  { route: "/admin-console", selector: PAGE, side: "admin",
    title: "Admin Console",
    text: "Your control room: who signed in, who can reach the HR and admin consoles, AI usage and Alex limits, hub visits, the daily HR data sync, and the live database behind it all.",
    spoken: "And the Admin Console, your control room. Every sign-in, who can reach the H.R. and admin consoles, A.I. usage and Alex's limits, the daily sync from your H.R. system, and the live database behind it all. Total oversight, in one place." },

  // ── Alex ─────────────────────────────────────────────────────────────────────
  { selector: '[data-tour="alex-orb"]', title: "And that's me!",
    text: "Tap me on any page and I'll do it by voice: move a candidate, run an agent, raise a whole role.",
    spoken: "And this glowing star, that's me, Alex. Tap me on any page, and I'll do it for you, just by voice. Move a candidate, run an agent, raise an entire role." },
  { title: "You're all set!",
    text: "That's the full journey, from raising a role to the hire, with agents doing the work at every step. Welcome to Nucleus.",
    spoken: "And that is the full journey, from raising a role, to the hire, with intelligent agents doing the work at every single step. This is Nucleus. Welcome aboard." },
];

// ── Line manager / HOD tour ──────────────────────────────────────────────────
// Managers see four tabs, so their tour stays on those and only looks: no demo
// requisition is raised and nothing is approved or moved on their behalf.
const MANAGER_INTRO = {
  title: "Hi, I'm Alex!",
  text: "I'm your hiring assistant in Nucleus. Let me show you around your space: your dashboard, your requisitions, your pipeline and your logs. It takes a minute.",
  spoken:
    "Hi there! I'm Alex, your hiring assistant. Let me show you around your space: your dashboard, your requisitions, your pipeline, and your logs. It only takes a minute.",
};

const MANAGER_STEPS: Step[] = [
  {
    route: "/dashboard",
    selector: '[data-tour="dashboard-kpis"]',
    side: "admin",
    title: "1. Your hiring at a glance",
    text: "This is your dashboard: open roles, people to hire, what's waiting for approval and for how long, your hiring funnel, and what needs you. If you're an HOD, it covers your managers too, and you can look at any one of them. Tap the “i” on any card to flip it and see what the number means.",
    spoken:
      "This is your dashboard. Your open roles, how many people you're hiring, what's waiting for approval and for how long, your hiring funnel, and what needs you. If you're a head of department, it covers your managers too. And tap the little i on any card to flip it over and see what the number means.",
  },
  {
    route: "/talent-acquisition",
    selector: PAGE,
    side: "admin",
    title: "2. Your requisitions",
    text: "Click Raise a requisition and just tell me the role you need: I'll draft the requisition and job description and send them for approval. Every role here has a line showing how far it has got.",
    spoken:
      "To ask for a role, click Raise a requisition and just tell me what you need. I'll draft the requisition and the job description, and send them for approval. Every role here has a line showing how far it has got.",
  },
  {
    route: "/pipeline",
    selector: PAGE,
    side: "admin",
    title: "3. Your pipeline",
    text: "Every candidate for your live roles, stage by stage. Drag a card to move someone forward, or open it to see their screening report.",
    spoken:
      "This is your pipeline. Every candidate for your open roles, stage by stage. Drag a card to move someone forward, or open it to see their screening report.",
  },
  {
    route: "/logs",
    selector: PAGE,
    side: "admin",
    title: "4. The logs",
    text: "Everything done on your jobs is recorded here: what you did, what HR and TA did, and every approver's decision, with who and when.",
    spoken:
      "And these are the logs. Everything done on your jobs is recorded here. What you did, what H R and T A did, and every approver's decision. Who, and when.",
  },
  {
    selector: '[data-tour="alex-orb"]',
    title: "And that's me! ✨",
    text: "See this glowing star? Tap it any time and I'll help by voice: open your pipeline, move a candidate, or raise a requisition for you.",
    spoken:
      "And this glowing star, that's me! Just tap it, any time, and I'll help you by voice. Open your pipeline, move a candidate, or raise a requisition for you.",
  },
  {
    title: "You're all set! 🎉",
    text: "That's your space in Nucleus. I'll take you back to your dashboard now. Happy hiring!",
    spoken: "That's your space in Nucleus. I'll take you back to your dashboard now. Happy hiring!",
  },
];

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

export function AlexTour({ manager = false }: { manager?: boolean }) {
  const STEPS = (manager ? MANAGER_STEPS : HR_STEPS).filter((s) => DEMO_WRITES || !s.writes);
  const INTRO = manager ? MANAGER_INTRO : HR_INTRO;
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [idx, setIdx] = React.useState(0);
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  const [vp, setVp] = React.useState({ w: 1280, h: 800 });
  const [panelH, setPanelH] = React.useState(240);
  const [busy, setBusy] = React.useState(false); // performing a live action; Next waits
  const [note, setNote] = React.useState<string | null>(null); // live result (e.g. agent output)
  // Alex's voice off. The same remembered "spoken replies" setting as the Alex
  // panel: off by default, so the tour is read on screen unless it was turned on.
  const [muted, setMuted] = React.useState(true);
  const [paused, setPaused] = React.useState(false); // narration paused
  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const srcNodeRef = React.useRef<AudioBufferSourceNode | null>(null);
  const idxRef = React.useRef(0);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const actDone = React.useRef<Set<number>>(new Set());
  const mutedRef = React.useRef(true);
  const prefUser = () => { const s = getSession(); return s?.email || s?.sub || null; };
  const pausedRef = React.useRef(false);

  const step = STEPS[idx];

  // Flag so the pipeline drawer doesn't treat a "Next" click as a close.
  React.useEffect(() => {
    (window as any).__alexTour = phase === "steps";
    return () => { (window as any).__alexTour = false; };
  }, [phase]);

  // Playback uses the Web Audio API, not an <audio> element. An AudioContext
  // resumed once inside a user gesture can then play decoded buffers at any
  // later time with no autoplay block — which is exactly our case, since the
  // MP3 arrives from an async TTS fetch, long after the click. (An <audio>
  // element's `.play()` called after that fetch is outside the gesture and gets
  // silently blocked.)
  const getCtx = React.useCallback((): AudioContext | null => {
    if (!audioCtxRef.current) {
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        if (AC) audioCtxRef.current = new AC();
      } catch { /* */ }
    }
    return audioCtxRef.current;
  }, []);

  const stopNode = React.useCallback(() => {
    const n = srcNodeRef.current;
    srcNodeRef.current = null;
    if (n) { try { n.onended = null; } catch { /* */ } try { n.stop(); } catch { /* */ } }
  }, []);

  // Called from a real user gesture (Guided-tour / Let's-go click, first tap) to
  // resume the AudioContext + prime the browser-voice fallback for the session.
  const unlockAudio = React.useCallback(() => {
    const ctx = getCtx();
    if (ctx && ctx.state === "suspended") { ctx.resume().catch(() => { /* */ }); }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      window.speechSynthesis.speak(u);
    } catch { /* */ }
  }, [getCtx]);

  // Every call to speak() bumps this; a slow TTS fetch that resolves after a
  // newer speak (or a stop) started is abandoned, so voices never overlap.
  const speakGen = React.useRef(0);
  const stopVoice = React.useCallback(() => {
    speakGen.current++;
    stopNode();
    try { window.speechSynthesis.cancel(); } catch { /* */ }
  }, [stopNode]);

  const speak = React.useCallback(async (text: string) => {
    stopVoice();
    if (mutedRef.current || pausedRef.current) return; // voice off / narration paused
    const gen = speakGen.current;
    const ctx = getCtx();
    let blob: Blob | null = null;
    try { blob = await fetchTts(text); } catch { blob = null; }
    if (gen !== speakGen.current) return; // superseded by a newer speak/stop
    if (blob && ctx) {
      try {
        // The gesture already resumed the context; nudge it again without
        // blocking (a buffer started on a suspended context plays on resume).
        if (ctx.state === "suspended") { ctx.resume().catch(() => { /* */ }); }
        const arr = await blob.arrayBuffer();
        if (gen !== speakGen.current) return;
        const buffer = await ctx.decodeAudioData(arr.slice(0));
        if (gen !== speakGen.current) return;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        node.onended = () => { if (srcNodeRef.current === node) srcNodeRef.current = null; };
        srcNodeRef.current = node;
        node.start(0);
        return;
      } catch { /* decode/playback failed — fall through to the browser voice */ }
    }
    if (gen !== speakGen.current) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text); u.rate = 1.0;
      window.speechSynthesis.speak(u);
    } catch { /* */ }
  }, [stopVoice, getCtx]);

  // Follow the remembered setting, and changes made in the Alex panel.
  React.useEffect(() => {
    const sync = () => {
      const m = !readSpokenReplies(prefUser());
      mutedRef.current = m; setMuted(m);
      if (m) stopVoice();
    };
    sync();
    window.addEventListener(SPOKEN_REPLIES_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SPOKEN_REPLIES_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [stopVoice]);

  // Mute silences Alex entirely; Pause freezes the current narration (and holds
  // the next lines) until resumed. Both just affect the voice; steps still
  // advance when you click Next.
  const toggleMute = React.useCallback(() => {
    const nm = !mutedRef.current;
    mutedRef.current = nm; setMuted(nm);
    writeSpokenReplies(!nm, prefUser()); // remembered, and the Alex panel follows
    if (nm) stopVoice();
    else if (!pausedRef.current) { const s = STEPS[idxRef.current]; if (s) speak(s.spoken || s.text); }
  }, [speak, stopVoice, STEPS]);

  const togglePause = React.useCallback(() => {
    setPaused((p) => {
      const np = !p; pausedRef.current = np;
      const ctx = audioCtxRef.current;
      const playing = !!srcNodeRef.current;
      if (np) {
        try { ctx?.suspend(); } catch { /* */ }
        try { window.speechSynthesis.pause(); } catch { /* */ }
      } else if (playing) {
        try { ctx?.resume(); } catch { /* */ }
        try { window.speechSynthesis.resume(); } catch { /* */ }
      } else if (!mutedRef.current) {
        const s = STEPS[idxRef.current]; if (s) speak(s.spoken || s.text);
      }
      return np;
    });
  }, [speak]);

  const start = React.useCallback(() => {
    unlockAudio(); // this runs inside the "Guided tour" click — unlock voice now
    setIdx(0); idxRef.current = 0; actDone.current.clear();
    setRect(null);
    // Close Alex's microphone for the whole tour: it must not hear the
    // narration, and an open mic on macOS ducks the narration to near-silence.
    // The flag covers an assistant that mounts after this event fires.
    (window as any).__alexTourOn = true;
    window.dispatchEvent(new CustomEvent("alex:pause-mic"));
    router.push("/dashboard");
    setPhase("intro");
  }, [router, unlockAudio]);

  const begin = React.useCallback(() => {
    unlockAudio(); // "Let's go" is a user gesture — unlock audio for the steps
    stopVoice();
    setIdx(0); idxRef.current = 0; actDone.current.clear();
    if (!manager) {
      resolved.chatReq = null; // the chat will create a fresh one during the walkthrough
      if (DEMO_WRITES) startDemoReq(); // demo only: pre-warm a sample requisition
      resolveDemoTargets(); // pick real postings/candidates/employees (works on deployed too)
    }
    setPhase("steps");
  }, [stopVoice, manager, unlockAudio]);

  // Safety net: unlock audio on the very first interaction anywhere, so the
  // narration can still play even if the tour auto-started without a click.
  React.useEffect(() => {
    const onFirst = () => unlockAudio();
    window.addEventListener("pointerdown", onFirst, { once: true });
    window.addEventListener("keydown", onFirst, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onFirst);
      window.removeEventListener("keydown", onFirst);
    };
  }, [unlockAudio]);

  const finish = React.useCallback(() => {
    stopVoice();
    (window as any).__alexTourOn = false;
    setPhase("idle"); setRect(null);
    window.dispatchEvent(new CustomEvent("alex:resume-mic"));
    router.push("/dashboard"); // land back home when the demo ends
  }, [stopVoice, router]);

  // Public triggers + auto-start on login (no splash anymore — straight into Alex).
  const autoRef = React.useRef(false);
  React.useEffect(() => {
    const onStart = () => start();
    // Auto-start once per browser session, not on every page load — otherwise a
    // refresh or a deep link (/candidates/…) got thrown to the dashboard tour.
    const auto = () => {
      // Live: the tour starts only from the "Guided tour" button, never on its own.
      if (!DEMO_WRITES) return;
      if (autoRef.current) return; autoRef.current = true;
      try { if (sessionStorage.getItem("alex:tour-auto")) return; sessionStorage.setItem("alex:tour-auto", "1"); } catch { /* */ }
      start();
    };
    const update = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    update();
    window.addEventListener("alex:start-tour", onStart as any);
    window.addEventListener("resize", update);
    const t = setTimeout(auto, 700); // let the first page paint, then make the entrance
    return () => {
      window.removeEventListener("alex:start-tour", onStart as any);
      window.removeEventListener("resize", update);
      clearTimeout(t);
    };
  }, [start]);

  // Remember the requisition the chat creates live, so later steps can open it.
  React.useEffect(() => onRequisitionCreated((req: any) => {
    if (req?.requisition_id) resolved.chatReq = req.requisition_id;
  }), []);

  // Narrate the cinematic intro once it mounts.
  React.useEffect(() => {
    if (phase !== "intro") return;
    if (!mutedRef.current) fetchTts(STEPS[0]?.spoken || STEPS[0]?.text); // warm the first step while the intro plays
    const t = setTimeout(() => speak(INTRO.spoken), 650);
    return () => clearTimeout(t);
  }, [phase, speak, STEPS]);

  // Drive each step: navigate, run the live action, find the target, spotlight,
  // narrate. The "Next" button stays disabled (busy) until the action has finished
  // AND the target is on screen, so the words and the action never drift apart.
  React.useEffect(() => {
    if (phase !== "steps") return;
    idxRef.current = idx;
    let cancelled = false;
    const s = STEPS[idx];
    const stepRoute = s.routeFn ? s.routeFn() : s.route;
    const navigating = !!(stepRoute && stepRoute !== pathname);
    if (navigating) router.push(stepRoute!);

    setNote(null); // clear any prior live result

    // Warm the next step's narration so the audio is ready before the viewer
    // ever gets there — advancing then speaks with no fetch delay.
    const next = STEPS[idx + 1];
    if (next && !mutedRef.current) fetchTts(next.spoken || next.text); // not fetched when it won't be heard

    const needsWait = !!(s.act || s.selector || navigating);
    setBusy(needsWait);
    let actFinished = !s.act;
    let located = !(s.selector || navigating);
    let spoken = false;
    // Narration starts the instant the step has actually settled on screen — the
    // live action has finished AND the spotlight is placed — so the words are
    // always locked to what the viewer is looking at and never race ahead of it.
    const sayNow = () => {
      if (spoken || cancelled || idxRef.current !== idx) return;
      spoken = true;
      speak(s.spoken || s.text);
    };
    const settle = () => {
      if (cancelled || idxRef.current !== idx) return;
      if (actFinished && located) { setBusy(false); sayNow(); }
    };

    // Run this step's live action once (guarded across React re-invocations).
    const runAct = async () => {
      if (s.act && !actDone.current.has(idx)) {
        actDone.current.add(idx);
        try { await s.act({ qc, note: setNote, router }); } catch { /* best-effort */ }
      }
      actFinished = true; settle();
    };

    let clicked = false;
    const doClick = () => {
      if (clicked || !s.click) return;
      for (const sel of s.click.split(",")) {
        const t = document.querySelector(sel.trim()) as HTMLElement | null;
        if (t) { clicked = true; t.click(); return; }
      }
    };

    // Radix tabs activate on mousedown, not a synthetic click, so switch tabs
    // with a full pointer sequence. Re-fires on each step entry (Back works too).
    let tabbed = false;
    const doFireTab = () => {
      if (tabbed || !s.fireTab) return;
      const el = document.querySelector(s.fireTab) as HTMLElement | null;
      if (!el) return;
      tabbed = true;
      for (const t of ["pointerdown", "mousedown", "mouseup", "click"]) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window, button: 0 }));
      }
    };

    const finishLocate = () => { located = true; settle(); };
    const locate = (attempt = 0) => {
      if (cancelled || idxRef.current !== idx) return;
      if (s.fireTab && !tabbed) doFireTab();
      if (s.click && !clicked) doClick();
      if (!s.selector) { setRect(null); finishLocate(); return; }
      const el = document.querySelector(s.selector) as HTMLElement | null;
      if (el) {
        const tall = el.getBoundingClientRect().height > vp.h * 0.6;
        try { el.scrollIntoView({ behavior: "smooth", block: tall ? "start" : "center" }); } catch { /* */ }
        setTimeout(() => {
          if (cancelled || idxRef.current !== idx) return;
          setRect(el.getBoundingClientRect());
          finishLocate();
        }, 320);
      } else if (attempt < (s.slow ? 180 : 70)) {
        setTimeout(() => locate(attempt + 1), 180);
      } else {
        setRect(null); finishLocate(); // gave up — don't trap the user
      }
    };

    const delay = navigating ? 480 : 90;
    const t = setTimeout(() => { runAct(); locate(); }, delay);
    // Fallback: if a target never appears, don't leave the viewer stuck in
    // silence — release the step and narrate anyway. (JD draft can take ~20s.)
    const hardStop = setTimeout(() => { if (!cancelled) { setBusy(false); sayNow(); } }, s.slow ? 38000 : 26000);
    return () => { cancelled = true; stopVoice(); clearTimeout(t); clearTimeout(hardStop); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, phase]);

  // Keep the panel (and its Next button) fully on screen whatever the step count.
  React.useLayoutEffect(() => {
    if (phase !== "steps") return;
    const h = panelRef.current?.offsetHeight;
    if (h && Math.abs(h - panelH) > 2) setPanelH(h);
  });

  // ── Idle: nothing on screen; the header "Guided tour" button restarts it. ────
  if (phase === "idle") return null;

  // ── Intro: the cinematic entrance ───────────────────────────────────────────
  if (phase === "intro") {
    return (
      <div className="alex-intro-fade fixed inset-0 z-[200] flex flex-col items-center justify-center px-6"
        style={{ background: "radial-gradient(130% 120% at 50% 38%, rgba(90,2,78,0.92), rgba(18,2,15,0.97))" }}>
        <button onClick={finish} aria-label="Skip the tour"
          className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/70 transition-colors hover:bg-white/20 hover:text-white">
          <X className="h-5 w-5" />
        </button>

        <div className="relative flex h-56 w-56 items-center justify-center">
          <div className="alex-intro-glow absolute inset-0 rounded-full"
            style={{ background: "radial-gradient(closest-side, rgba(136,9,57,0.62), rgba(90,2,78,0.20) 60%, transparent 75%)" }} />
          <div className="alex-intro-pop relative">
            <AlexMascot size={190} />
          </div>
        </div>

        <div className="alex-intro-rise mt-2 flex max-w-lg flex-col items-center text-center">
          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-rose-200">
            <Sparkles className="h-3.5 w-3.5" /> Guided tour
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">{INTRO.title}</h1>
          <p className="mt-4 text-base leading-relaxed text-white/80 sm:text-lg">{INTRO.text}</p>
          <div className="mt-8 flex items-center gap-3">
            <button onClick={begin}
              className="inline-flex items-center gap-2 rounded-full bg-jazz-duo px-7 py-3 text-base font-bold text-white shadow-lg shadow-rose-900/40 transition-transform hover:scale-105">
              Let's go <ArrowRight className="h-5 w-5" />
            </button>
            <button onClick={finish}
              className="rounded-full px-4 py-3 text-sm font-medium text-white/60 transition-colors hover:text-white">
              Skip
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Steps: spotlight + moving mascot panel ──────────────────────────────────
  const PANEL_W = 370;
  const MIN_TOP = 58; // keep the mascot (which overhangs the panel top) on screen
  const last = idx === STEPS.length - 1;
  const pct = Math.round(((idx + 1) / STEPS.length) * 100);

  // The speech card — a plain render helper (not a component) so it never
  // remounts/flickers between renders. Reused by spotlight + candidate-view.
  const card = (look: { x: number; y: number }) => (
    <div className="relative rounded-2xl border border-border bg-card p-4 pt-8 shadow-2xl">
      <div className="absolute -left-2 -top-9">
        <AlexMascot size={78} look={look} />
      </div>
      <div className="absolute right-2.5 top-2.5 flex items-center gap-0.5">
        <button onClick={togglePause} aria-label={paused ? "Resume narration" : "Pause narration"}
          title={paused ? "Resume" : "Pause"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        </button>
        <button onClick={toggleMute} role="switch" aria-checked={!muted}
          aria-label={muted ? "Spoken replies off: turn on to hear the tour" : "Spoken replies on: turn off for text only"}
          title={muted ? "Spoken replies off. Click to hear the tour read aloud." : "Spoken replies on. Click for text only."}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
        <button onClick={finish} aria-label="End tour" title="End tour"
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </div>
      <h3 className="pl-14 text-[17px] font-bold leading-snug tracking-tight text-foreground">{step.title}</h3>
      <p className="mt-2.5 text-[14px] leading-relaxed text-foreground/85">{step.text}</p>

      {note && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[13px] font-medium leading-snug text-emerald-700 dark:text-emerald-300">
          <Check className="mt-0.5 h-4 w-4 shrink-0" /> {note}
        </div>
      )}

      <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{idx + 1} / {STEPS.length}</span>
        <div className="flex items-center gap-2">
          {idx > 0 && (
            <button onClick={() => setIdx((i) => Math.max(0, i - 1))}
              className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
          )}
          {last ? (
            <button onClick={finish}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-1.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90">
              Done
            </button>
          ) : (
            <button onClick={() => setIdx((i) => Math.min(STEPS.length - 1, i + 1))} disabled={busy}
              className={cn("inline-flex min-w-[88px] items-center justify-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground transition-opacity",
                busy ? "cursor-not-allowed opacity-60" : "hover:opacity-90")}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Working</> : <>Next <ArrowRight className="h-4 w-4" /></>}
            </button>
          )}
        </div>
      </div>
      {!last && (
        <button onClick={finish} className="mt-2.5 w-full text-center text-xs text-muted-foreground transition-colors hover:text-foreground">
          Skip the tour
        </button>
      )}
    </div>
  );

  // ── Candidate-view step: show the real candidate page in an embedded frame ────
  const iframeSrc = step.iframeFn ? step.iframeFn() : step.iframe;
  if (iframeSrc) {
    return (
      <div className="fixed inset-0 z-[200]" style={{ background: "rgba(10,12,28,0.80)" }}>
        <div className="absolute inset-4 overflow-hidden rounded-2xl border border-border bg-card shadow-2xl sm:inset-6">
          <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2">
            <span className="flex gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            </span>
            <span className="ml-2 rounded-md bg-background px-2.5 py-0.5 text-xs text-muted-foreground">
              Candidate view · careers.jazz
            </span>
          </div>
          <iframe src={iframeSrc} title="Candidate view" className="h-[calc(100%-2.5rem)] w-full bg-white" />
        </div>
        <div ref={panelRef} className="pointer-events-auto absolute"
          style={{ left: clamp(vp.w - PANEL_W - 28, 16, vp.w - PANEL_W - 16), top: Math.max(MIN_TOP, vp.h - panelH - 28), width: PANEL_W }}>
          {card({ x: 0, y: 0 })}
        </div>
      </div>
    );
  }

  // Whole-page "overview" steps (the page container, or any near-fullscreen
  // target like the board) show the live page with just a light scrim and the
  // card parked in a corner — no tight spotlight box for the card to cover.
  const bigRect = !!(rect && rect.width > vp.w * 0.72 && rect.height > vp.h * 0.5);
  const isOverview = step.selector === PAGE || bigRect;

  // Clamp the highlight to the viewport so a tall section never spills off-screen.
  let padded: { top: number; left: number; width: number; height: number } | null = null;
  if (rect && !isOverview) {
    const PAD = 8, EDGE = 12;
    const top = Math.max(EDGE, rect.top - PAD);
    const left = Math.max(EDGE, rect.left - PAD);
    const right = Math.min(vp.w - EDGE, rect.right + PAD);
    const bottom = Math.min(vp.h - EDGE, rect.bottom + PAD);
    if (right > left && bottom > top) padded = { top, left, width: right - left, height: bottom - top };
  }

  // Place the card in whichever side has room, so it never covers the highlight.
  const maxTop = Math.max(MIN_TOP, vp.h - panelH - 16);
  let panelLeft = clamp(vp.w - PANEL_W - 24, 16, vp.w - PANEL_W - 16); // default: bottom-right
  let panelTop = Math.max(MIN_TOP, vp.h - panelH - 24);
  let look = { x: 0, y: 0 };
  if (rect && !isOverview) {
    const M = 22; // gap between card and highlight
    const roomR = vp.w - rect.right, roomL = rect.left;
    const roomB = vp.h - rect.bottom, roomA = rect.top;
    const vCenter = clamp(rect.top + rect.height / 2 - panelH / 2, MIN_TOP, maxTop);
    const hCenter = clamp(rect.left + rect.width / 2 - PANEL_W / 2, 16, vp.w - PANEL_W - 16);
    if (roomR >= PANEL_W + M) { panelLeft = Math.min(rect.right + M, vp.w - PANEL_W - 12); panelTop = vCenter; }
    else if (roomL >= PANEL_W + M) { panelLeft = Math.max(12, rect.left - PANEL_W - M); panelTop = vCenter; }
    else if (roomB >= panelH + M) { panelTop = rect.bottom + M; panelLeft = hCenter; }
    else if (roomA >= panelH + M + 50) { panelTop = Math.max(MIN_TOP, rect.top - panelH - M); panelLeft = hCenter; }
    else { panelTop = maxTop; panelLeft = vp.w - PANEL_W - 16; } // bottom-right, least overlap
    const mascotCx = panelLeft + 40, mascotCy = panelTop + 4;
    const tcx = rect.left + rect.width / 2, tcy = rect.top + rect.height / 2;
    look = { x: clamp((tcx - mascotCx) * 0.02, -2.6, 2.6), y: clamp((tcy - mascotCy) * 0.02, -2.2, 2.2) };
  }

  return (
    <div className={cn("fixed inset-0", isOverview ? "z-[200] pointer-events-none" : "z-[200]")}>
      {isOverview ? (
        // Light scrim only — the feature page stays clearly visible behind it.
        <div className="pointer-events-none absolute inset-0" style={{ background: "rgba(12,14,32,0.22)" }} />
      ) : padded ? (
        <div className="pointer-events-none absolute rounded-xl ring-2 ring-primary/70 transition-all duration-300"
          style={{ top: padded.top, left: padded.left, width: padded.width, height: padded.height, boxShadow: "0 0 0 9999px rgba(12,14,32,0.60)" }} />
      ) : (
        <div className="pointer-events-none absolute inset-0" style={{ background: "rgba(12,14,32,0.60)" }} />
      )}

      <div ref={panelRef} className="pointer-events-auto absolute transition-all duration-300 ease-out"
        style={{ top: panelTop, left: panelLeft, width: PANEL_W }}>
        {card(look)}
      </div>
    </div>
  );
}
