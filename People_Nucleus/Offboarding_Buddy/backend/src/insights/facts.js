/* Context fusion: the AI's coding of an interview joined with what HR knows, as
   plain facts the record page and the written diagnosis both use. Everything here
   is computed by code, never by the model. HR dates beat dates from the interview,
   and a fact that can't be computed is left out rather than guessed. Pure functions,
   so they are easy to test. */

const MONTH = 30.44 * 24 * 3600 * 1000;
const WEEK = 7 * 24 * 3600 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const toDate = v => {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v) ? null : v;
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 15));
  const d = new Date(s);
  return isNaN(d) ? null : d;
};
const monthYear = d => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const dayMonth = d => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
const monthsBetween = (a, b) => Math.max(0, Math.round((b - a) / MONTH));
const weeksBetween = (a, b) => Math.max(0, Math.round((b - a) / WEEK));

function duration(from, to) {
  const months = monthsBetween(from, to);
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} year${y === 1 ? "" : "s"}`, m && `${m} month${m === 1 ? "" : "s"}`].filter(Boolean).join(" ") || "under a month";
}

const TOP_RATINGS = /^(exceeds|outstanding|exceptional|exceeded)/i;
const pct = n => `${n > 0 ? "+" : ""}${Math.round(n)}%`;

/**
 * @param {object} p
 * @param {object} p.interview   Interview row (completedAt, startedAt, activeDurationSeconds)
 * @param {object} p.coding      the AI coding (drivers, events, destination, counterOffer...)
 * @param {object} [p.employee]  HrEmployee
 * @param {object[]} [p.events]  HrEvent rows for the employee
 * @param {object} [p.separation] HrSeparation
 * @param {object[]} [p.cycles]  CompCycle rows (asr_outcome, bonus_payout...)
 */
function buildFacts({ interview, coding = {}, employee = null, events = [], separation = null, cycles = [] }) {
  const facts = [];
  const add = (id, text, value = null, source = "hr") => facts.push({ id, text, value, source });

  const resigned = toDate(separation && separation.resignationDate) || null;
  const lastDay = toDate(separation && separation.lastDay);
  const ref = resigned || toDate(interview && interview.completedAt) || new Date();

  if (employee && employee.hireDate) add("tenure", `Tenure ${duration(toDate(employee.hireDate), lastDay || ref)} (joined ${monthYear(toDate(employee.hireDate))})`, duration(toDate(employee.hireDate), lastDay || ref));

  let monthsSincePromotion = null;
  if (employee && employee.lastPromotionDate) {
    monthsSincePromotion = monthsBetween(toDate(employee.lastPromotionDate), ref);
    add("promotion", `${monthsSincePromotion} months since the last promotion (${monthYear(toDate(employee.lastPromotionDate))})`, monthsSincePromotion);
  }

  const ratings = Array.isArray(employee && employee.ratings) ? employee.ratings.filter(r => r && r.rating) : [];
  const consecutiveTop = ratings.length >= 2 && TOP_RATINGS.test(ratings[0].rating) && TOP_RATINGS.test(ratings[1].rating);
  if (ratings.length) add("ratings", `Ratings: ${ratings.slice(0, 2).map(r => `${r.cycle} ${r.rating}`).join(" · ")}`, ratings.slice(0, 2));

  let managerMonths = null;
  if (employee && employee.managerSince) {
    managerMonths = monthsBetween(toDate(employee.managerSince), ref);
    add("manager", `${managerMonths} months with the current manager (since ${monthYear(toDate(employee.managerSince))})`, managerMonths);
  }

  // Internal moves declined in the 12 months before leaving: HR events beat the interview
  const yearBefore = new Date(ref.getTime() - 12 * MONTH);
  const hrDeclined = events.filter(e => e.type === "internal_application_declined" && toDate(e.date) >= yearBefore && toDate(e.date) <= ref);
  const codedDeclined = (coding.events || []).filter(e => e.type === "internal_application_declined");
  const declined = hrDeclined.length
    ? hrDeclined.map(e => ({ date: toDate(e.date), label: e.detail || "internal application", source: "hr" }))
    : codedDeclined.map(e => ({ date: toDate(e.dateGuess), label: e.label || "internal application", source: "interview" }));
  if (declined.length)
    add("declined", `${declined.length} internal move${declined.length === 1 ? "" : "s"} declined in the last 12 months${declined.some(d => d.date) ? ` (${declined.filter(d => d.date).map(d => `${d.label}, ${monthYear(d.date)}`).join("; ")})` : ""}`, declined.length, hrDeclined.length ? "hr" : "interview");

  if (employee && employee.lastPayChangeDate)
    add("pay", `Last pay change: ${employee.lastPayChangeType || "pay change"} ${monthYear(toDate(employee.lastPayChangeDate))}${employee.lastPayChangePct != null ? `, ${pct(employee.lastPayChangePct)}` : ""}`, employee.lastPayChangePct);

  // The pay review outcome before they resigned (entity's own cycle, or JazzWorld's)
  const asr = cycles
    .filter(c => c.kind === "asr_outcome" && toDate(c.date) <= ref && (!c.entityCode || !employee || c.entityCode === employee.entityCode))
    .sort((a, b) => toDate(b.date) - toDate(a.date))[0];
  let daysAfterAsr = null;
  if (asr && resigned) {
    daysAfterAsr = Math.round((resigned - toDate(asr.date)) / (24 * 3600 * 1000));
    add("asr", `Resigned ${daysAfterAsr} days after the ${asr.name} outcome (${dayMonth(toDate(asr.date))})`, daysAfterAsr);
  }

  // The trigger and when they started looking, as the interview tells it, dated by HR when it can be
  const codedEvents = (coding.events || []).map(e => ({ ...e, date: toDate(e.dateGuess) }));
  let trigger = codedEvents.find(e => e.type === "trigger" && e.date) || null;
  if (trigger) {
    const sameMonth = events.find(e => toDate(e.date) && Math.abs(toDate(e.date) - trigger.date) < 20 * 24 * 3600 * 1000 && e.type !== "promotion");
    if (sameMonth) trigger = { ...trigger, date: toDate(sameMonth.date), source: "hr" };
    add("trigger", `Trigger: ${trigger.label} (${monthYear(trigger.date)})`, trigger.date, trigger.source || "interview");
  }
  const resignedAt = resigned || (codedEvents.find(e => e.type === "resigned" && e.date) || {}).date || null;
  if (resigned) add("resigned", `Resigned ${dayMonth(resigned)} ${resigned.getUTCFullYear()}${lastDay ? `, last day ${dayMonth(lastDay)}` : ""}`, resigned);

  let lagWeeks = null;
  let stayConversation = "unknown";
  if (trigger && resignedAt && resignedAt > trigger.date) {
    lagWeeks = weeksBetween(trigger.date, resignedAt);
    add("lag", `${lagWeeks} weeks from trigger to resignation`, lagWeeks, resigned ? "hr" : "interview");
    const inWindow = d => d && d >= trigger.date && d <= resignedAt;
    const held =
      events.some(e => e.type === "stay_conversation" && inWindow(toDate(e.date))) ||
      codedEvents.some(e => e.type === "stay_conversation" && (!e.date || inWindow(e.date)));
    const hrKnows = events.length > 0;
    stayConversation = held ? "yes" : hrKnows || codedEvents.length ? "no" : "unknown";
    add("stay", stayConversation === "yes" ? "A stay conversation was held in that window" : "No stay conversation was held in that window", stayConversation, held ? "hr" : "interview");
  }

  // a stay conversation HR held is a fact even when no trigger date is known
  if (stayConversation === "unknown") {
    const held = events.filter(e => e.type === "stay_conversation" && toDate(e.date) && toDate(e.date) <= ref && ref - toDate(e.date) < 6 * MONTH);
    if (held.length) {
      stayConversation = "yes";
      add("stay", `A stay conversation was held on ${dayMonth(toDate(held[held.length - 1].date))}${held[held.length - 1].detail ? ` (${held[held.length - 1].detail})` : ""}`, "yes");
    }
  }

  const co = separation && separation.counterOfferDate
    ? { made: true, pct: separation.counterOfferPct, outcome: separation.counterOfferResult, date: toDate(separation.counterOfferDate), source: "hr" }
    : coding.counterOffer && coding.counterOffer.made
      ? { made: true, pct: coding.counterOffer.pct, outcome: coding.counterOffer.outcome, date: null, source: "interview" }
      : null;
  if (co) add("counteroffer", `Counter-offer${co.pct != null ? ` ${pct(co.pct)}` : ""}${co.outcome ? `, ${co.outcome}` : ""}${co.date ? ` (${dayMonth(co.date)})` : ""}`, co.pct, co.source);

  const dest = coding.destination || {};
  if (dest.upliftPct != null) add("uplift", `The offer taken: ${pct(dest.upliftPct)}${dest.type ? `, ${dest.type}` : ""}${dest.levelChange === "up" ? ", one level up" : ""}`, dest.upliftPct, "interview");

  const regrettable = separation ? separation.regrettable : null;
  if (regrettable != null) add("regrettable", regrettable ? `Regrettable exit${separation.regrettableReason ? `: ${separation.regrettableReason}` : ""}` : "Not a regrettable exit", regrettable);
  if (consecutiveTop) add("toprated", "Two consecutive top ratings", true);
  if (employee && employee.criticalRole) add("critical", "Critical role", true);

  return {
    facts,
    ref,
    resigned,
    lastDay,
    monthsSincePromotion,
    consecutiveTop,
    managerMonths,
    declined,
    trigger,
    resignedAt,
    lagWeeks,
    stayConversation,
    counterOffer: co,
    daysAfterAsr,
    asr,
    regrettable,
    hasHr: Boolean(employee)
  };
}

const shortList = items => items.filter(d => d.date).map(d => `${d.label.split(/[,(]/)[0].trim()} in ${MONTHS[d.date.getUTCMonth()]}`).join(", ");

/** The four tiles under the headline, each with a fallback when its data is missing. */
function buildKpis(f, coding = {}) {
  const tiles = [];
  tiles.push(
    f.monthsSincePromotion != null
      ? { value: String(f.monthsSincePromotion), unit: "mo", label: "since the last promotion", sub: f.consecutiveTop ? "two consecutive top ratings" : "" }
      : f.managerMonths != null
        ? { value: String(f.managerMonths), unit: "mo", label: "with the current manager", sub: "" }
        : { value: "—", label: "since the last promotion", sub: "No HR data yet", missing: true }
  );
  tiles.push(
    f.declined.length
      ? { value: String(f.declined.length), label: `internal move${f.declined.length === 1 ? "" : "s"} declined`, sub: shortList(f.declined) }
      : { value: f.hasHr ? "0" : "—", label: "internal moves declined", sub: f.hasHr ? "in the last 12 months" : "No HR data yet", missing: !f.hasHr }
  );
  tiles.push(
    f.lagWeeks != null
      ? { value: String(f.lagWeeks), unit: "wk", label: "from trigger to resignation", sub: f.stayConversation === "yes" ? "a stay conversation was held" : f.stayConversation === "no" ? "no stay conversation in that window" : "", hot: true }
      : { value: "—", label: "from trigger to resignation", sub: "no clear trigger date", missing: true }
  );
  const dest = coding.destination || {};
  tiles.push(
    dest.upliftPct != null
      ? { value: pct(dest.upliftPct), label: "the offer they took", sub: [dest.type, dest.levelChange === "up" ? "one level up" : null].filter(Boolean).join(", ") }
      : coding.alumni && coding.alumni.wouldReturn != null
        ? { value: `${coding.alumni.wouldReturn}/10`, label: "would come back", sub: coding.alumni.condition || "" }
        : { value: "—", label: "the offer they took", sub: "not disclosed", missing: true }
  );
  return tiles;
}

/** "How it happened": HR dates and interview events on one line, with the window marked. */
function buildTimeline(f, { employee, events = [], coding = {} }) {
  const pts = [];
  const push = (date, label, source, hot = false, kind = null) => date && pts.push({ date, label, source, hot, kind });
  if (employee && employee.lastPromotionDate) push(toDate(employee.lastPromotionDate), `Promoted${employee.grade ? ` to ${employee.grade}` : ""}`, "hr");
  if (employee && employee.managerSince) push(toDate(employee.managerSince), "New manager", "hr");
  if (f.asr) push(toDate(f.asr.date), `${f.asr.name}${employee && employee.lastPayChangePct != null && employee.lastPayChangeType && /asr/i.test(employee.lastPayChangeType) ? `: ${pct(employee.lastPayChangePct)}` : ""}${f.monthsSincePromotion != null && f.monthsSincePromotion > 12 ? ", no promotion" : ""}`, "hr");
  for (const e of events) {
    if (e.type === "internal_application_declined") push(toDate(e.date), `Internal application declined${e.detail ? ` (${e.detail})` : ""}`, "hr");
    if (e.type === "stay_conversation") push(toDate(e.date), "Stay conversation", "hr");
  }
  for (const e of coding.events || []) {
    const d = toDate(e.dateGuess);
    if (!d || ["resigned", "internal_application_declined", "counter_offer", "manager_change"].includes(e.type) && events.length) continue;
    if (["trigger", "started_looking", "offer"].includes(e.type)) push(d, e.type === "started_looking" ? "Starts looking" : e.label, "interview", e.type === "trigger", e.type);
  }
  if (f.resignedAt) push(f.resignedAt, "Resigns", f.resigned ? "hr" : "interview", true);
  if (f.counterOffer && f.counterOffer.date) push(f.counterOffer.date, `Counter-offer${f.counterOffer.pct != null ? ` ${pct(f.counterOffer.pct)}` : ""}${f.counterOffer.outcome ? `, ${f.counterOffer.outcome}` : ""}`, "hr");
  if (f.lastDay) push(f.lastDay, "Last day", "hr");

  // one point per month: events in the same month read as one line ("declined. Starts looking.")
  pts.sort((a, b) => a.date - b.date);
  const merged = [];
  for (const p of pts) {
    const prev = merged[merged.length - 1];
    if (prev && prev.date.getUTCFullYear() === p.date.getUTCFullYear() && prev.date.getUTCMonth() === p.date.getUTCMonth() && !(prev.label === "Resigns" || p.label === "Resigns" || p.label === "Last day")) {
      // an HR event already says what happened that month; the interview adds only "Starts looking"
      const hrSaysIt = (prev.source === "hr" && p.kind === "trigger") || (p.source === "hr" && prev.kind === "trigger");
      if (hrSaysIt && p.source === "hr") prev.label = p.label;
      else if (!hrSaysIt && !prev.label.includes(p.label)) prev.label = `${prev.label}. ${p.label}`;
      prev.kind = prev.kind || p.kind;
      prev.hot = prev.hot || p.hot;
      prev.source = prev.source === p.source ? prev.source : "both";
    } else merged.push({ ...p });
  }
  // at most seven points: drop the oldest beyond that, keeping the last promotion
  while (merged.length > 7) merged.splice(1, 1);
  const sameYear = merged.every(p => p.date.getUTCFullYear() === (f.ref || new Date()).getUTCFullYear());
  const points = merged.map(p => ({
    when: /Resigns|Last day|Counter-offer/.test(p.label) ? dayMonth(p.date) : sameYear ? MONTHS[p.date.getUTCMonth()] + " " + p.date.getUTCFullYear() : monthYear(p.date),
    date: p.date.toISOString().slice(0, 10),
    label: p.label,
    source: p.source,
    hot: p.hot
  }));
  const startIdx = f.trigger ? points.findIndex(p => p.date >= f.trigger.date.toISOString().slice(0, 10)) : -1;
  const endIdx = f.resignedAt ? points.findIndex(p => p.label.startsWith("Resigns")) : -1;
  return { points, window: startIdx >= 0 && endIdx > startIdx ? { from: startIdx, to: endIdx, weeks: f.lagWeeks, stayConversation: f.stayConversation } : null };
}

module.exports = { buildFacts, buildKpis, buildTimeline, toDate, monthYear, dayMonth, duration, monthsBetween };
