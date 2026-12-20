"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Check, Download, TriangleAlert, Upload } from "lucide-react";
import { Button, Callout, Card, Spinner, useToast } from "@/components/ui";
import { parseSheet, splitList, toCsv } from "@/lib/csv";
import type { Row } from "@/lib/csv";
import type { Competency, Resource } from "@/lib/types";
import { MAX_LEVEL } from "@/lib/types";

/* ==================================================================== *
 * Bulk-editing the framework and the catalogue by spreadsheet.
 *
 * This replaced a JSON textarea. Nobody maintains an organisation's
 * competency framework by hand-editing JSON — it lives in a spreadsheet
 * that HR already owns, and a missing brace at 2am silently reverted the
 * lot. A CSV round-trip means the file can be edited by the people who own
 * the content, in the tool they already use.
 *
 * CSV rather than .xlsx: reading a real workbook needs a parser library,
 * and "Save as CSV" is one menu item in both Excel and Google Sheets. The
 * column contract below is stated on screen rather than in documentation
 * nobody opens, and a template can be downloaded pre-filled with whatever
 * is currently live.
 *
 * Nothing is written until the file parses cleanly AND the administrator
 * confirms a preview: an import that replaces the framework is the single
 * most destructive action in the console.
 * ==================================================================== */

export type SheetKind = "competencies" | "resources";

interface Column {
  key: string;
  label: string;
  required: boolean;
  note: string;
}

const COMPETENCY_COLUMNS: Column[] = [
  { key: "name", label: "name", required: true, note: "Competency name, e.g. “Prompt Engineering”." },
  { key: "domain", label: "domain", required: true, note: "Grouping, e.g. “Data Science & AI”." },
  { key: "summary", label: "summary", required: true, note: "One sentence on what good looks like." },
  {
    key: "subskills",
    label: "subSkills",
    required: true,
    note: "Semicolon-separated topics. Each is tested and scored on its own.",
  },
  { key: "level1", label: "level1", required: true, note: "What Foundational looks like here." },
  { key: "level2", label: "level2", required: true, note: "What Developing looks like." },
  { key: "level3", label: "level3", required: true, note: "What Proficient looks like." },
  { key: "level4", label: "level4", required: true, note: "What Advanced looks like." },
  { key: "level5", label: "level5", required: true, note: "What Expert looks like." },
  { key: "level6", label: "level6", required: false, note: "What Leading looks like (SFIA L6). Optional." },
  { key: "level7", label: "level7", required: false, note: "What Strategic looks like (SFIA L7). Optional." },
  {
    key: "hoursperlevel",
    label: "hoursPerLevel",
    required: false,
    note: "Benchmark hours to climb one level. Defaults to 12.",
  },
  { key: "id", label: "id", required: false, note: "Leave blank to generate from the name." },
];

const RESOURCE_COLUMNS: Column[] = [
  { key: "title", label: "title", required: true, note: "Exact title of the course, book or article." },
  { key: "provider", label: "provider", required: true, note: "Who publishes it." },
  {
    key: "modality",
    label: "modality",
    required: true,
    note: "Course · Interactive · Article · Video · Book · Podcast · Practice · Lab · SCORM · Coaching · On-the-job",
  },
  { key: "url", label: "url", required: true, note: "Direct link. Must start with http." },
  { key: "minutes", label: "minutes", required: true, note: "Whole minutes to complete." },
  {
    key: "competencyids",
    label: "competencyIds",
    required: true,
    note: "Semicolon-separated competency ids this develops.",
  },
  { key: "levelfrom", label: "levelFrom", required: true, note: "Lowest level it suits, 1–7." },
  { key: "levelto", label: "levelTo", required: true, note: "Highest level it suits, 1–7." },
  { key: "summary", label: "summary", required: true, note: "One sentence on what the learner gets." },
  { key: "quality", label: "quality", required: false, note: "1–5 editorial rating. Defaults to 4." },
  { key: "access", label: "access", required: false, note: "Free · Subscription · Paid. Defaults to Free." },
  { key: "id", label: "id", required: false, note: "Leave blank to generate from the title." },
  { key: "governance", label: "governance", required: false, note: "yes for a governance (mandatory/compliance) course everyone completes. Skills optional for these." },
];

