/* The exit record page (Tazeen's "Exit — one leaver"), built on the server, already
   redacted for the reader: the headline, four KPI tiles, how it happened, why (in
   their words and ours), what would have kept them, the pattern, the line for the
   manager, and what's folded away. The manager signal is restricted: the page only
   says it exists; reading it is a separate, audited call. */
const tx = require("./taxonomy");
const { buildFacts, buildKpis, buildTimeline, toDate, dayMonth, duration } = require("./facts");
const { entityName } = require("../hr/entities");
const { DISCLOSURE_LINE: DISCLOSURE_NOTE } = require("../access");
const { language: languageOf } = require("../languages");

const firstName = n => (String(n || "").trim().split(/\s+/)[0] || null);
const initialName = n => {
  const parts = String(n || "").trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0] || "Anonymous leaver";
};

function consentView(notes, audience) {
  const n = (notes || []).find(x => x.audience === audience);
  if (!n || n.status === "routed_er") return { status: "none", line: null, note: audience === "manager" ? "Nothing to pass on." : "" };
  if (n.status === "shared") return { status: "shared", line: n.textEn || n.text, original: n.text !== n.textEn ? n.text : null, delivered: n.deliveredAt ? `Sent ${dayMonth(new Date(n.deliveredAt))} by ${n.deliveredBy}` : null, note: "Consented. The only attributable line the manager sees." };
  if (n.status === "declined") return { status: "declined", line: null, note: "They chose not to share anything with their manager." };
  if (n.status === "nothing") return { status: "nothing", line: null, note: "They had nothing to pass on." };
  return { status: "pending", line: null, note: "They haven't decided yet." };
}

function patternView(alerts, f, exit) {
  const a = alerts.find(x => ["team_repeat", "team_spike", "mgr_threshold", "dest_cluster"].includes(x.rule)) || alerts[0];
  if (a) return { text: a.title.endsWith(".") ? a.title : `${a.title}.`, alertId: a.id, status: a.status };
  return null;
}

/**
 * @param {object} p
 * @param {object} p.interview  Interview with messages, consentNotes
 * @param {object} p.codingRow  latest ExitCoding or null
 * @param {object} p.hr         { employee, events, separation, cycles }
 * @param {object[]} p.alerts   alerts that count this exit
 * @param {object} p.teamPattern optional computed pattern line
 */
