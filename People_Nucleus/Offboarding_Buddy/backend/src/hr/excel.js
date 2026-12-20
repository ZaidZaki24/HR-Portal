/* The HR upload, Excel side: the template HR fills in, and reading a filled-in file
   back into checked rows. Nothing is written to the database here (src/hr/import.js
   does that, after a preview). */
const ExcelJS = require("exceljs");
const { ENTITIES, entityCodeOf } = require("./entities");

const EVENT_TYPES = {
  "internal application declined": "internal_application_declined",
  promotion: "promotion",
  "manager change": "manager_change",
  "pay change": "pay_change",
  "stay conversation": "stay_conversation",
  "counter-offer": "counter_offer",
  "counter offer": "counter_offer"
};
const CYCLE_KINDS = { "asr outcome": "asr_outcome", "bonus payout": "bonus_payout", "promotion cycle": "promotion_cycle" };

// key, header, type, required, note (shown on the Read me sheet), example
const SHEETS = {
  Employees: [
    ["employeeNo", "Employee No", "text", true, "HR's employee number; the key for everything else", "100245"],
    ["name", "Name", "text", true, "Full name", "Ayesha Rahman"],
    ["workEmail", "Work email", "email", true, "Official @jazz.com.pk address; this is how interviews are matched", "ayesha.rahman@jazz.com.pk"],
    ["entityCode", "Entity", "entity", true, `One of: ${ENTITIES.map(e => e.name).join(", ")}`, "JazzCash"],
    ["department", "Department", "text", false, "e.g. Product, Operations, Technology", "Product"],
    ["team", "Team", "text", false, "The team or unit, used for team-level alerts", "ReadyCash Product"],
    ["teamSize", "Team size", "int", false, "Headcount of the team", 11],
    ["jobTitle", "Job title", "text", false, "", "Senior Manager, Credit Product"],
    ["grade", "Grade", "text", false, "e.g. L3", "L3"],
    ["skillFamily", "Skill family", "text", false, "Used to spot several exits to one employer", "Credit product"],
    ["criticalRole", "Critical role", "bool", false, "Y or N", "Y"],
    ["hireDate", "Hire date", "date", false, "Dates as 31/10/2026 or 2026-10-31", "01/03/2023"],
    ["managerNo", "Manager employee no", "text", false, "The line manager's employee number", "100090"],
    ["managerName", "Manager name", "text", false, "", "Kamran Ali"],
    ["managerEmail", "Manager email", "email", false, "Only used to send the line the leaver chose to share", "kamran.ali@jazz.com.pk"],
    ["managerSince", "Manager since", "date", false, "When the current manager took over", "01/04/2026"],
    ["lastPromotionDate", "Last promotion date", "date", false, "", "01/01/2024"],
    ["rating1", "Latest rating", "text", false, "e.g. Exceeds, Meets", "Exceeds"],
    ["rating1Cycle", "Latest rating cycle", "text", false, "e.g. FY25", "FY25"],
    ["rating2", "Previous rating", "text", false, "", "Exceeds"],
    ["rating2Cycle", "Previous rating cycle", "text", false, "", "FY24"],
    ["lastPayChangeDate", "Last pay change date", "date", false, "", "15/07/2026"],
    ["lastPayChangePct", "Last pay change %", "pct", false, "7 or 7%", 7],
    ["lastPayChangeType", "Last pay change type", "text", false, "e.g. ASR, promotion, market adjustment", "ASR"]
  ],
  Leavers: [
    ["employeeNo", "Employee No", "text", true, "Must also be on the Employees sheet, or already uploaded", "100245"],
    ["resignationDate", "Resignation date", "date", true, "", "20/10/2026"],
    ["lastDay", "Last day", "date", false, "", "19/11/2026"],
    ["voluntary", "Voluntary", "bool", false, "Y or N (default Y)", "Y"],
    ["regrettable", "Regrettable", "bool", false, "Y if JazzWorld wanted to keep them", "Y"],
    ["regrettableReason", "Regrettable reason", "text", false, "", "Two consecutive Exceeds, critical skill"],
    ["counterOfferDate", "Counter-offer date", "date", false, "", "22/10/2026"],
    ["counterOfferPct", "Counter-offer %", "pct", false, "", 12],
    ["counterOfferResult", "Counter-offer result", "enum:accepted|declined", false, "accepted or declined", "declined"]
  ],
  Events: [
    ["employeeNo", "Employee No", "text", true, "", "100245"],
    ["type", "Event", "event", true, `One of: ${Object.keys(EVENT_TYPES).filter(k => k !== "counter offer").join(", ")}`, "Internal application declined"],
    ["date", "Date", "date", true, "", "12/08/2026"],
    ["detail", "Detail", "text", false, "e.g. which role", "JLV growth role"]
  ],
  "Pay cycles": [
    ["kind", "Kind", "cycle", true, "ASR outcome, Bonus payout or Promotion cycle", "ASR outcome"],
    ["name", "Name", "text", true, "", "ASR 2026"],
    ["date", "Date", "date", true, "When letters went out / payout happened", "15/07/2026"],
    ["entityCode", "Entity", "entity-optional", false, "Blank for all of JazzWorld", ""]
  ]
};

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function cellValue(cell) {
  const v = cell && cell.value;
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v) return v.result;
    if (v.richText) return v.richText.map(t => t.text).join("");
    if ("text" in v) return v.text;
    return null;
  }
  return v;
}

