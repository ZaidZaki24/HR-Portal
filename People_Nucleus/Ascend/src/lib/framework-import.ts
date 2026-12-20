import { unzipSync, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { parseGrid } from "./csv";
import type { Competency, JobRole, ProficiencyLevel } from "./types";
import { MAX_LEVEL } from "./types";

/* ==================================================================== *
 * Importing a competency framework from the organisation's own workbook.
 *
 * The framework is data, uploaded — never hardcoded. This turns a master
 * sheet (one row per Role × Competency, the shape HR actually maintains) into
 * the platform's competencies AND its roles, with the role→competency→level
 * mappings that assessment and planning run on.
 *
 * Expected columns (matched by header text, order-independent):
 *   Domain · Job Family · Role · Grade · Competency · Definition ·
 *   L1 … L7 (the level descriptors) · Comment
 *
 * The source scale is SFIA's seven levels; Ascend runs on five. The fold is
 * documented and lives in ONE place (SFIA_TO_ASCEND) so it can be revised
 * without hunting through the code — L1→1, L2→2, L3→3, L4→4, and the three
 * senior SFIA levels (L5-L7) map onto Expert(5), mirroring the four tiers the
 * source workbook itself buckets them into.
 * ==================================================================== */

export interface ImportResult {
  competencies: Competency[];
  roles: JobRole[];
  problems: string[];
}

/* ------------------------------ xlsx reading ----------------------- */

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  // Force arrays for the repeating elements so a single-row sheet and a
  // many-row sheet parse to the same shape.
  isArray: (name) => ["sheet", "row", "c", "si", "r", "Relationship"].includes(name),
});

/** Text of one shared-string entry — plain, or assembled from styled runs. */
function siText(si: unknown): string {
  if (si == null) return "";
  if (typeof si === "string") return si;
  const node = si as Record<string, unknown>;
  const t = node.t;
  if (typeof t === "string") return t;
  if (t && typeof t === "object") return String((t as Record<string, unknown>)["#text"] ?? "");
  const runs = node.r as unknown[] | undefined;
  if (Array.isArray(runs)) return runs.map(siText).join("");
  return "";
}

/** "B12" → 1 (zero-based column index). */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * The fill colour that marks the assigned/target level in a role×competency
 * row. Excel "Green, Accent 6, Lighter 60%". A separate yellow highlight is
 * used elsewhere in the level columns and is deliberately NOT treated as the
 * target.
 */
const TARGET_GREEN = new Set(["FFC6E0B4", "FFA9D08E", "FF70AD47"]);

export interface Sheet {
  grid: string[][];
  /** green[r][c] — true where that cell carries the target-green fill. */
  green: boolean[][];
}

