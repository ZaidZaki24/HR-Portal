/* The quarterly insight report (Tazeen's "Quarterly aggregate snapshot"): who left,
   why, when against the pay review, what would have kept them, which managers cross
   the threshold, pay gaps by grade, destinations, alumni. All numbers are computed
   here; nothing is written by the model.
   Small numbers: a group under 3 people is shown as "<3" and so is the next smallest
   one in the same table (so it can't be worked out from the total); under 10 people,
   a share reads "4 of 6" rather than a percentage. */
const crypto = require("crypto");
const tx = require("./taxonomy");
const { entityName } = require("../hr/entities");
const { toDate } = require("./facts");

const MIN_CELL = 3;
const PCT_FROM = 10;

function quarterOf(d) {
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}
function quarterRange(q) {
  const m = String(q).match(/^(\d{4})-Q([1-4])$/);
  if (!m) return null;
  const y = +m[1], qi = +m[2] - 1;
  return { from: new Date(Date.UTC(y, qi * 3, 1)), to: new Date(Date.UTC(y, qi * 3 + 3, 1)), label: `Q${qi + 1} ${y} (${["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"][qi]})` };
}

/* A share of a group. Under MIN_CELL people it isn't shown at all (it would point at
   individuals); under PCT_FROM it reads "4 of 6". */
const share = (n, d) =>
  d && d < MIN_CELL
    ? { n: null, of: null, pct: null, text: "<3", hidden: true }
    : { n, of: d, pct: d ? Math.round((100 * n) / d) : null, text: !d ? "—" : d < PCT_FROM ? `${n} of ${d}` : `${Math.round((100 * n) / d)}%` };