function parseDate(v) {
  if (v == null || v === "") return { ok: true, value: null };
  if (v instanceof Date) return isNaN(v) ? { ok: false } : { ok: true, value: new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate())) };
  if (typeof v === "number" && v > 20000 && v < 80000) return { ok: true, value: new Date(Date.UTC(1899, 11, 30) + v * 864e5) };
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return { ok: true, value: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) };
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) {
    if (+m[2] > 12) return { ok: false, message: "looks like month/day; use day/month (31/10/2026) or 2026-10-31" };
    return { ok: true, value: new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) };
  }
  if ((m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{4})$/)) && MONTHS[m[2].toLowerCase()] != null) return { ok: true, value: new Date(Date.UTC(+m[3], MONTHS[m[2].toLowerCase()], +m[1])) };
  return { ok: false };
}

const looksLikeFormula = s => /^[=+@]/.test(s) || /^-[A-Za-z(]/.test(s);

/** One cell, checked against its column. Returns { value } or { error } (and maybe a warning). */
function readCell(raw, type, cell) {
  const text = raw == null ? "" : raw instanceof Date ? raw : String(raw).trim();
  if (text === "") return { value: null };
  switch (type) {
    case "text":
    case "email": {
      const s = String(text);
      if (looksLikeFormula(s)) return { error: "starts like a formula (=, +, @); remove it" };
      if (type === "email") {
        const e = s.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { error: "not an email address" };
        return { value: e };
      }
      return { value: s.slice(0, 300) };
    }
    case "int": {
      const n = Number(text);
      return Number.isInteger(n) && n >= 0 ? { value: n } : { error: "should be a whole number" };
    }
    case "pct": {
      const s = String(text);
      const n = Number(s.replace(/%$/, ""));
      if (!isFinite(n)) return { error: "should be a percentage, like 7 or 7%" };
      const isPctFormat = cell && cell.numFmt && cell.numFmt.includes("%");
      if (typeof raw === "number" && (isPctFormat || (Math.abs(n) < 1 && n !== 0))) return { value: Math.round(n * 1000) / 10, warning: isPctFormat ? null : `read ${n} as ${Math.round(n * 1000) / 10}%` };
      return { value: n };
    }
    case "bool": {
      const s = String(text).toLowerCase();
      if (["y", "yes", "true", "1"].includes(s)) return { value: true };
      if (["n", "no", "false", "0"].includes(s)) return { value: false };
      return { error: "use Y or N" };
    }
    case "date": {
      const d = parseDate(raw);
      return d.ok ? { value: d.value } : { error: d.message || "not a date; use 31/10/2026 or 2026-10-31" };
    }
    case "entity":
    case "entity-optional": {
      const code = entityCodeOf(text);
      return code ? { value: code } : { error: `unknown entity; use one of ${ENTITIES.map(e => e.name).join(", ")}` };
    }
    case "event": {
      const k = EVENT_TYPES[String(text).toLowerCase()];
      return k ? { value: k } : { error: `unknown event; use one of ${Object.keys(EVENT_TYPES).join(", ")}` };
    }
    case "cycle": {
      const k = CYCLE_KINDS[String(text).toLowerCase()];
      return k ? { value: k } : { error: "use ASR outcome, Bonus payout or Promotion cycle" };
    }
    default:
      if (type.startsWith("enum:")) {
        const allowed = type.slice(5).split("|");
        const s = String(text).toLowerCase();
        return allowed.includes(s) ? { value: s } : { error: `use ${allowed.join(" or ")}` };
      }
      return { value: text };
  }
}

const headerKey = h => String(h || "").replace(/\*/g, "").trim().toLowerCase();

/**
 * Reads an uploaded workbook. Returns rows per sheet (only the valid ones) and
 * problems: [{ sheet, row, column, message, level: "error" | "warning" }].
 */
async function readWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch (e) {
    return { rows: {}, problems: [{ sheet: "-", row: 0, column: "-", message: "This isn't a readable .xlsx file. Save it as Excel Workbook (.xlsx) and try again.", level: "error" }] };
  }
  const problems = [];
  const rows = {};
  for (const [sheetName, cols] of Object.entries(SHEETS)) {
    const ws = wb.getWorksheet(sheetName);
    rows[sheetName] = [];
    if (!ws) continue;
    const headerRow = ws.getRow(1);
    const at = {};
    headerRow.eachCell((cell, col) => {
      const k = headerKey(cellValue(cell));
      const def = cols.find(c => c[1].toLowerCase() === k);
      if (def) at[def[0]] = col;
    });
    for (const [key, header, , required] of cols) if (required && !at[key]) problems.push({ sheet: sheetName, row: 1, column: header, message: "column missing", level: "error" });
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      if (r === 1) return;
      const rec = {};
      let bad = false;
      let empty = true;
      for (const [key, header, type, required] of cols) {
        if (!at[key]) continue;
        const cell = row.getCell(at[key]);
        const raw = cellValue(cell);
        if (raw != null && String(raw).trim() !== "") empty = false;
        const out = readCell(raw, type, cell);
        if (out.error) {
          problems.push({ sheet: sheetName, row: r, column: header, message: out.error, level: "error" });
          bad = true;
        } else if (required && out.value == null) {
          problems.push({ sheet: sheetName, row: r, column: header, message: "required", level: "error" });
          bad = true;
        } else {
          rec[key] = out.value;
          if (out.warning) problems.push({ sheet: sheetName, row: r, column: header, message: out.warning, level: "warning" });
        }
      }
      if (empty) return;
      // the template's example row (its first column starts with EXAMPLE)
      if (Object.values(rec).some(v => typeof v === "string" && v.toUpperCase().startsWith("EXAMPLE"))) return;
      if (!bad) rows[sheetName].push({ ...rec, _row: r });
    });
  }

  // across rows: duplicates, and references between sheets
  const seen = new Map();
  for (const e of rows.Employees) {
    if (seen.has(e.employeeNo)) problems.push({ sheet: "Employees", row: e._row, column: "Employee No", message: `duplicate of row ${seen.get(e.employeeNo)}`, level: "error" });
    else seen.set(e.employeeNo, e._row);
  }
  const emails = new Map();
  for (const e of rows.Employees) {
    if (!e.workEmail) continue;
    if (emails.has(e.workEmail)) problems.push({ sheet: "Employees", row: e._row, column: "Work email", message: `same email as row ${emails.get(e.workEmail)}`, level: "error" });
    else emails.set(e.workEmail, e._row);
  }
  const leaverSeen = new Map();
  for (const l of rows.Leavers) {
    if (leaverSeen.has(l.employeeNo)) problems.push({ sheet: "Leavers", row: l._row, column: "Employee No", message: `duplicate of row ${leaverSeen.get(l.employeeNo)}`, level: "error" });
    else leaverSeen.set(l.employeeNo, l._row);
    if (l.lastDay && l.resignationDate && l.lastDay < l.resignationDate) problems.push({ sheet: "Leavers", row: l._row, column: "Last day", message: "is before the resignation date", level: "error" });
  }
  for (const e of rows.Employees) {
    if (e.managerNo && e.managerNo === e.employeeNo) problems.push({ sheet: "Employees", row: e._row, column: "Manager employee no", message: "is the employee themselves", level: "error" });
    if (e.managerNo && !seen.has(e.managerNo) && !e.managerName) problems.push({ sheet: "Employees", row: e._row, column: "Manager employee no", message: "manager isn't on this sheet; add their name too", level: "warning" });
  }
  return { rows, problems, inFile: { employees: new Set(seen.keys()) } };
}