const MODALITIES = [
  "Course", "Interactive", "Article", "Video", "Book", "Podcast",
  "Practice", "Lab", "SCORM", "Coaching", "Assessment", "On-the-job",
];

const slug = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);

interface Parsed {
  valid: (Competency | Resource)[];
  problems: { row: number; message: string }[];
}

function parseCompetencies(rows: Row[]): Parsed {
  const valid: Competency[] = [];
  const problems: Parsed["problems"] = [];

  rows.forEach((row, i) => {
    const line = i + 2; // header is line 1
    const name = row.name;
    if (!name) {
      problems.push({ row: line, message: "name is empty" });
      return;
    }
    const subSkills = splitList(row.subskills ?? "");
    if (!subSkills.length) {
      problems.push({ row: line, message: `${name}: subSkills is empty` });
      return;
    }
    const missingLevel = [1, 2, 3, 4, 5].find((l) => !row[`level${l}`]);
    if (missingLevel) {
      problems.push({ row: line, message: `${name}: level${missingLevel} is empty` });
      return;
    }
    if (!row.domain) {
      problems.push({ row: line, message: `${name}: domain is empty` });
      return;
    }

    const hours = Number(row.hoursperlevel);
    valid.push({
      id: row.id || slug(name),
      name,
      domain: row.domain,
      summary: row.summary || `What good ${name.toLowerCase()} looks like here.`,
      levelDescriptors: {
        "1": row.level1, "2": row.level2, "3": row.level3,
        "4": row.level4, "5": row.level5,
        ...(row.level6 ? { "6": row.level6 } : {}),
        ...(row.level7 ? { "7": row.level7 } : {}),
      },
      subSkills,
      criticalFor: [],
      hoursPerLevel: Number.isFinite(hours) && hours > 0 ? hours : 12,
    });
  });

  return { valid, problems };
}

function parseResources(rows: Row[], competencyIds: Set<string>): Parsed {
  const valid: Resource[] = [];
  const problems: Parsed["problems"] = [];

  rows.forEach((row, i) => {
    const line = i + 2;
    const title = row.title;
    if (!title) {
      problems.push({ row: line, message: "title is empty" });
      return;
    }
    if (!/^https?:\/\//i.test(row.url ?? "")) {
      problems.push({ row: line, message: `${title}: url must start with http` });
      return;
    }
    if (!MODALITIES.includes(row.modality)) {
      problems.push({
        row: line,
        message: `${title}: modality “${row.modality || "(blank)"}” is not one of ${MODALITIES.join(", ")}`,
      });
      return;
    }
    const minutes = Number(row.minutes);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      problems.push({ row: line, message: `${title}: minutes must be a positive number` });
      return;
    }
    const ids = splitList(row.competencyids ?? "");
    const governance = /^(y|yes|true|1)$/i.test((row.governance ?? "").trim());
    if (!ids.length && !governance) {
      problems.push({ row: line, message: `${title}: competencyIds is empty` });
      return;
    }
    // An id that matches nothing is the failure that hurts: the row imports,
    // and the resource is invisible to every plan for ever.
    const unknown = ids.filter((id) => !competencyIds.has(id));
    if (unknown.length) {
      problems.push({
        row: line,
        message: `${title}: no competency with id ${unknown.join(", ")}`,
      });
      return;
    }
    const from = Number(row.levelfrom);
    const to = Number(row.levelto);
    if (![from, to].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL)) {
      problems.push({ row: line, message: `${title}: levelFrom and levelTo must be 1–7` });
      return;
    }

    const quality = Number(row.quality);
    valid.push({
      id: row.id || slug(title),
      title,
      provider: row.provider || "Unknown",
      modality: row.modality as Resource["modality"],
      url: row.url,
      minutes: Math.round(minutes),
      competencyIds: ids,
      levelBand: [Math.min(from, to), Math.max(from, to)] as Resource["levelBand"],
      summary: row.summary || title,
      quality: (Number.isInteger(quality) && quality >= 1 && quality <= 5
        ? quality
        : 4) as Resource["quality"],
      access: (["Free", "Subscription", "Paid"].includes(row.access)
        ? row.access
        : "Free") as Resource["access"],
      ...(governance ? { governance: true } : {}),
    });
  });

  return { valid, problems };
}

