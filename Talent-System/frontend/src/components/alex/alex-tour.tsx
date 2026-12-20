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
import { alexApi, taApi, marketplaceApi } from "@/lib/api";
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
  chatReq: null as string | null,   // requisition opened for the internal/approve steps
  demoReqId: null as string | null, // pre-warmed fallback requisition id
  replReq: null as any,             // the pre-warmed replacement requisition (with JD)
};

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
  } catch { /* keep default */ }
  try {
    const emps: any[] = (await marketplaceApi.employees()).employees || [];
    if (emps.length) {
      const m = emps.find((e) => e.employee_id === DEMO_EMPLOYEE);
      resolved.employee = (m || emps[0]).employee_id;
    }
  } catch { /* keep default */ }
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
};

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

const HR_STEPS: Step[] = [
  // ── Command center: walk the whole dashboard ─────────────────────────────────
  {
    route: "/dashboard",
    selector: '[data-tour="dashboard-kpis"]',
    side: "admin",
    title: "Your command center",
    text: "Your whole hiring operation on one screen. Up top, the headline numbers: open jobs, total positions, new hires, leavers, on-hold and average time to hire. Not sure what one means? Tap the little “i” on any card and it flips over to explain itself.",
    spoken:
      "This is your command center, your whole hiring operation on one screen. Up top are the headline numbers. Open jobs, total positions, new hires, leavers, roles on hold, and your average time to hire. And if you're ever unsure what a number means, just tap the little i on any card. It flips right over and explains itself.",
  },
  {
    route: "/dashboard",
    selector: '[data-tour="dash-filters"]',
    side: "admin",
    title: "Filter the whole board",
    text: "These two filters, Year and Division, re-slice every number and chart below at once, so you can read the whole board for just one division or year.",
    spoken:
      "These two filters, year and division, re-slice the entire board at once. Pick a division, and every number and chart below updates to just that division.",
  },
  {
    route: "/dashboard",
    selector: '[data-tour="dash-breakdown"]',
    side: "admin",
    title: "Where hiring is happening",
    text: "Three breakdowns: new hires by division, open jobs by grade, and new-hire attrition, so you see where you're growing and where people leave early. Every chart flips too — tap its “i”, or double-click it, to read exactly what it shows.",
    spoken:
      "Next, three breakdowns side by side. New hires by division, open jobs by grade, and new hire attrition, so you can see where you are growing, and where people are leaving in their first year. And every chart here works the same way. Tap its i, or just double-click it, and it flips over to tell you exactly what it shows.",
  },
  {
    route: "/dashboard",
    selector: '[data-tour="dash-composition"]',
    side: "admin",
    title: "Composition and current stage",
    text: "One switchable donut covers grade, source, gender and hiring reason, and beside it, how many open roles sit in each hiring stage right now.",
    spoken:
      "Then composition. One donut you can switch between grade, source, gender, and hiring reason, so four breakdowns live in one chart. Beside it, how many open roles sit in each stage right now.",
  },
  {
    route: "/dashboard",
    selector: '[data-tour="dash-source"]',
    side: "admin",
    title: "Source quality and time to hire",
    text: "Hires by source shows the shortlist-to-offer funnel per channel, and the line chart tracks your time to hire month by month.",
    spoken:
      "And finally, source quality and speed. Hires by source shows the shortlist to offer funnel for each channel, and the line chart tracks your time to hire, month by month.",
  },
  // ── Talent Acquisition: raise a role, for real ───────────────────────────────
  {
    route: "/talent-acquisition",
    selector: PAGE,
    side: "admin",
    title: "Where every hire begins",
    text: "Raise a role and the agent approves, drafts and posts it. Two ways in: open new headcount, or replace someone. Watch me do both.",
    spoken:
      "Every hire begins here. You raise a role, and the agent does the rest. Two ways in: open new headcount, or replace someone who left. Watch me do both, right now.",
  },
  {
    route: "/talent-acquisition/new",
    selector: PAGE,
    // New headcount: describe the role; the agent asks for what's missing and
    // offers clickable options. Let the chips SHOW, then click one on screen so
    // the viewer actually sees an option being chosen.
    act: async () => {
      resetRequisitionChat();
      await sleep(600);
      sendRequisitionChat("Open a new Senior Backend Engineer role in Islamabad");
      const chip = await waitFor("[data-chip]", 40, 180); // the division options appear
      await sleep(2200);                                   // let them be seen
      try { chip?.click(); } catch { /* */ }               // visibly choose one
      await sleep(1800);                                   // show the agent's reply
    },
    side: "admin",
    title: "New headcount, in plain English",
    text: "No forms. I describe the role, the agent asks only for what's missing, and for fixed fields like division and grade it gives me clickable options. Watch me pick one.",
    spoken:
      "No forms at all. For new headcount, I just describe the role. The agent then asks only for what it still needs. And for the fixed fields, like division and grade, it hands me clickable options, so I never type them. Watch, I'll just tap one.",
  },
  {
    route: "/talent-acquisition/new",
    selector: '[data-tour="chat-pulled"]',
    // Replacement: name the person, and the agent pulls their whole record. The
    // requisition was pre-warmed at tour start, so this shows instantly.
    act: async () => {
      resetRequisitionChat();
      await sleep(500);
      const req = resolved.replReq || (await ensureDemoReq());
      showRequisitionReview({
        userText: "Raise a replacement hire for Zaid Ahmed",
        sayText: "Perfect, I've pulled Zaid's details from our records: Senior Backend Engineer, L3, Software & Data Analytics, in Islamabad, reporting to Mustafa Khan. Everything's filled in.",
        pulled: ZAID_PULLED, req,
      });
      await sleep(400);
    },
    side: "admin",
    title: "Replacing someone? Just name them",
    text: "For a replacement, I only name the person. The agent instantly pulls their role, grade, division and location from our records, so I retype nothing.",
    spoken:
      "Now the other way, a replacement. I just name the person. And instantly, the agent pulls their whole record. Their role, grade, division, and location, straight from our files. I retype nothing.",
  },
  {
    route: "/talent-acquisition/new",
    selector: '[data-tour="chat-jd"]',
    side: "admin",
    title: "And it drafts the JD, right in the chat",
    text: "From that, the agent drafts the entire job description right here in the chat. I can tweak it by just talking, or approve it on the spot.",
    spoken:
      "And from that, the agent drafts the entire job description, right here in the chat. I can tweak it just by talking, or approve it on the spot.",
  },
  {
    // Open the role's page (the one the chat just created) to show internal matches.
    act: async ({ router }: ActCtx) => {
      const id = resolved.chatReq || resolved.demoReqId || (await ensureDemoReq())?.requisition_id;
      if (id) router.push(`/talent-acquisition/${id}`);
    },
    click: '[data-tour="req-internal"]',
    selector: '[role="dialog"]',
    side: "admin",
    title: "It checks your people first",
    text: "Before posting anywhere, the agent scans your own employees for fits, ranked by match, so you consider internal talent first.",
    spoken:
      "And before posting anywhere, the agent scans your own employees for anyone who fits, ranked by match. Internal talent, first.",
  },
  {
    act: async () => { pressEscape(); await sleep(500); await clickWhenReady('[data-tour="req-approve"]'); },
    selector: '[data-tour="req-jd"]',
    side: "admin",
    title: "Approve, the agent posts it",
    text: "I approve, and the Posting Agent publishes the role live. No job boards to log into.",
    spoken:
      "Now I approve, and the Posting Agent publishes the role instantly, automatically. Let me show you what a candidate sees.",
  },
  // ── The candidate's side ──────────────────────────────────────────────────────
  {
    iframeFn: () => `/apply/${resolved.job}`,
    side: "candidate",
    title: "What a candidate sees",
    text: "The live posting: the AI-written JD and an Apply button. A profile, a résumé, and they're in.",
    spoken:
      "This is the exact page a candidate lands on. The A.I. written description, and an apply button. A profile, a résumé, and they're in.",
  },
  // ── The pipeline: stages + the agent's promotion logic ───────────────────────
  {
    routeFn: () => `/pipeline?job=${resolved.job}`,
    selector: '[data-tour="pipeline-board"]',
    side: "admin",
    title: "Your pipeline, stage by stage",
    text: "Applicants land in Applied, then flow right: Longlist, Shortlist, Culture Quotient, then two interview rounds. Let me show you how the agent moves them.",
    spoken:
      "The moment someone applies, they land in the Applied column. From there they flow to the right. Longlist, then Shortlist, then Culture Quotient, then two rounds of interviews. Let me show you how the agent decides who moves.",
  },
  {
    selector: '[data-col="APPLIED"]',
    side: "admin",
    title: "Applied: every résumé, read and scored",
    text: "The Screening Agent reads each new applicant's résumé, builds a structured ATS profile, and scores their fit against the job's required skills and experience, out of 100.",
    spoken:
      "It starts in Applied. The Screening Agent reads every single résumé, turns it into a structured profile, and scores each applicant's fit against the job's required skills and experience, out of a hundred. No résumé goes unread.",
  },
  {
    selector: '[data-col="LONGLIST"]',
    side: "admin",
    title: "Longlist: who clears the bar",
    text: "Anyone scoring above the fit bar is moved to Longlist automatically, a clean pool of qualified applicants for you to review. Clear mismatches are set aside, not deleted.",
    spoken:
      "Anyone who scores above the fit bar is moved into the Longlist, automatically. That's your pool of genuinely qualified applicants to review, with the clear mismatches set aside rather than cluttering your board.",
  },
  {
    selector: '[data-col="LONGLIST"]',
    act: dragDemoAct,
    side: "admin",
    title: "Advance anyone with a drag",
    text: "You can always move someone yourself. Watch, I'll drag this applicant to the next stage.",
    spoken:
      "You can always move someone by hand. Watch, I'll drag this applicant into the next stage. No menus.",
  },
  {
    selector: '[data-tour="run-shortlisting"]',
    act: async ({ qc, note }: ActCtx) => {
      await sleep(400);
      try {
        const r: any = await taApi.runShortlist(resolved.job);
        qc.invalidateQueries({ queryKey: ["ta-pipeline", resolved.job] });
        if (r?.shortlisted > 0) {
          const names = (r.promoted || []).map((p: any) => p.name).filter(Boolean).slice(0, 2).join(" and ");
          note(`Done. Promoted ${r.shortlisted} candidate${r.shortlisted > 1 ? "s" : ""}${names ? ` (${names})` : ""} into the shortlist and booked their first interview.`);
        } else {
          note("The strongest candidates are already shortlisted.");
        }
      } catch { note(null); }
    },
    side: "admin",
    title: "The Shortlisting Agent, live",
    text: "It scores every applicant for fit, auto-promotes the top performers (about the top 15%) from Longlist to Shortlist, sets clear mismatches aside, and books their first interview.",
    spoken:
      "Now the Shortlisting Agent. It scores every applicant for fit, then automatically promotes the top performers, roughly the top fifteen percent, from the longlist into the shortlist. It sets clear mismatches aside, and books a first interview for everyone it advances. Hours of screening, in one click.",
  },
  {
    act: async () => { await sleep(200); openCandidate(resolved.candidate); setCandidateTab("profile"); },
    selector: '[data-tour="candidate-detail"]',
    side: "admin",
    title: "Inside a candidate",
    text: "A full profile: experience, skills and contact, with one-click advance or disqualify.",
    spoken:
      "Every candidate has a full profile. Experience, skills, contact. And one-click buttons to advance them, or disqualify them.",
  },
  {
    act: async () => { openCandidate(resolved.candidate); await sleep(150); setCandidateTab("screening"); },
    selector: '[data-tour="candidate-detail"]',
    side: "admin",
    title: "The AI screening report",
    text: "A fit score out of 100, skills matched and missing, every requirement scored, with a recommendation. Explainable, not a black box.",
    spoken:
      "This is the agent's screening report. A fit score out of a hundred, the skills matched and missing, every requirement scored, and a clear recommendation. Explainable, never a black box.",
  },
  {
    act: async () => { openCandidate(resolved.candidate); await sleep(150); setCandidateTab("culture"); },
    selector: '[data-tour="candidate-detail"]',
    side: "admin",
    title: "The culture-fit report",
    text: "Scored across the values that matter at Jazz. Skills open the door; this shows if they'll thrive.",
    spoken:
      "And their culture fit report, scored across the values that matter at Jazz. Skills open the door, but this shows whether they will truly thrive.",
  },
  // ── Interviews: list, then the completed report / integrity / transcript ─────
  {
    route: "/interviews",
    selector: PAGE,
    side: "admin",
    title: "Interviews, booked for you",
    text: "The agent booked these when it shortlisted. Each runs on Microsoft Teams with the Interview Agent watching. Let me open a completed one.",
    spoken:
      "The agent booked these interviews when it shortlisted. Each one runs on Microsoft Teams, with the Interview Agent watching the whole session. Let me open one that's already finished.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-summary"]',
    selector: '[data-tour="eval-report"]',
    side: "admin",
    title: "The scored interview report",
    text: "This is the agent's full report for a completed interview: one overall score, a hire recommendation, and the exact weighting, competencies, dimensions and CV, that produced it.",
    spoken:
      "And here is what the Interview Agent produces for a completed interview. One overall score, a clear hire recommendation, and right beside it the exact weighting, competencies, dimensions, and CV authenticity, that produced that number. Let me walk you through each part.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-summary"]',
    selector: '[data-tour="eval-summary"]',
    side: "admin",
    title: "Summary: strengths and weaknesses",
    text: "A plain recap of the interview, then the candidate's strengths and weaknesses, each one backed by a direct quote from what they actually said.",
    spoken:
      "The summary tab. A plain-English recap of what happened, then the candidate's key strengths and weaknesses. And every single one is backed by a direct quote from the interview, so you can see exactly why.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-scores"]',
    selector: '[data-tour="eval-scores"]',
    side: "admin",
    title: "Score breakdown",
    text: "Six scoring dimensions on a radar, each with its reasoning, and every competency scored against the pass mark HR set for the role.",
    spoken:
      "Next, the score breakdown. The six scoring dimensions on a radar, each with the agent's reasoning and what worked or didn't. And below, every competency scored against the exact pass mark HR defined for this role.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-behaviour"]',
    selector: '[data-tour="eval-behaviour"]',
    side: "admin",
    title: "Behaviour in the room",
    text: "Engagement, composure, professionalism, honesty and coachability, rated separately from ability, each with the evidence behind it.",
    spoken:
      "The behaviour tab. How they actually conducted themselves, engagement, composure, professionalism, honesty, and coachability, rated separately from what they knew, each with the evidence behind it.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-responses"]',
    selector: '[data-tour="eval-responses"]',
    side: "admin",
    title: "Answer-by-answer analysis",
    text: "Every question scored and given a verdict, with the agent's read on the answer and the exact quote it was based on.",
    spoken:
      "Answer analysis. The agent grades every single question, gives it a verdict and a score, explains how it read the answer, and shows you the exact quote it judged. Nothing is hidden.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-cv"]',
    selector: '[data-tour="eval-cv"]',
    side: "admin",
    title: "CV verification",
    text: "The agent cross-checks the CV against the live answers and sorts every claim into verified, unverified, or contradicted.",
    spoken:
      "CV verification. Because the questions are built from the candidate's own CV, their answers become the evidence. The agent sorts every claim into verified, unverified, or contradicted, so you know the CV is real.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-integrity"]',
    selector: '[data-tour="eval-integrity"]',
    side: "admin",
    title: "Integrity, monitored",
    text: "The agent watches the Teams interview: an identity check plus signals like looking away, scored separately. It flags concerns, it never auto-rejects.",
    spoken:
      "Integrity. The agent monitors the Teams interview the whole way through, an identity check, plus signals like looking away, all scored separately from ability. Crucially, it flags concerns for you to review. It never auto-rejects anyone.",
  },
  {
    route: `/evaluation/${DEMO_INTERVIEW}`,
    fireTab: '[data-tour="eval-tab-transcript"]',
    selector: '[data-tour="eval-transcript"]',
    side: "admin",
    title: "The full transcript",
    text: "And the complete transcript: every question and answer, captured and downloadable. Nothing about the decision is a black box.",
    spoken:
      "And finally, the full transcript. Every question and every answer, captured word for word and downloadable. Nothing about this hiring decision is a black box.",
  },
  // ── Internal Marketplace (real internal profile/report) ──────────────────────
  {
    routeFn: () => `/marketplace/talent/${resolved.employee}`,
    selector: PAGE,
    side: "admin",
    title: "Every employee's profile",
    text: "A living internal profile for each employee, skills and goals, AI-matched to open roles. This is how internal candidates surface.",
    spoken:
      "This is what Nucleus keeps for every employee. A living profile of their skills and goals, A.I. matched to your open roles. This is how strong internal candidates surface, before you hire outside.",
  },
  // ── The rest of the platform ─────────────────────────────────────────────────
  {
    route: "/jobs",
    selector: PAGE,
    side: "admin",
    title: "Jobs",
    text: "Every open role, with its JD, competencies, and its own pipeline, in one place.",
    spoken:
      "Every open role lives here, with its description, its competencies, and its own pipeline.",
  },
  {
    route: "/candidates",
    selector: PAGE,
    side: "admin",
    title: "Candidates",
    text: "One searchable database of everyone who applied, with résumé, scores and history.",
    spoken:
      "And your candidates database. Everyone who ever applied, searchable, with résumé, scores, and full history.",
  },
  {
    route: "/agents",
    selector: PAGE,
    side: "admin",
    title: "Agent Monitoring",
    text: "Every agent that just worked for you, screening, posting, shortlisting, interviewing, live here.",
    spoken:
      "Everything you watched is run by A.I. agents. Screening, posting, shortlisting, interviewing. This is where you watch them work, as they go.",
  },
  // ── Alex ──────────────────────────────────────────────────────────────────────
  {
    selector: '[data-tour="alex-orb"]',
    title: "And that's me!",
    text: "Say \"Hey Alex\" from any page and I'll do it by voice: move candidates, run agents, raise a role.",
    spoken:
      "And this, that's me. Just say, hey Alex, from any page, and I'll do it for you, by voice. Move candidates, run agents, raise a whole role.",
  },
  {
    title: "You're all set!",
    text: "That's the full journey, agents doing the work at every step. Back to your dashboard. Happy hiring!",
    spoken:
      "And that is the full journey, from raising a role to the hire, with the agents doing the work every step of the way. I'll take you back to your dashboard now. Happy hiring!",
  },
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
    text: "See this glowing star? Say \"Hey Alex\" any time and I'll help by voice: open your pipeline, move a candidate, or raise a requisition for you.",
    spoken:
      "And this glowing star, that's me! Just say, hey Alex, any time, and I'll help you by voice. Open your pipeline, move a candidate, or raise a requisition for you.",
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
  const STEPS = manager ? MANAGER_STEPS : HR_STEPS;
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
  const [muted, setMuted] = React.useState(false); // Alex's voice off
  const [paused, setPaused] = React.useState(false); // narration paused
  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const srcNodeRef = React.useRef<AudioBufferSourceNode | null>(null);
  const idxRef = React.useRef(0);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const actDone = React.useRef<Set<number>>(new Set());
  const mutedRef = React.useRef(false);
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

  // Mute silences Alex entirely; Pause freezes the current narration (and holds
  // the next lines) until resumed. Both just affect the voice; steps still
  // advance when you click Next.
  const toggleMute = React.useCallback(() => {
    setMuted((m) => {
      const nm = !m; mutedRef.current = nm;
      if (nm) stopVoice();
      else if (!pausedRef.current) { const s = STEPS[idxRef.current]; if (s) speak(s.spoken || s.text); }
      return nm;
    });
  }, [speak, stopVoice]);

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
    // Close Alex's microphone for the whole tour: it must not wake on the
    // narration, and an open mic on macOS ducks the narration to near-silence.
    // The flag covers an assistant that mounts after this event fires.
    (window as any).__alexTourOn = true;
    window.dispatchEvent(new CustomEvent("alex:pause-wake"));
    router.push("/dashboard");
    setPhase("intro");
  }, [router, unlockAudio]);

  const begin = React.useCallback(() => {
    unlockAudio(); // "Let's go" is a user gesture — unlock audio for the steps
    stopVoice();
    setIdx(0); idxRef.current = 0; actDone.current.clear();
    if (!manager) {
      resolved.chatReq = null; // the chat will create a fresh one during the walkthrough
      startDemoReq(); // pre-warm a fallback requisition in the background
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
    window.dispatchEvent(new CustomEvent("alex:resume-wake"));
    router.push("/dashboard"); // land back home when the demo ends
  }, [stopVoice, router]);

  // Public triggers + auto-start on login (no splash anymore — straight into Alex).
  const autoRef = React.useRef(false);
  React.useEffect(() => {
    const onStart = () => start();
    // Auto-start once per browser session, not on every page load — otherwise a
    // refresh or a deep link (/candidates/…) got thrown to the dashboard tour.
    const auto = () => {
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
    fetchTts(STEPS[0]?.spoken || STEPS[0]?.text); // warm the first step while the intro plays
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
    if (next) fetchTts(next.spoken || next.text);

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
        <button onClick={toggleMute} aria-label={muted ? "Unmute Alex" : "Mute Alex"}
          title={muted ? "Unmute" : "Mute"}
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