/** The template HR downloads: one sheet per table, a Read me sheet, an example row on each. */
async function buildTemplate() {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Jazzmin";
  const readme = wb.addWorksheet("Read me");
  readme.columns = [{ width: 24 }, { width: 28 }, { width: 12 }, { width: 70 }];
  readme.addRow(["Jazzmin HR upload"]).font = { name: "Arial", bold: true, size: 14 };
  readme.addRow(["Fill in the four sheets, save as .xlsx, and upload it on the console's HR data tab. You see a preview with every problem before anything is saved, and an upload can be rolled back."]).font = { name: "Arial" };
  readme.addRow(["Each sheet has an example row (its Employee No, or Name, starts with EXAMPLE) showing the format; it is ignored on upload, so you can leave it or delete it. Columns marked * are required. Dates: 31/10/2026 or 2026-10-31 (day first)."]).font = { name: "Arial" };
  readme.addRow([]);
  readme.addRow(["Sheet", "Column", "Required", "What goes in it"]).font = { name: "Arial", bold: true };
  for (const [sheetName, cols] of Object.entries(SHEETS)) {
    for (const [, header, , required, note] of cols) readme.addRow([sheetName, header, required ? "yes" : "", note]).font = { name: "Arial" };
  }
  for (const [sheetName, cols] of Object.entries(SHEETS)) {
    const ws = wb.addWorksheet(sheetName);
    ws.columns = cols.map(([key, header, , required]) => ({ header: `${header}${required ? " *" : ""}`, key, width: Math.max(14, header.length + 4) }));
    const head = ws.getRow(1);
    head.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF111827" } };
    const example = {};
    for (const [key, , , , , ex] of cols) example[key] = ex;
    // marks the row as the example, so an upload ignores it
    const marker = cols.find(c => c[0] === "employeeNo") || cols.find(c => c[2] === "text");
    example[marker[0]] = `EXAMPLE-${example[marker[0]]}`;
    const exRow = ws.addRow(example);
    exRow.font = { name: "Arial", italic: true, color: { argb: "FF5B6472" } };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    cols.forEach(([, , type], i) => {
      const letter = ws.getColumn(i + 1).letter;
      const list =
        type === "entity" || type === "entity-optional"
          ? `"${ENTITIES.map(e => e.name).join(",")}"`
          : type === "bool"
            ? '"Y,N"'
            : type === "event"
              ? '"Internal application declined,Promotion,Manager change,Pay change,Stay conversation,Counter-offer"'
              : type === "cycle"
                ? '"ASR outcome,Bonus payout,Promotion cycle"'
                : type.startsWith("enum:")
                  ? `"${type.slice(5).split("|").join(",")}"`
                  : null;
      if (list) for (let r = 2; r <= 2000; r++) ws.getCell(`${letter}${r}`).dataValidation = { type: "list", allowBlank: true, formulae: [list] };
    });
  }
  return wb.xlsx.writeBuffer();
}

module.exports = { SHEETS, readWorkbook, buildTemplate, parseDate, readCell };