export function SheetUpload({
  kind,
  competencies,
  resources,
}: {
  kind: SheetKind;
  competencies: Competency[];
  resources: Resource[];
}) {
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [fileName, setFileName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const columns = kind === "competencies" ? COMPETENCY_COLUMNS : RESOURCE_COLUMNS;
  const live = kind === "competencies" ? competencies.length : resources.length;

  const template = () => {
    if (kind === "competencies") {
      const headers = COMPETENCY_COLUMNS.map((c) => c.label);
      const rows = competencies.map((c) => [
        c.name, c.domain, c.summary, c.subSkills.join("; "),
        c.levelDescriptors["1"] ?? "", c.levelDescriptors["2"] ?? "",
        c.levelDescriptors["3"] ?? "", c.levelDescriptors["4"] ?? "",
        c.levelDescriptors["5"] ?? "", c.levelDescriptors["6"] ?? "", c.levelDescriptors["7"] ?? "",
        String(c.hoursPerLevel), c.id,
      ]);
      return toCsv(headers, rows);
    }
    const headers = RESOURCE_COLUMNS.map((c) => c.label);
    const rows = resources.map((r) => [
      r.title, r.provider, r.modality, r.url, String(r.minutes),
      r.competencyIds.join("; "), String(r.levelBand[0]), String(r.levelBand[1]),
      r.summary, String(r.quality), r.access, r.id, r.governance ? "yes" : "",
    ]);
    return toCsv(headers, rows);
  };

  const onFile = async (file: File) => {
    setError(null);
    setFileName(file.name);
    try {
      const text = await file.text();
      const sheet = parseSheet(text);
      if (!sheet.rows.length) {
        setParsed(null);
        setError("That file has a header row but no data rows.");
        return;
      }
      const missing = columns
        .filter((c) => c.required)
        .filter((c) => !(c.key in sheet.rows[0]));
      if (missing.length) {
        setParsed(null);
        setError(
          `Missing required column${missing.length === 1 ? "" : "s"}: ${missing
            .map((c) => c.label)
            .join(", ")}. Download the template to see the expected header row.`,
        );
        return;
      }
      setParsed(
        kind === "competencies"
          ? parseCompetencies(sheet.rows)
          : parseResources(sheet.rows, new Set(competencies.map((c) => c.id))),
      );
    } catch {
      setParsed(null);
      setError("That file could not be read. Save it as CSV and try again.");
    }
  };

  const commit = async () => {
    if (!parsed?.valid.length) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/framework", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [kind]: parsed.valid }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "That import could not be saved.");
        return;
      }
      toast.push({
        tone: "success",
        title: `${parsed.valid.length} ${kind === "competencies" ? "competencies" : "resources"} imported`,
        body: "Everything downstream — assessments, gaps and plans — uses this from now on.",
      });
      setParsed(null);
      setFileName("");
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch {
      setError("The connection dropped before the import could be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* ------------------------- the actions ------------------------ */}
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <h2 className="text-body font-semibold">
            {kind === "competencies" ? "Competency framework" : "Content catalogue"}
          </h2>
          <p className="mt-1 text-label text-muted">
            {live} live · uploading replaces all of them
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(template())}`}
            download={`${kind}.csv`}
            className="inline-flex h-10 items-center gap-2 rounded-pill bg-surface px-4 text-support font-medium shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors hover:bg-surface-2"
          >
            <Download size={15} /> Download current as CSV
          </a>
          <Button onClick={() => fileRef.current?.click()}>
            <Upload size={15} /> Upload CSV
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
            }}
          />
        </div>
      </Card>

      {error ? (
        <Callout tone="danger" icon={<TriangleAlert size={15} />}>
          {error}
        </Callout>
      ) : null}

      {/* -------------------------- the preview ----------------------- */}
      {parsed ? (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-body font-semibold">{fileName}</h3>
              <p className="mt-1 text-label text-muted">
                {parsed.valid.length} row{parsed.valid.length === 1 ? "" : "s"} ready
                {parsed.problems.length
                  ? ` · ${parsed.problems.length} rejected`
                  : " · nothing rejected"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setParsed(null);
                  setFileName("");
                  if (fileRef.current) fileRef.current.value = "";
                }}
              >
                Cancel
              </Button>
              <Button onClick={() => void commit()} disabled={!parsed.valid.length} loading={saving}>
                {saving ? <Spinner /> : <Check size={15} />}
                Replace {live} with {parsed.valid.length}
              </Button>
            </div>
          </div>

          {parsed.problems.length ? (
            <div className="mt-4 rounded-lg bg-danger-soft p-4">
              <p className="text-support font-medium text-danger">
                These rows will not be imported
              </p>
              <ul className="mt-2 space-y-1">
                {parsed.problems.slice(0, 8).map((problem) => (
                  <li key={`${problem.row}-${problem.message}`} className="text-label text-danger">
                    Line {problem.row}: {problem.message}
                  </li>
                ))}
              </ul>
              {parsed.problems.length > 8 ? (
                <p className="mt-2 text-label text-danger">
                  …and {parsed.problems.length - 8} more.
                </p>
              ) : null}
            </div>
          ) : null}

          {parsed.valid.length ? (
            <ul className="mt-4 divide-y divide-rule-soft border-t border-line">
              {parsed.valid.slice(0, 6).map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-baseline gap-2 py-2.5">
                  <span className="text-support font-medium">
                    {"name" in entry ? entry.name : entry.title}
                  </span>
                  <span className="text-label text-muted">
                    {"subSkills" in entry
                      ? `${entry.subSkills.length} sub-skills`
                      : `${entry.provider} · ${entry.minutes} min`}
                  </span>
                </li>
              ))}
              {parsed.valid.length > 6 ? (
                <li className="py-2.5 text-label text-muted">
                  …and {parsed.valid.length - 6} more.
                </li>
              ) : null}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {/* ------------------------ the file format --------------------- */}
      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3.5">
          <h3 className="text-support font-semibold">File format</h3>
          <p className="mt-0.5 text-label text-muted">
            One row per {kind === "competencies" ? "competency" : "resource"}, with this header
            row. Save as CSV from Excel or Google Sheets.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-support">
            <thead>
              <tr className="border-b border-line text-label uppercase tracking-[0.06em] text-subtle">
                <th className="px-5 py-2.5 text-left font-semibold">Column</th>
                <th className="px-3 py-2.5 text-left font-semibold">Required</th>
                <th className="px-5 py-2.5 text-left font-semibold">What goes in it</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule-soft">
              {columns.map((column) => (
                <tr key={column.key}>
                  <td className="px-5 py-3">
                    <code className="rounded bg-sunken px-1.5 py-0.5 text-label">
                      {column.label}
                    </code>
                  </td>
                  {/* Plain words, not badges: a column of eleven red pills
                      reads as eleven errors rather than a specification. */}
                  <td className="px-3 py-3">
                    <span className={column.required ? "font-medium" : "text-subtle"}>
                      {column.required ? "Required" : "Optional"}
                    </span>
                  </td>
                  <td className={clsx("px-5 py-3 text-muted", "min-w-[280px]")}>{column.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