/** Reads the master worksheet from an .xlsx: cell values plus which are green. */
function readXlsx(bytes: Uint8Array): Sheet {
  const files = unzipSync(bytes);
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : "");

  const shared: string[] = [];
  if (files["xl/sharedStrings.xml"]) {
    const sst = xml.parse(read("xl/sharedStrings.xml")) as {
      sst?: { si?: unknown[] };
    };
    for (const si of sst.sst?.si ?? []) shared.push(siText(si));
  }

  // Style table → for each cell style index, is its fill the target green?
  // cellXfs[styleIndex].fillId → fills[fillId].patternFill.fgColor.rgb
  const styleGreen: boolean[] = [];
  if (files["xl/styles.xml"]) {
    const styles = xml.parse(read("xl/styles.xml")) as {
      styleSheet?: {
        fills?: { fill?: { patternFill?: { fgColor?: { "@_rgb"?: string } } }[] };
        cellXfs?: { xf?: { "@_fillId"?: string }[] };
      };
    };
    const fills = styles.styleSheet?.fills?.fill ?? [];
    const fillGreen = fills.map((f) =>
      TARGET_GREEN.has((f.patternFill?.fgColor?.["@_rgb"] ?? "").toUpperCase()),
    );
    const xfs = styles.styleSheet?.cellXfs?.xf ?? [];
    xfs.forEach((xf, i) => {
      styleGreen[i] = fillGreen[Number(xf["@_fillId"] ?? 0)] ?? false;
    });
  }

  // Pick the worksheet: prefer one whose name mentions "master" or
  // "compilation", else the first. The name→file link goes via the rels map.
  const wb = xml.parse(read("xl/workbook.xml")) as {
    workbook?: { sheets?: { sheet?: { "@_name"?: string; "@_r:id"?: string }[] } };
  };
  const sheets = wb.workbook?.sheets?.sheet ?? [];
  const rels = xml.parse(read("xl/_rels/workbook.xml.rels")) as {
    Relationships?: { Relationship?: { "@_Id"?: string; "@_Target"?: string }[] };
  };
  const relTarget = new Map<string, string>();
  for (const r of rels.Relationships?.Relationship ?? []) {
    if (r["@_Id"] && r["@_Target"]) relTarget.set(r["@_Id"], r["@_Target"]);
  }
  const chosen =
    sheets.find((s) => /master|compilation/i.test(s["@_name"] ?? "")) ?? sheets[0];
  let target = "worksheets/sheet1.xml";
  const rid = chosen?.["@_r:id"];
  if (rid && relTarget.has(rid)) target = relTarget.get(rid)!;
  const path = target.startsWith("/")
    ? target.slice(1)
    : `xl/${target.replace(/^xl\//, "")}`;

  const ws = xml.parse(read(path)) as {
    worksheet?: { sheetData?: { row?: { c?: Record<string, unknown>[] }[] } };
  };
  const rows = ws.worksheet?.sheetData?.row ?? [];

  const grid: string[][] = [];
  const green: boolean[][] = [];
  for (const row of rows) {
    const cells: string[] = [];
    const flags: boolean[] = [];
    for (const c of row.c ?? []) {
      const ref = String(c["@_r"] ?? "A1");
      const type = c["@_t"];
      const v = c.v as unknown;
      const is = c.is as Record<string, unknown> | undefined;
      let value = "";
      if (type === "s" && v != null) value = shared[Number(v)] ?? "";
      else if (type === "inlineStr" && is) value = siText(is);
      else if (v != null) value = typeof v === "object" ? String((v as Record<string, unknown>)["#text"] ?? "") : String(v);
      const i = colIndex(ref);
      cells[i] = value;
      flags[i] = c["@_s"] != null && styleGreen[Number(c["@_s"])] === true;
    }
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === undefined) cells[i] = "";
      if (flags[i] === undefined) flags[i] = false;
    }
    grid.push(cells);
    green.push(flags);
  }
  return { grid, green };
}

/** Reads a master sheet from either an .xlsx or a CSV/TSV export. */
export function readMasterSheet(filename: string, bytes: Uint8Array): Sheet {
  if (/\.xlsx$/i.test(filename)) return readXlsx(bytes);
  // CSV carries no cell styling, so there is no green to read — targets fall
  // back to the Grade column.
  const grid = parseGrid(strFromU8(bytes));
  return { grid, green: grid.map((row) => row.map(() => false)) };
}

/* ------------------------------ the transform ---------------------- */

const SFIA_TO_ASCEND: Record<number, ProficiencyLevel> = {
  1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7,
};

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A grade like "L3", "L2 / Contractual", "L2/L3" → an Ascend target level. */
function gradeToTarget(grade: string): ProficiencyLevel {
  const m = /L\s*([1-7])/i.exec(grade);
  if (m) return SFIA_TO_ASCEND[Number(m[1])];
  return 3; // Contractor / unlabelled — a sensible mid target
}

