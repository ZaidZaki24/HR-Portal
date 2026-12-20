import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Briefcase,
  Building2,
  ChevronDown,
  Compass,
  Download,
  FileText,
  HeartHandshake,
  LayoutGrid,
  Lightbulb,
  MessageSquareText,
  Quote,
  Repeat,
  Search,
  Sparkles,
  Tag,
  Target,
  TriangleAlert,
  UserRound,
  Wallet,
  X,
  Zap
} from "lucide-react";
import { api } from "../api.js";
import ReportNav from "./ReportNav.jsx";
import { Bar, Card, Label, LoadingState, ErrorState, Pill, StatusDot, gridVariants, itemVariants } from "./admin/ui.jsx";
import { statusMeta } from "./admin/derive.js";
import { band, bandMeta } from "./admin/ratingBands.js";

const CONSENT_LABEL = { shared: "Shared", declined: "Not shared", pending: "Not decided", nothing: "Nothing to say" };
const CONSENT_TONE = { shared: "emerald", declined: "zinc", pending: "amber", nothing: "zinc" };

/* The five deep-dive areas */
const AREAS = [
  { key: "job", title: "Job Itself & Work Responsibilities", short: "The job" },
  { key: "manager", title: "Line Manager & Work Relations", short: "Manager" },
  { key: "team", title: "Team & Culture", short: "Team" },
  { key: "growth", title: "Development & Total Rewards", short: "Growth & rewards" },
  { key: "env", title: "Work Environment & Ways of Work", short: "Environment" }
];

const SENTIMENTS = ["positive", "neutral", "difficult"];
const NOT_COVERED = "Not covered";

const FIELD_LABELS = {
  primaryCategory: "Primary reason", primarySubs: "Sub-reasons", biggestFactor: "Biggest factor",
  timelineWindow: "Decision window", tippingPoint: "Tipping point", exploredInternal: "Explored internal moves",
  exploredWhyNot: "Why not internally", couldChangeMind: "Could have been kept", couldChangeDetail: "What that would take",
  nps: "Recommendation score", npsReasons: "Score reasons", engagementTrend: "6-month trend",
  referFriend: "Would refer a friend", boomerang: "Open to rejoining", candor: "Candor",
  destMoveType: "Moving toward", destIndustry: "New industry", destCompany: "New employer",
  destJobTitle: "New job title", destCompRange: "Compensation change", destAttracted: "What attracted them",
  raisedWithHR: "Raised with HR", raisedResponse: "How HR responded", valued: "What they valued",
  likedLeast: "What they liked least", recommendManager: "Advice to manager", doBetter: "What to do better",
  additional: "Anything else", wouldReturn: "Would return", closingEmoji: "Parting emoji", farewellNote: "Farewell note"
};