function buildRecord({ interview, codingRow, hr, alerts = [], teamPattern = null }) {
  const { employee, events = [], separation, cycles = [] } = hr || {};
  const data = codingRow ? codingRow.data : null;
  const coding = data ? data.coding : null;
  const diagnosis = data ? data.diagnosis : null;
  const f = buildFacts({ interview, coding: coding || {}, employee, events, separation, cycles });
  const name = (employee && employee.name) || interview.employeeName || null;
  const ent = (employee && employee.entityCode) || interview.entityCode;
  const lang = interview.language || "en";

  const messages = (interview.messages || []).filter(m => m.visibility !== "er_only");
  const start = new Date(interview.startedAt).getTime();
  const bySeq = new Map(messages.map(m => [m.seq, m]));
  const minuteOf = seq => {
    const m = bySeq.get(seq);
    return m ? Math.max(0, Math.round((new Date(m.createdAt).getTime() - start) / 60000)) : null;
  };
  const withMinute = e => ({ ...e, minute: minuteOf(e.m), original: lang !== "en" && bySeq.get(e.m) ? bySeq.get(e.m).text : null });

  const minutes = interview.activeDurationSeconds ? Math.max(1, Math.round(interview.activeDurationSeconds / 60)) : null;
  const L = lang !== "en" ? languageOf(lang) : null;
  const interviewLine = [
    `Interviewed${L ? ` in ${L.name}` : ""} on ${dayMonth(new Date(interview.completedAt || interview.startedAt))}${minutes ? `, ${minutes} minutes` : ""}`,
    f.lastDay ? `last day ${dayMonth(f.lastDay)}` : null
  ].filter(Boolean).join(" · ");

  const drivers = coding
    ? coding.drivers.map(d => ({ code: d.code, label: tx.driverLabel(d.code), pushPull: d.pushPull, controllable: d.controllable, confidence: d.confidence, summary: d.summary, evidence: d.evidence.map(withMinute) }))
    : [];
  const verbatims = coding ? coding.verbatims.map(withMinute) : [];
  const topCodes = drivers.slice(0, 2).map(d => d.code);
  const quotes = [...verbatims.filter(v => topCodes.includes(v.code) && !v.positive), ...drivers.slice(0, 2).map(d => d.evidence[0]).filter(Boolean)]
    .filter((q, i, all) => q && all.findIndex(x => x.quote === q.quote) === i)
    .slice(0, 2);

  const timeline = buildTimeline(f, { employee, events, coding: coding || {} });
  // Two kinds of note. dataQuality is for HR — how complete this record's own data
  // is — and goes to the browser. internalDataQuality is how the AI drafted it (which
  // model, the fixed template, quotes it dropped): backend design detail that reveals
  // the AI pipeline and only helps someone craft model-specific prompt injection, so
  // redactForClient strips it before the record leaves the server. The record keeps
  // both for server-side callers (e.g. the assistant).
  const dataQuality = [];
  const internalDataQuality = [];
  if (!employee) dataQuality.push("No HR record matched yet, so grade, ratings, promotion and pay dates are missing.");
  if (employee && !separation) dataQuality.push("HR hasn't uploaded this person's separation (resignation date, regrettable).");
  if (data && data.diagnosisFacts && JSON.stringify(data.diagnosisFacts) !== JSON.stringify(f.facts.map(x => x.text))) internalDataQuality.push("The HR data changed after the headline was written; it is being rewritten.");
  if (codingRow && /^groq/.test(codingRow.model || "")) internalDataQuality.push("Coded by the backup AI model; treat confidence with care.");
  if (data && data.dropped && data.dropped.length) internalDataQuality.push(`${data.dropped.length} quote${data.dropped.length === 1 ? "" : "s"} the AI offered didn't match the transcript and ${data.dropped.length === 1 ? "was" : "were"} left out.`);
  if (diagnosis && diagnosis.template) internalDataQuality.push("The headline is the fixed template: the AI's draft didn't check out against the facts.");

  return {
    id: interview.id,
    visibility: ent ? `Visible to ${entityName(ent)} HR and Group P&O only` : "Visible to Group P&O only",
    breadcrumb: [ent ? entityName(ent) : "Unassigned", employee && (employee.department || employee.team)].filter(Boolean).join(" · "),
    person: {
      name,
      shortName: initialName(name),
      firstName: firstName(name),
      jobTitle: employee ? employee.jobTitle : null,
      grade: employee ? employee.grade : null,
      team: employee ? employee.team : null,
      tenure: employee && employee.hireDate ? duration(toDate(employee.hireDate), f.lastDay || f.ref) : interview.employeeTenure ? `${interview.employeeTenure} years` : null
    },
    regrettable: separation ? separation.regrettable : null,
    criticalRole: employee ? employee.criticalRole : false,
    interviewLine,
    status: { coding: interview.codingStatus || (codingRow ? "done" : "pending"), error: interview.codingError || null },
    headline: diagnosis ? diagnosis.headline : null,
    kpis: coding ? buildKpis(f, coding) : [],
    timeline: { ...timeline, note: diagnosis && diagnosis.timelineNote ? diagnosis.timelineNote : null },
    drivers,
    statedNote: (diagnosis && diagnosis.statedNote) || (coding && ["high", "medium"].includes(coding.gap.level) ? coding.gap.note : null),
    gap: coding ? coding.gap.level : null,
    stayed: coding
      ? { title: (diagnosis && diagnosis.stayedTitle) || tx.leverLabel(coding.wouldHaveStayed.lever), note: (diagnosis && diagnosis.stayedNote) || coding.wouldHaveStayed.detail || "", lever: coding.wouldHaveStayed.lever, leverLabel: tx.leverLabel(coding.wouldHaveStayed.lever) }
      : null,
    quotes,
    pattern: patternView(alerts, f) || teamPattern,
    forManager: consentView(interview.consentNotes, "manager"),
    forLeadership: consentView(interview.consentNotes, "leadership"),
    managerEmailKnown: Boolean(employee && employee.managerEmail),
    folded: coding
      ? {
          managerSignal: Object.values(coding.managerSignal).some(v => v && v !== "unknown"),
          allQuotes: verbatims,
          destination: coding.destination,
          alumni: coding.alumni,
          counterOffer: f.counterOffer,
          candour: coding.candour && { ...coding.candour, deflections: (coding.candour.deflections || []).map(d => ({ ...d, minute: minuteOf(d.m) })) },
          topicsDeclined: coding.topicsDeclined,
          redFlags: interview.isFlagged ? DISCLOSURE_NOTE : "None"
        }
      : null,
    facts: f.facts,
    coding: codingRow ? { version: codingRow.version, source: codingRow.source, model: codingRow.model, at: codingRow.createdAt, promptVersion: codingRow.promptVersion } : null,
    dataQuality,
    internalDataQuality,
    transcript: messages.map(m => ({ seq: m.seq, role: m.role, text: m.text, textEn: m.textEn, minute: minuteOf(m.seq) }))
  };
}

/* The browser-safe view of a record. buildRecord produces the full record for
   server-side callers; the HTTP layer sends this through first so the client never
   receives backend implementation detail it doesn't use: which AI model and prompt
   version coded the exit (exposing those only helps target model-specific prompt
   injection), and the internal notes about how the AI drafted it. HR still sees the
   version and whether it was AI- or human-reviewed, and the data-completeness notes. */
function redactForClient(record) {
  if (!record) return record;
  const safe = { ...record };
  delete safe.internalDataQuality;
  safe.coding = record.coding ? { version: record.coding.version, source: record.coding.source, at: record.coding.at } : null;
  return safe;
}

module.exports = { buildRecord, initialName, redactForClient };