/** Locate each expected column by its header text, tolerant of reordering. */
function mapColumns(header: string[]): {
  domain: number; family: number; role: number; grade: number;
  competency: number; definition: number; comment: number;
  levels: Record<number, number>; // SFIA level 1-7 → column index
} {
  const find = (test: (h: string) => boolean) => header.findIndex((h) => test(clean(h).toLowerCase()));
  const levels: Record<number, number> = {};
  header.forEach((h, i) => {
    const m = /^l\s*([1-7])\b/.exec(clean(h).toLowerCase());
    if (m) levels[Number(m[1])] = i;
  });
  return {
    domain: find((h) => h.startsWith("domain")),
    family: find((h) => h.includes("family")),
    role: find((h) => h === "role" || h.startsWith("role")),
    grade: find((h) => h.startsWith("grade")),
    competency: find((h) => h.startsWith("competency")),
    definition: find((h) => h.startsWith("definition")),
    comment: find((h) => h.startsWith("comment")),
    levels,
  };
}

/** Fills Ascend levels 1..7 from whatever SFIA levels the row supplied. */
function buildDescriptors(sfia: Record<number, string>): Record<string, string> {
  // Each Ascend bucket takes the highest SFIA level mapped to it (so bucket 5
  // prefers L7 > L6 > L5), giving the richest available text.
  const bucket: Record<number, { sfia: number; text: string }> = {};
  for (const [lvlStr, text] of Object.entries(sfia)) {
    const lvl = Number(lvlStr);
    const a = SFIA_TO_ASCEND[lvl];
    if (!bucket[a] || lvl > bucket[a].sfia) bucket[a] = { sfia: lvl, text };
  }
  const out: Record<string, string> = {};
  for (let a = 1; a <= MAX_LEVEL; a++) if (bucket[a]) out[String(a)] = bucket[a].text;
  // Gap-fill from the nearest filled level rather than inventing text.
  for (let a = 1; a <= MAX_LEVEL; a++) {
    if (out[String(a)]) continue;
    let nearest: number | null = null;
    for (let d = 1; d < MAX_LEVEL; d++) {
      if (out[String(a - d)]) { nearest = a - d; break; }
      if (out[String(a + d)]) { nearest = a + d; break; }
    }
    out[String(a)] = nearest ? out[String(nearest)] : "Not defined at this level.";
  }
  return out;
}

/**
 * Turns a master sheet into competencies and roles.
 *
 * One row is one (Role, Competency) pairing. Competencies are de-duplicated
 * across rows; a role accumulates every competency listed against it.
 *
 * The TARGET level a role must reach on a competency is the GREEN-shaded cell
 * in that row's level columns — the level HR assigned — not the role's own
 * Grade. The two differ on purpose: a Grade-L3 role can carry an L4 target.
 * Where a row has no green cell (e.g. a competency with no level descriptors
 * at all), the target falls back to the Grade column.
 */