function fieldLabel(name) {
  if (FIELD_LABELS[name]) return FIELD_LABELS[name];
  const w = String(name || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : "Unnamed field";
}

function isBlank(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

function truncate(text, max) {
  const s = String(text).trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.5 ? cut.slice(0, sp) : cut).trimEnd() + "…";
}

function fmtDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function fmtTime(iso) {
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function durationMins(a, b) {
  if (!a || !b) return null;
  const ms = new Date(b) - new Date(a);
  return ms > 0 ? Math.round(ms / 60000) : null;
}

const toneOf = r => ({ low: "bad", mixed: "mid", positive: "good" })[band(r)] || "mid";
const TONE = { bad: "rose", mid: "amber", good: "emerald", none: "zinc" };

const NC = () => <span className="italic text-zinc-300">{NOT_COVERED}</span>;

function Val({ v }) {
  return isBlank(v) ? <NC /> : <>{String(v)}</>;
}

function KV({ k, v, strong, wide, children }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <Label className="block">{k}</Label>
      <div className={`mt-1 text-sm ${strong ? "font-semibold text-zinc-900" : "text-zinc-600"}`}>{children !== undefined ? children : <Val v={v} />}</div>
    </div>
  );
}

function Tags({ items }) {
  if (isBlank(items)) return <NC />;
  const list = Array.isArray(items) ? items : [items];
  return (
    <div className="flex flex-wrap gap-1.5">
      {list.filter(x => !isBlank(x)).map((x, i) => (
        <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-zinc-600" key={`${x}-${i}`}>
          {String(x)}
        </span>
      ))}
    </div>
  );
}

function Fold({ label, count, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="glass-tile rounded-2xl">
      <button type="button" className="flex w-full items-center gap-2 px-5 py-4 text-left text-sm font-semibold text-zinc-700" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <ChevronDown size={16} className={`text-zinc-400 transition ${open ? "rotate-180" : ""}`} />
        <span>{open ? `Hide ${label}` : `Show ${label}`}</span>
        {count != null && <span className="ml-auto rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-zinc-500 ring-1 ring-slate-200">{count}</span>}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="border-t border-slate-100 px-5 py-5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Section({ title, lead, children, id }) {
  return (
    <Card className="!p-6 sm:!p-7" lift={false} id={id}>
      <div className="mb-5">
        <h3 className="text-base font-semibold text-zinc-800">{title}</h3>
        {lead && <p className="mt-0.5 text-sm text-zinc-400">{lead}</p>}
      </div>
      {children}
    </Card>
  );
}

/* Individual Area Breakdown Card with Expandable Menu */
function AreaBreakdownCard({ item }) {
  const [expanded, setExpanded] = useState(false);
  const rating = item.rating;
  const tone = rating === null ? "none" : toneOf(rating);
  const verdictLabel = bandMeta(rating).label;

  return (
    <div className={`rounded-2xl border bg-white/50 p-5 ${tone === "bad" ? "border-rose-200/70" : "border-white/70"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-zinc-800">{item.title}</h4>
          <p className="mt-1 text-xs text-zinc-400">{item.row?.direction || "Self-rated experience"}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-2xl font-bold tracking-tight text-zinc-900">
            {rating !== null ? (
              <>
                {rating}
                <span className="text-sm font-medium text-zinc-400">/10</span>
              </>
            ) : (
              "—"
            )}
          </p>
          <Pill tone={TONE[tone]} className="mt-1">{verdictLabel}</Pill>
        </div>
      </div>

      <div className="mt-4">
        <Bar pct={rating !== null ? Math.min(100, Math.max(5, (rating / 10) * 100)) : 0} tone={TONE[tone]} />
      </div>

      {item.row?.factors && !isBlank(item.row.factors) && (
        <div className="mt-4">
          <Tags items={item.row.factors} />
        </div>
      )}

      {item.row?.note && (
        <div className="mt-4">
          <button
            type="button"
            className="flex items-center gap-1.5 text-xs font-semibold text-ember-600 hover:text-ember-700"
            onClick={() => setExpanded(e => !e)}
            aria-expanded={expanded}
          >
            <ChevronDown size={14} className={`transition ${expanded ? "rotate-180" : ""}`} />
            {expanded ? "Hide employee comments" : "Show employee comments"}
            <span className="font-medium text-zinc-400">· verbatim</span>
          </button>
          {expanded && <p className="mt-2 rounded-xl bg-white/55 px-4 py-3 text-sm italic leading-relaxed text-zinc-600">“{item.row.note}”</p>}
        </div>
      )}
    </div>
  );
}

function Readout({ label, pill, pillTone, value, valueTone, sub }) {
  const valueClass = valueTone === "rose" ? "text-rose-500" : valueTone === "emerald" ? "text-emerald-600" : "text-zinc-900";
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <Pill tone={pillTone}>{pill}</Pill>
      </div>
      <p className={`mt-3 text-4xl font-bold tracking-tight ${valueClass}`}>{value}</p>
      <p className="mt-1 text-sm text-zinc-400">{sub}</p>
    </Card>
  );
}

const outOfTen = n => (
  <>
    {n}
    <span className="text-lg font-medium text-zinc-400">/10</span>
  </>
);

export default function AdminProfile({ token, id, onBack, embedded = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("overview");
  const [transcriptFilter, setTranscriptFilter] = useState("all");
  const [transcriptSearch, setTranscriptSearch] = useState("");

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    api.adminInterview(token, id)
      .then(res => live && setData((res && res.interview) || null))
      .catch(e => live && setError(e.message || "Request failed"));
    return () => { live = false; };
  }, [token, id]);

  // inside the person's record page the page's own breadcrumb is the way back
  const back = embedded ? null : (
    <button
      type="button"
      onClick={onBack}
      className="mb-5 inline-flex items-center gap-2 rounded-full glass px-4 py-2 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-900 hover:text-white"
    >
      <ArrowLeft size={15} /> Back to all interviews
    </button>
  );

  if (error) {
    return (
      <div>
        {back}
        <ErrorState title="Couldn't load this interview" message={error} />
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        {back}
        <LoadingState label="Loading interview insights…" />
      </div>
    );
  }

  const reason = data.reason || {}, tl = data.timeline || {}, rec = data.recommendation || {};
  const eng = data.engagement || {}, dest = data.destination || {}, closing = data.closing || {};
  const comp = data.completeness || {}, prog = data.progress || {};
  const deep = Array.isArray(data.deepdive) ? data.deepdive : [];
  const consent = Array.isArray(data.consent) ? data.consent : [];
  const ranked = (Array.isArray(data.rankedReasons) ? data.rankedReasons : []).slice().sort((a, b) => (a.rank || 0) - (b.rank || 0));
  const sentiment = SENTIMENTS.includes(data.dominantSentiment) ? data.dominantSentiment : "unknown";

  const areaRows = AREAS.map(a => {
    const hit = deep.find(d => d && d.categoryKey === a.key);
    return { ...a, title: (hit && hit.title) || a.title, row: hit || null, rating: hit && typeof hit.rating === "number" ? hit.rating : null };
  });
  const rated = areaRows.filter(a => a.rating !== null).sort((a, b) => a.rating - b.rating);
  const unrated = areaRows.filter(a => a.rating === null);
  const ordered = [...rated, ...unrated];
  const worst = rated[0] || null;
  const best = rated.length > 1 ? rated[rated.length - 1] : null;
  // same rule as the list (backend/src/ratingBands.js): a disclosure, or any area rated low
  const atRisk = Boolean(data.isFlagged) || rated.some(a => band(a.rating) === "low");

  const headline = !isBlank(reason.biggestFactor)
    ? reason.biggestFactor
    : !isBlank(reason.primaryCategoryLabel) ? reason.primaryCategoryLabel : "Reason not captured";

  const mins = durationMins(data.startedAt, data.completedAt);

  const leadBits = [];
  if (!isBlank(reason.primaryCategoryLabel)) leadBits.push(reason.primaryCategoryLabel);
  if (!isBlank(tl.timelineWindow)) leadBits.push(`decision formed over ${String(tl.timelineWindow).toLowerCase()}`);
  if (!isBlank(eng.engagementTrend)) leadBits.push(`engagement ${String(eng.engagementTrend).toLowerCase()}`);

  const quotes = [
    { title: "What they valued most", text: closing.valued, icon: Sparkles, tone: "emerald" },
    { title: "What they liked least", text: closing.likedLeast, icon: Zap, tone: "rose" },
    { title: "Advice to line manager", text: closing.recommendManager, icon: Lightbulb, tone: "amber" },
    { title: "What JazzWorld could do better", text: closing.doBetter, icon: Building2, tone: "ember" },
    { title: "Anything else", text: closing.additional, icon: FileText, tone: "zinc" }
  ].filter(q => !isBlank(q.text));

  const destinationTiles = [
    { k: "Moving toward", v: dest.destMoveType, icon: Briefcase },
    { k: "New industry", v: dest.destIndustry, icon: Building2 },
    { k: "Compensation change", v: dest.destCompRange, icon: Wallet },
    { k: "New employer", v: dest.destCompany, icon: Target },
    { k: "New job title", v: dest.destJobTitle, icon: Tag },
    { k: "What attracted them", v: dest.destAttracted, icon: Sparkles },
    { k: "Would return", v: closing.wouldReturn, icon: Repeat },
    { k: "Open to rejoining", v: eng.boomerang, icon: HeartHandshake },
    { k: "Would refer a friend", v: eng.referFriend, icon: UserRound }
  ].filter(t => !isBlank(t.v));

  const exportChatToCSV = () => {
    if (!Array.isArray(data.transcript) || data.transcript.length === 0) return;
    // Interviews in another language also export the English line HR reads.
    const translated = data.transcript.some(t => t.textEn);
    let csv = translated ? "Role,Topic,Sentiment,Time,Text,English\n" : "Role,Topic,Sentiment,Time,Text\n";
    // A cell starting with = + - @ (or a tab/return) would run as a formula in Excel,
    // so it gets a leading apostrophe; quotes are doubled as CSV requires.
    const cell = v => {
      let s = String(v == null ? "" : v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    data.transcript.forEach(t => {
      const role = t.role === "ai" ? "Jazzmin" : "Employee";
      const topic = t.role === "ai" ? (t.topicLabel || t.topic || "") : "";
      const sent = t.role === "employee" ? (t.sentiment || "") : "";
      const time = fmtTime(t.createdAt) || "";
      const english = translated ? `,${cell(t.textEn)}` : "";
      csv += `${cell(role)},${cell(topic)},${cell(sent)},${cell(time)},${cell(t.text)}${english}\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `interview_${data.shortId || data.id}_chat.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const navSections = [
    { id: "overview", label: "Overview", icon: LayoutGrid },
    { id: "experience", label: "Experience", icon: Search, count: "5" },
    { id: "retention", label: "Retention", icon: Target },
    { id: "feedback", label: "Feedback", icon: Quote, count: quotes.length ? `${quotes.length}` : undefined },
    { id: "next", label: "Next chapter", icon: Compass },
    { id: "transcript", label: "Transcript", icon: MessageSquareText, count: data.transcript?.length ? `${data.transcript.length}` : undefined },
    { id: "all", label: "View all", icon: FileText }
  ];

  const turnsList = Array.isArray(data.transcript) ? data.transcript : [];
  const filteredTurns = turnsList.filter(t => {
    if (transcriptFilter === "ai" && t.role !== "ai") return false;
    if (transcriptFilter === "employee" && t.role !== "employee") return false;
    if (transcriptSearch.trim()) {
      const q = transcriptSearch.toLowerCase();
      const txt = `${t.text || ""} ${t.textEn || ""}`.toLowerCase();
      const topic = (t.topicLabel || t.topic || "").toLowerCase();
      return txt.includes(q) || topic.includes(q);
    }
    return true;
  });

  const isSavable = !isBlank(tl.couldChangeMind) && /^(yes|maybe)/i.test(String(tl.couldChangeMind));
  const status = statusMeta(data.status);
  const sentimentTone = sentiment === "positive" ? "emerald" : sentiment === "difficult" ? "rose" : sentiment === "neutral" ? "amber" : "zinc";
  const show = tab => activeTab === tab || activeTab === "all";

  return (
    <motion.div variants={gridVariants} initial="hidden" animate="show">
      {back}

      {/* Hero (the record page already has the headline, so not when embedded) */}
      {!embedded && (
      <Card className="!p-7 sm:!p-8" lift={false}>
        {data.isFlagged && (
          <div className="mb-5 flex items-center gap-3 rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-600">
            <TriangleAlert size={16} className="shrink-0" />
            <span>Critical alert:</span>
            <span className="font-medium">{data.flagReason || "Incident flagged during interview"}</span>
          </div>
        )}
        <Label>
          Exit interview · #{data.shortId || String(data.id || "").slice(0, 8)}
          {data.employeeName ? ` · ${data.employeeName}` : ""}
          {data.employeeEmail ? ` (${data.employeeEmail})` : ""}
          {data.language && data.language !== "en" ? ` · Conducted in ${data.languageName}` : ""}
          {fmtDate(data.startedAt) && <> · {fmtDate(data.startedAt)}</>}
          {data.activeDurationSeconds != null ? (
            <> · {Math.floor(data.activeDurationSeconds / 60)}m {data.activeDurationSeconds % 60}s active dialogue</>
          ) : mins != null ? (
            <> · {mins} min conversation</>
          ) : null}
        </Label>
        <h1 className="mt-3 max-w-4xl text-3xl font-bold leading-tight tracking-tight text-zinc-900 sm:text-4xl">{headline}</h1>
        {leadBits.length > 0 && <p className="mt-2 text-base text-zinc-500">{leadBits.join(" · ")}.</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Pill tone={status.tone} dot>{status.label}</Pill>
          <Pill tone={sentimentTone} dot className="capitalize">{sentiment === "unknown" ? "Tone N/A" : `${sentiment} tone`}</Pill>
          {atRisk && <Pill tone="rose"><TriangleAlert size={11} /> At-risk exit</Pill>}
          {!isBlank(eng.candor) && <Pill tone="emerald">{eng.candor} candor</Pill>}
        </div>
      </Card>
      )}

      {/* KPI readouts */}
      {!embedded && (
      <motion.div variants={gridVariants} className="mt-5 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <Readout
          label="Weakest area"
          pill={worst ? bandMeta(worst.rating).label : "N/A"}
          pillTone={worst ? bandMeta(worst.rating).tone : "zinc"}
          value={worst && worst.rating != null ? outOfTen(worst.rating) : "—"}
          valueTone={worst && band(worst.rating) === "low" ? "rose" : undefined}
          sub={worst ? worst.short : "No ratings given"}
        />
        <Readout
          label="Strongest area"
          pill={best ? bandMeta(best.rating).label : "N/A"}
          pillTone="emerald"
          value={best && best.rating != null ? outOfTen(best.rating) : "—"}
          valueTone={best && band(best.rating) === "positive" ? "emerald" : undefined}
          sub={best ? best.short : rated.length === 1 ? "Only one area rated" : "No ratings given"}
        />
        <Readout
          label="Would recommend"
          pill={rec.nps == null ? "N/A" : rec.nps >= 9 ? "Promoter" : rec.nps >= 7 ? "Passive" : "Detractor"}
          pillTone={rec.nps != null ? (rec.nps >= 9 ? "emerald" : rec.nps <= 6 ? "rose" : "amber") : "zinc"}
          value={rec.nps != null ? outOfTen(rec.nps) : "—"}
          valueTone={rec.nps != null ? (rec.nps >= 9 ? "emerald" : rec.nps <= 6 ? "rose" : undefined) : undefined}
          sub={rec.nps != null ? (rec.nps >= 9 ? "High employee advocacy" : "Reluctant to recommend") : "Not covered"}
        />
        <Readout
          label="Completeness"
          pill="Verified"
          pillTone="emerald"
          value={comp.total ? `${comp.captured ?? 0}/${comp.total}` : "—"}
          sub={prog.total ? `${prog.done ?? 0} of ${prog.total} core topics covered` : "Fields recorded"}
        />
      </motion.div>
      )}

      <ReportNav sections={navSections} activeTab={activeTab} onSelectTab={setActiveTab} />

      <div className="space-y-5">
        {/* 1. Overview */}
        {show("overview") && (
          <>
            {!isBlank(tl.tippingPoint) && (
              <Section title="What made the decision" lead="The moment they point to when leaving stopped being hypothetical." id="p-decision">
                <blockquote className="relative rounded-2xl bg-gradient-to-br from-ember-50/80 to-white/40 px-6 py-5">
                  <Quote size={28} className="absolute right-5 top-4 text-ember-200" />
                  <p className="max-w-3xl text-xl font-medium leading-relaxed tracking-tight text-zinc-800">“{tl.tippingPoint}”</p>
                  <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-ember-600">
                    Tipping point{!isBlank(tl.timelineWindow) && <> · building over {String(tl.timelineWindow).toLowerCase()}</>}
                  </p>
                </blockquote>
              </Section>
            )}

            {consent.length > 0 && (
              <Section
                title="What they chose to pass on"
                lead="Their answers to the closing questions. Only lines marked Shared may ever leave HR, and only word for word."
                id="p-consent"
              >
                <div className="grid gap-3 md:grid-cols-2">
                  {consent.map(n => (
                    <div key={n.audience} className="rounded-xl border border-slate-100 bg-white/60 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">For {n.audience === "manager" ? "their manager" : "leadership"}</span>
                        <Pill tone={CONSENT_TONE[n.status] || "zinc"}>{CONSENT_LABEL[n.status] || n.status}</Pill>
                      </div>
                      {n.status === "nothing" ? (
                        <p className="mt-2 text-sm text-zinc-400">Nothing to pass on.</p>
                      ) : (
                        <>
                          <p className="mt-2 text-sm font-medium leading-relaxed text-zinc-800" lang={data.language || "en"} dir="auto">
                            “{n.text}”
                          </p>
                          {n.textEn && n.textEn !== n.text && <p className="mt-1.5 text-sm text-zinc-500" lang="en">{n.textEn}</p>}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {!isBlank(data.farewellNote) && (
              <Section title="The note they were sent" lead="AI-generated personal farewell note delivered upon completion." id="p-note">
                <div className="relative overflow-hidden rounded-2xl bg-zinc-900 px-7 py-6 text-white">
                  <span className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-ember-500/25 blur-2xl" aria-hidden="true" />
                  <Quote size={26} className="text-ember-400" />
                  <p className="relative mt-3 max-w-3xl text-lg leading-relaxed" lang={data.language || "en"} dir="auto">{data.farewellNote}</p>
                  {data.farewellNoteEn && (
                    <p className="relative mt-3 max-w-3xl border-t border-white/15 pt-3 text-base leading-relaxed text-white/75" lang="en">
                      <span className="me-1.5 text-[10px] font-bold uppercase tracking-wider text-white/45">English</span>
                      {data.farewellNoteEn}
                    </p>
                  )}
                  <p className="relative mt-4 text-xs font-medium text-white/50">JazzWorld People Experience · delivered by Jazzmin</p>
                </div>
              </Section>
            )}

            {activeTab === "overview" && isBlank(tl.tippingPoint) && !consent.length && isBlank(data.farewellNote) && (
              <Section title="Overview">
                <p className="text-sm text-zinc-400">No tipping point, closing message or farewell note was captured for this interview. See the other tabs for what was recorded.</p>
              </Section>
            )}
          </>
        )}

        {/* 2. Experience */}
        {show("experience") && (
          <Section
            title="Where the experience broke down"
            lead={
              worst
                ? `Ranked weakest first. ${worst.short} scored ${worst.rating}/10${best && best.key !== worst.key ? `, against ${best.rating}/10 for ${best.short.toLowerCase()}` : ""}.`
                : "Self-rated 1–10 across the five core areas of the employee experience."
            }
            id="p-experience"
          >
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {ordered.map(item => (
                <AreaBreakdownCard key={item.key} item={item} />
              ))}
            </div>
          </Section>
        )}

        {/* 3. Retention */}
        {show("retention") && (
          <>
            <Section title="Could we have kept them?" lead="The retention question and actionable diagnostic signals." id="p-retention">
              <div className="flex flex-wrap items-center gap-3">
                <Pill tone={isSavable ? "ember" : "zinc"} className="!px-3 !py-1.5 !text-sm">
                  {isSavable ? "Preventable exit, could have been kept" : "Non-preventable exit"}
                </Pill>
                <span className="text-sm text-zinc-500">
                  Answer: <b className="text-zinc-800">{tl.couldChangeMind || "Not reached"}</b>
                </span>
              </div>

              {!isBlank(tl.couldChangeDetail) && (
                <p className="mt-4 rounded-xl border-l-4 border-ember-400 bg-ember-50/60 px-5 py-4 text-base italic leading-relaxed text-zinc-700">“{tl.couldChangeDetail}”</p>
              )}

              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl glass-tile p-4">
                  <Label className="block">Explored internal move</Label>
                  <p className="mt-1.5 text-sm font-semibold text-zinc-800">{tl.exploredInternal || "Not covered"}</p>
                </div>
                <div className="rounded-xl glass-tile p-4">
                  <Label className="block">Raised with HR or manager</Label>
                  <p className="mt-1.5 text-sm font-semibold text-zinc-800">{dest.raisedWithHR || "No"}</p>
                </div>
                {!isBlank(tl.exploredWhyNot) && (
                  <div className="rounded-xl glass-tile p-4">
                    <Label className="block">What blocked the move</Label>
                    <p className="mt-1.5 text-sm text-zinc-700">{tl.exploredWhyNot}</p>
                  </div>
                )}
                {!isBlank(dest.raisedResponse) && (
                  <div className="rounded-xl glass-tile p-4">
                    <Label className="block">HR / manager response</Label>
                    <p className="mt-1.5 text-sm text-zinc-700">{dest.raisedResponse}</p>
                  </div>
                )}
              </div>
            </Section>

            {ranked.length > 0 && (
              <Section title="What mattered most" lead="Their own ordering of the reasons for leaving, most critical first." id="p-priorities">
                <ol className="space-y-2.5">
                  {ranked.map((r, i) => (
                    <li className="flex items-center gap-4 glass-tile rounded-xl px-4 py-3" key={i}>
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                          i === 0 ? "bg-gradient-to-br from-ember-400 to-ember-500 text-white" : "bg-slate-100 text-zinc-600"
                        }`}
                      >
                        {r.rank ?? i + 1}
                      </span>
                      <span className="text-sm font-medium text-zinc-800">{r.reasonText}</span>
                    </li>
                  ))}
                </ol>
              </Section>
            )}
          </>
        )}

        {/* 4. Feedback */}
        {show("feedback") && (
          <Section title="Unfiltered feedback" lead="Verbatim words captured directly during the conversational interview." id="p-feedback">
            {quotes.length ? (
              <div className="grid gap-4 md:grid-cols-2">
                {quotes.map((q, i) => {
                  const Icon = q.icon;
                  return (
                    <div key={i} className="glass-tile rounded-2xl p-5">
                      <div className="flex items-center gap-2.5">
                        <span className="rounded-lg bg-slate-100 p-1.5 text-zinc-600"><Icon size={15} /></span>
                        <span className="text-sm font-semibold text-zinc-800">{q.title}</span>
                        <StatusDot tone={q.tone} className="ml-auto" />
                      </div>
                      <p className="mt-3 text-sm italic leading-relaxed text-zinc-600">“{q.text}”</p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-zinc-400">The interview ended before this part.</p>
            )}
          </Section>
        )}

        {/* 5. Next chapter */}
        {show("next") && (
          <Section title="Where they're going" lead="Destination role and standing signals on brand advocacy and boomerang potential." id="p-next">
            {destinationTiles.length ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {destinationTiles.map((t, i) => {
                  const Icon = t.icon;
                  return (
                    <div key={i} className="flex items-start gap-3 rounded-xl glass-tile p-4">
                      <span className="rounded-lg bg-white p-2 text-ember-500 shadow-sm ring-1 ring-slate-100"><Icon size={15} /></span>
                      <span className="min-w-0">
                        <Label className="block">{t.k}</Label>
                        <span className="mt-1 block text-sm font-semibold text-zinc-800">{t.v}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-zinc-400">No destination details were captured.</p>
            )}
          </Section>
        )}

        {/* 6. Transcript & audit */}
        {show("transcript") && (
          <Section title="Full record & conversation audit" lead="Verifiable transcript and captured data fields for compliance and auditing." id="p-source">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex min-w-[220px] flex-1 items-center gap-2 glass rounded-full px-4 py-2 transition focus-within:border-zinc-900">
                <Search size={15} className="shrink-0 text-zinc-400" />
                <input
                  type="text"
                  placeholder="Filter dialogue by keyword…"
                  value={transcriptSearch}
                  onChange={e => setTranscriptSearch(e.target.value)}
                  className="w-full bg-transparent text-sm outline-none placeholder:text-zinc-400 focus-visible:ring-0 focus-visible:ring-offset-0"
                />
                {transcriptSearch && (
                  <button type="button" onClick={() => setTranscriptSearch("")} className="text-zinc-400 hover:text-zinc-700" aria-label="Clear filter">
                    <X size={14} />
                  </button>
                )}
              </div>

              <label className="relative">
                <span className="sr-only">Speaker</span>
                <select
                  value={transcriptFilter}
                  onChange={e => setTranscriptFilter(e.target.value)}
                  className="cursor-pointer appearance-none glass rounded-full py-2 pl-4 pr-9 text-sm font-medium text-zinc-700 outline-none"
                >
                  <option value="all">All speakers</option>
                  <option value="ai">Jazzmin only</option>
                  <option value="employee">Employee only</option>
                </select>
                <ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              </label>

              <button
                type="button"
                onClick={exportChatToCSV}
                className="inline-flex items-center gap-2 rounded-full bg-zinc-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-zinc-800"
              >
                <Download size={15} /> Export CSV
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {filteredTurns.length ? (
                filteredTurns.map((t, i) => {
                  const ai = t.role === "ai";
                  return (
                    <div className={`flex gap-3 ${ai ? "" : "flex-row-reverse"}`} key={i}>
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                          ai ? "bg-gradient-to-br from-ember-400 to-ember-500 text-white" : "bg-slate-100 text-zinc-600"
                        }`}
                        aria-hidden="true"
                      >
                        {ai ? "JZ" : "EM"}
                      </span>
                      <div className={`max-w-[78%] rounded-2xl px-4 py-3 ${ai ? "rounded-tl-md bg-white/60 ring-1 ring-white/80" : "rounded-tr-md bg-zinc-900 text-white"}`}>
                        <div className={`mb-1 flex flex-wrap items-center gap-2 text-[11px] ${ai ? "text-zinc-400" : "text-white/50"}`}>
                          <span className={`font-semibold ${ai ? "text-zinc-600" : "text-white/80"}`}>{ai ? "Jazzmin (AI interviewer)" : "Employee"}</span>
                          {ai
                            ? !isBlank(t.topicLabel || t.topic) && <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-zinc-500 ring-1 ring-slate-200">{t.topicLabel || t.topic}</span>
                            : t.topic === "off_topic"
                            ? <span className="rounded-full bg-amber-400/20 px-2 py-0.5 font-semibold text-amber-200">{t.topicLabel}</span>
                            : !isBlank(t.sentiment) && (
                                <span className="flex items-center gap-1 capitalize">
                                  <StatusDot tone={t.sentiment === "positive" ? "emerald" : t.sentiment === "difficult" ? "rose" : "amber"} className="h-1.5 w-1.5" />
                                  {t.sentiment}
                                </span>
                              )}
                          {fmtTime(t.createdAt) && <span>{fmtTime(t.createdAt)}</span>}
                        </div>
                        <p className="text-sm leading-relaxed" lang={data.language || "en"} dir="auto">{t.text}</p>
                        {/* HR reads English: the translation made at the end of the interview */}
                        {t.textEn && (
                          <p className={`mt-2 border-t pt-2 text-sm leading-relaxed ${ai ? "border-slate-200/70 text-zinc-500" : "border-white/15 text-white/70"}`} lang="en">
                            <span className={`me-1.5 text-[10px] font-bold uppercase tracking-wider ${ai ? "text-zinc-400" : "text-white/45"}`}>English</span>
                            {t.textEn}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="py-6 text-center text-sm text-zinc-400">No matching conversation turns found.</p>
              )}
            </div>

            <div className="mt-6">
              <Fold label="the complete field record" count={comp.total ? `${comp.captured}/${comp.total} captured` : undefined}>
                <div className="grid gap-5 sm:grid-cols-2">
                  <KV k="Primary category" v={reason.primaryCategoryLabel || reason.primaryCategory} strong />
                  <KV k="Biggest single factor" v={reason.biggestFactor} strong />
                  <KV k="Sub-reasons" wide><Tags items={reason.primarySubs} /></KV>
                  <KV k="Decision window" v={tl.timelineWindow} strong />
                  <KV k="Tipping point" v={tl.tippingPoint} wide />
                  <KV k="Recommendation score" v={rec.nps != null ? `${rec.nps}/10` : null} strong />
                  <KV k="What shaped that score" wide><Tags items={rec.npsReasons} /></KV>
                  <KV k="6-month engagement trend" v={eng.engagementTrend} strong />
                  <KV k="Candor in this interview" v={eng.candor} strong />
                  <KV k="Parting emoji" v={closing.closingEmoji} strong />
                </div>
                {!isBlank(comp.missing) && (
                  <div className="mt-5 border-t border-slate-100 pt-4">
                    <Label className="block">Never came up ({comp.missing.length})</Label>
                    <p className="mt-1.5 text-sm text-zinc-500">{comp.missing.map(fieldLabel).join(" · ")}</p>
                  </div>
                )}
              </Fold>
            </div>
          </Section>
        )}
      </div>
    </motion.div>
  );
}