const median = xs => {
  const s = xs.filter(x => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Hides cells under MIN_CELL, and the next smallest too when exactly one is hidden. */
function suppress(rows, key = "n") {
  const small = rows.filter(r => r[key] > 0 && r[key] < MIN_CELL);
  const out = rows.map(r => ({ ...r, suppressed: r[key] > 0 && r[key] < MIN_CELL }));
  if (small.length === 1) {
    const next = out.filter(r => !r.suppressed && r[key] > 0).sort((a, b) => a[key] - b[key])[0];
    if (next) next.suppressed = true;
  }
  return out.map(r => (r.suppressed ? { ...r, display: "<3" } : { ...r, display: String(r[key]) }));
}

const managerCode = managerNo => `M-${(parseInt(crypto.createHash("sha256").update(`mgr:${managerNo}`).digest("hex").slice(0, 6), 16) % 90) + 10}`;

const DEST_GROUPS = [
  [/bank|fintech|lending|payments|wallet|digital/i, "Digital banks and fintech"],
  [/gulf|uae|dubai|saudi|qatar|oman|bahrain|kuwait|abroad|overseas|riyadh|doha/i, "Overseas (Gulf)"],
  [/overseas|abroad|uk|canada|europe|usa|australia/i, "Overseas (other)"],
  [/telco|telecom|zong|ufone|telenor|du\b|etisalat|mobilink|operator/i, "Telco competitor"],
  [/fmcg|unilever|nestle|p&g|procter|consumer/i, "FMCG and consumer"],
  [/study|university|masters|mba/i, "Further study"],
  [/own|startup|venture|business/i, "Own venture"]
];
function destGroup(dest) {
  const s = [dest && dest.type, dest && dest.employer, dest && dest.country].filter(Boolean).join(" ");
  if (!s) return "Other or not disclosed";
  for (const [re, label] of DEST_GROUPS) if (re.test(s)) return label;
  return "Other or not disclosed";
}

function inPeriod(e, range) {
  return e.date && e.date >= range.from && e.date < range.to;
}

/**
 * @param {object[]} exits  from loadExits (already scoped to what the reader may see)
 * @param {object} opts { quarter, entity, department, separations: HrSeparation rows with employee entity }
 */
function quarterly(exits, { quarter, entity = null, department = null, separations = [] } = {}) {
  const quarters = [...new Set(exits.filter(e => e.date).map(e => quarterOf(e.date)))].sort().reverse();
  // by default the last quarter that has ended (like a quarterly report), else the latest
  const current = quarterOf(new Date());
  const q = quarter && quarterRange(quarter) ? quarter : quarters.find(x => x < current) || quarters[0] || current;
  const range = quarterRange(q);
  const filt = e => (!entity || e.entityCode === entity) && (!department || (e.employee && e.employee.department === department));
  const all = exits.filter(filt);
  const inQ = all.filter(e => inPeriod(e, range) && e.voluntary !== false);
  const coded = inQ.filter(e => e.coded);
  const reg = coded.filter(e => e.regrettable === true);
  const nonReg = coded.filter(e => e.regrettable === false);
  const hrKnown = coded.some(e => e.regrettable != null);

  // Coverage: HR's leavers this quarter vs interviews held
  const sepQ = separations.filter(s => s.voluntary !== false && toDate(s.resignationDate) >= range.from && toDate(s.resignationDate) < range.to && (!entity || s.entityCode === entity) && (!department || s.department === department));
  const matched = inQ.filter(e => e.separation).length;
  const coverage = {
    voluntaryExits: sepQ.length || null,
    regrettable: sepQ.length ? sepQ.filter(s => s.regrettable).length : null,
    interviewed: sepQ.length ? matched : inQ.length,
    unmatched: sepQ.length ? inQ.length - matched : 0,
    coded: coded.length,
    interviewedShare: sepQ.length ? share(matched, sepQ.length) : null
  };

  // Driver mix: the main driver, regrettable vs not (or all, when HR hasn't said)
  const mixFor = list => {
    const counts = {};
    list.forEach(e => e.primary && (counts[e.primary] = (counts[e.primary] || 0) + 1));
    const rows = tx.DRIVERS.map(d => ({ code: d.code, label: d.label, n: counts[d.code] || 0 })).filter(r => r.n > 0).sort((a, b) => b.n - a.n);
    return suppress(rows).map(r => ({ ...r, share: share(r.n, list.length) }));
  };
  const driverMix = hrKnown ? { regrettable: mixFor(reg), nonRegrettable: mixFor(nonReg), split: true } : { all: mixFor(coded), split: false };

  // Trigger timing against the pay review (regrettable, or all coded when unknown)
  const base = hrKnown ? reg : coded;
  const withAsr = base.filter(e => e.facts.daysAfterAsr != null);
  const within90 = withAsr.filter(e => e.facts.daysAfterAsr >= 0 && e.facts.daysAfterAsr <= 90).length;
  const lags = base.map(e => e.facts.lagWeeks).filter(x => x != null);
  const windows = base.filter(e => e.facts.lagWeeks != null);
  const timing = {
    asrName: withAsr[0] && withAsr[0].facts.asr ? withAsr[0].facts.asr.name : null,
    within90: withAsr.length ? share(within90, withAsr.length) : null,
    medianLagWeeks: lags.length >= MIN_CELL ? median(lags) : null,
    lagN: lags.length,
    stayConversations: windows.length ? share(windows.filter(e => e.facts.stayConversation === "yes").length, windows.length) : null
  };

  // What would have kept them
  const leverCounts = {};
  base.forEach(e => e.lever && e.lever !== "UNCLEAR" && (leverCounts[e.lever] = (leverCounts[e.lever] || 0) + 1));
  const leverTotal = Object.values(leverCounts).reduce((a, b) => a + b, 0);
  const levers = suppress(tx.LEVERS.filter(l => leverCounts[l.code]).map(l => ({ code: l.code, label: l.label, n: leverCounts[l.code] })).sort((a, b) => b.n - a.n)).map(r => ({ ...r, share: share(r.n, leverTotal) }));

  // Managers with 3+ coded exits in the 12 months to the quarter's end
  const yearAgo = new Date(range.to.getTime() - 365 * 864e5);
  const byMgr = new Map();
  all.filter(e => e.coded && e.managerNo && e.date && e.date >= yearAgo && e.date < range.to).forEach(e => (byMgr.get(e.managerNo) || byMgr.set(e.managerNo, []).get(e.managerNo)).push(e));
  const heatmap = [...byMgr.entries()]
    .filter(([, list]) => list.length >= 3)
    .map(([no, list]) => ({
      code: managerCode(no),
      unit: [entityName(list[0].entityCode), list[0].employee && (list[0].employee.team || list[0].employee.department)].filter(Boolean).join(" · "),
      exits: list.length,
      mgrCoded: list.filter(e => e.drivers.slice(0, 2).some(d => d.code === "MGR")).length,
      regrettable: list.filter(e => e.regrettable).length,
      teamSize: list[0].teamSize
    }))
    .sort((a, b) => b.mgrCoded - a.mgrCoded || b.exits - a.exits);

  // Pay uplift taken, by grade (those who said what they're getting)
  const upl = new Map();
  base.filter(e => e.destination && e.destination.upliftPct != null && e.grade).forEach(e => (upl.get(e.grade) || upl.set(e.grade, []).get(e.grade)).push(e.destination.upliftPct));
  const disclosed = [...upl.values()].reduce((a, b) => a + b.length, 0);
  const compGap = {
    disclosed,
    of: base.length,
    rows: [...upl.entries()].sort().map(([grade, xs]) => (xs.length < MIN_CELL ? { grade, n: xs.length, display: "<3", median: null } : { grade, n: xs.length, median: Math.round(median(xs)), display: `+${Math.round(median(xs))}%` }))
  };

  // Destinations
  const dc = {};
  base.forEach(e => {
    const g = destGroup(e.destination);
    dc[g] = (dc[g] || 0) + 1;
  });
  const destinations = suppress(Object.entries(dc).map(([label, n]) => ({ label, n })).sort((a, b) => (a.label.startsWith("Other") ? 1 : b.label.startsWith("Other") ? -1 : b.n - a.n)));

  // Alumni
  const ret = base.filter(e => e.alumni && e.alumni.wouldReturn != null);
  const rec = base.map(e => (e.alumni && e.alumni.recommend != null ? e.alumni.recommend : e.interview.nps)).filter(x => x != null);
  const alumni = {
    wouldReturn: ret.length ? share(ret.filter(e => e.alumni.wouldReturn >= 7).length, ret.length) : null,
    meanRecommend: rec.length >= MIN_CELL ? Math.round((10 * rec.reduce((a, b) => a + b, 0)) / rec.length) / 10 : null,
    n: ret.length
  };

  /* Experience: how everyone interviewed in the period rated each area (1-10) and
     whether they'd recommend JazzWorld (eNPS: 9-10 promoters, 7-8 passive, 1-6
     detractors). Everyone, not only regrettable leavers, so it's one number per
     fact across the console. */
  const AREAS = [["job", "The job itself"], ["manager", "Their manager"], ["team", "The team"], ["growth", "Growth"], ["env", "Work environment"]];
  const areas = AREAS.map(([key, label]) => {
    const xs = inQ.map(e => e.ratings && e.ratings[key]).filter(x => typeof x === "number");
    return { key, label, n: xs.length, mean: xs.length >= MIN_CELL ? Math.round((10 * xs.reduce((a, b) => a + b, 0)) / xs.length) / 10 : null };
  });
  const recAll = inQ.map(e => (e.alumni && e.alumni.recommend != null ? e.alumni.recommend : e.interview.nps)).filter(x => typeof x === "number");
  const promoters = recAll.filter(x => x >= 9).length;
  const detractors = recAll.filter(x => x <= 6).length;
  const experience = {
    areas,
    recommend: {
      n: recAll.length,
      promoters,
      passives: recAll.length - promoters - detractors,
      detractors,
      // a score only from 10 answers; below that, the counts are the honest view
      enps: recAll.length >= PCT_FROM ? Math.round((100 * (promoters - detractors)) / recAll.length) : null
    }
  };

  // The written lines, from the numbers above
  const top = list => (list && list[0] ? list[0] : null);
  const mix = driverMix.split ? driverMix.regrettable : driverMix.all;
  const lines = [];
  // regrettable vs not is only compared when both groups are big enough to say anything
  const comparable = driverMix.split && reg.length >= MIN_CELL && nonReg.length >= MIN_CELL;
  if (driverMix.split && reg.length) {
    const regTop2 = driverMix.regrettable.slice(0, 2);
    const nrTop = top(driverMix.nonRegrettable);
    const t2 = regTop2.reduce((a, r) => a + r.n, 0);
    // a hidden cell stays hidden in the words too: then say which leads, not by how much
    const hidden = regTop2.some(r => r.suppressed) || reg.length < MIN_CELL;
    lines.push(
      `${comparable && nrTop && !nrTop.suppressed && regTop2[0] && nrTop.code !== regTop2[0].code ? `${nrTop.label} leads among the exits JazzWorld did not mind losing; among the people it wanted to keep, ` : "Among the people JazzWorld wanted to keep, "}${regTop2.map(r => r.label.toLowerCase()).join(" and ")} ${hidden ? (regTop2.length > 1 ? "lead" : "leads") : `${regTop2.length > 1 ? "together account for" : "accounts for"} ${share(t2, reg.length).text}`}.`
    );
  } else if (mix.length) lines.push(`${mix[0].label} is the most common main reason${mix[0].suppressed ? "" : ` (${mix[0].share.text} of coded exits)`}.`);
  const headline = [
    `${range.label}: ${coverage.voluntaryExits != null ? `${coverage.voluntaryExits} voluntary exits${coverage.regrettable != null ? `, ${coverage.regrettable} of them regrettable` : ""}; ${matched} interviewed${coverage.interviewedShare && !coverage.interviewedShare.hidden && coverage.interviewedShare.of >= PCT_FROM ? ` (${coverage.interviewedShare.text})` : ""}` : `${inQ.length} exit interviews, ${coded.length} coded`}.`,
    comparable && top(driverMix.regrettable) && top(driverMix.nonRegrettable) && !top(driverMix.nonRegrettable).suppressed && top(driverMix.regrettable).code !== top(driverMix.nonRegrettable).code
      ? `${top(driverMix.regrettable).label}, not ${top(driverMix.nonRegrettable).label.toLowerCase()}, is the lever for regrettable attrition.`
      : driverMix.split && top(driverMix.regrettable)
        ? `${top(driverMix.regrettable).label} is the main reason among the people JazzWorld wanted to keep.`
        : mix[0]
        ? `${mix[0].label} is the main reason people give.`
        : ""
  ].filter(Boolean).join(" ");

  return {
    quarter: q,
    label: range.label,
    quarters: quarters.length ? quarters : [q],
    entity,
    department,
    headline,
    lines,
    coverage,
    driverMix,
    timing,
    levers,
    leverTotal,
    heatmap,
    compGap,
    destinations,
    alumni,
    experience,
    base: hrKnown ? "regrettable" : "all",
    n: { exits: inQ.length, coded: coded.length, regrettable: reg.length, nonRegrettable: nonReg.length },
    departments: [...new Set(all.map(e => e.employee && e.employee.department).filter(Boolean))].sort()
  };
}

module.exports = { quarterly, quarterOf, quarterRange, suppress, share, median, managerCode, destGroup, MIN_CELL };