export function buildFramework(sheet: Sheet): ImportResult {
  const { grid, green } = sheet;
  const problems: string[] = [];
  if (grid.length < 2) {
    return { competencies: [], roles: [], problems: ["The sheet has no data rows."] };
  }

  const col = mapColumns(grid[0]);
  for (const [name, idx] of Object.entries({
    Domain: col.domain, Role: col.role, Competency: col.competency,
  })) {
    if (idx < 0) problems.push(`Could not find a "${name}" column in the header row.`);
  }
  if (col.role < 0 || col.competency < 0) {
    return { competencies: [], roles: [], problems };
  }

  interface CompAcc {
    domain: string;
    definition: string;
    sfia: Record<number, string>;
    criticalRoles: Set<string>;
  }
  const comps = new Map<string, CompAcc>();
  const roleAcc = new Map<
    string,
    {
      domain: string;
      family: string;
      grade: string;
      reqs: { comp: string; target: ProficiencyLevel; critical: boolean }[];
    }
  >();
  let greenTargets = 0;

  for (let r = 1; r < grid.length; r++) {
    const row = grid[r];
    const flags = green[r] ?? [];
    const cell = (i: number) => (i >= 0 ? clean(row[i]) : "");
    const role = cell(col.role);
    const comp = cell(col.competency);
    if (!role || !comp) continue; // spacer / incomplete row

    const domain = cell(col.domain);
    const family = cell(col.family) || domain;
    const grade = cell(col.grade);
    const definition = cell(col.definition);
    const comment = cell(col.comment).toLowerCase();
    const critical = /\b(core|primary|key|central|main|essential)\b/.test(comment);

    const sfia: Record<number, string> = {};
    let greenLevel: number | null = null;
    for (const [lvlStr, ci] of Object.entries(col.levels)) {
      const lvl = Number(lvlStr);
      if (cell(ci)) sfia[lvl] = cell(ci);
      // The green cell is the target. If more than one is green, the highest
      // level wins — the most ambitious reading of an ambiguous row.
      if (flags[ci] && (greenLevel === null || lvl > greenLevel)) greenLevel = lvl;
    }

    // Target: green cell first, then the Grade, then a sensible middle.
    const target =
      greenLevel !== null ? SFIA_TO_ASCEND[greenLevel] : gradeToTarget(grade);
    if (greenLevel !== null) greenTargets++;

    if (!comps.has(comp)) {
      comps.set(comp, { domain, definition, sfia, criticalRoles: new Set() });
    }
    const acc = comps.get(comp)!;
    // A later row may carry level text an earlier one lacked — merge them.
    for (const [lvl, text] of Object.entries(sfia)) {
      if (!acc.sfia[Number(lvl)]) acc.sfia[Number(lvl)] = text;
    }
    if (critical) acc.criticalRoles.add(role);

    const ra = roleAcc.get(role) ?? { domain, family, grade, reqs: [] };
    ra.reqs.push({ comp, target, critical });
    roleAcc.set(role, ra);
  }

  // Emit competencies with stable, unique ids.
  const compId = new Map<string, string>();
  const usedComp = new Set<string>();
  const competencies: Competency[] = [];
  for (const [name, acc] of comps) {
    let id = slug(name) || `competency-${competencies.length + 1}`;
    while (usedComp.has(id)) id += "-x";
    usedComp.add(id);
    compId.set(name, id);
    competencies.push({
      id,
      name,
      domain: acc.domain || "General",
      summary: acc.definition || name,
      levelDescriptors: buildDescriptors(acc.sfia),
      // One clean sub-skill per competency. Richer sub-skill sets can be
      // generated by the agent later; a fabricated split of the definition
      // is worse than the competency's own name.
      subSkills: [name],
      criticalFor: [...acc.criticalRoles].sort(),
      hoursPerLevel: 12,
    });
  }

  // Emit roles.
  const usedRole = new Set<string>();
  const roles: JobRole[] = [];
  for (const [name, ra] of roleAcc) {
    let id = slug(name) || `role-${roles.length + 1}`;
    while (usedRole.has(id)) id += "-x";
    usedRole.add(id);
    roles.push({
      id,
      name,
      family: ra.family,
      grade: ra.grade || undefined,
      description: `${ra.domain}${ra.family && ra.family !== ra.domain ? ` · ${ra.family}` : ""}`,
      requirements: ra.reqs.map((req) => ({
        competencyId: compId.get(req.comp)!,
        targetLevel: req.target,
        critical: req.critical,
      })),
      createdAt: new Date().toISOString(),
    });
  }

  if (!competencies.length) problems.push("No competencies were found in the sheet.");
  if (!roles.length) problems.push("No roles were found in the sheet.");
  if (greenTargets === 0 && grid.length > 2) {
    problems.push(
      "No green-shaded target cells were detected, so target levels came from the Grade column. If you exported to CSV, cell shading is lost — upload the .xlsx to use the assigned (green) targets.",
    );
  }

  return { competencies, roles, problems };
}
