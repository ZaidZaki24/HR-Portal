"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileSpreadsheet, TriangleAlert, Upload } from "lucide-react";
import { Button, Callout, Card, Spinner, useToast } from "@/components/ui";
import type { Competency, JobRole } from "@/lib/types";

interface Preview {
  competencies: Competency[];
  roles: JobRole[];
  problems: string[];
}

/**
 * Upload the whole framework at once.
 *
 * One master sheet — one row per Role × Competency — becomes the platform's
 * competencies and its roles together, with the level each role requires.
 * Everything downstream (assessment scope, targets, plans) reads from what
 * this writes, so the framework is data the organisation owns, never code.
 */
export function MasterFrameworkUpload({
  liveCompetencies,
  liveRoles,
}: {
  liveCompetencies: number;
  liveRoles: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File) => {
    setError(null);
    setPreview(null);
    setParsing(true);
    setFileName(file.name);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch("/api/framework/import", { method: "POST", body });
      const data = (await res.json()) as Preview & { error?: string };
      if (!res.ok) {
        setError(data.error ?? "That sheet could not be read.");
        return;
      }
      setPreview({ competencies: data.competencies, roles: data.roles, problems: data.problems ?? [] });
    } catch {
      setError("The upload did not reach the server. Try again.");
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const commit = async () => {
    if (!preview) return;
    setSaving(true);
    try {
      const res = await fetch("/api/framework/import", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ competencies: preview.competencies, roles: preview.roles }),
      });
      const data = (await res.json()) as { error?: string; competencies?: number; roles?: number };
      if (!res.ok) {
        setError(data.error ?? "The framework could not be saved.");
        return;
      }
      toast.push({
        tone: "success",
        title: "Framework published",
        body: `${data.competencies} competencies and ${data.roles} roles are now live. Assessments and plans use them from now on.`,
      });
      setPreview(null);
      setFileName("");
      router.refresh();
    } catch {
      setError("The connection dropped before the framework could be saved.");
    } finally {
      setSaving(false);
    }
  };

  const domains = preview
    ? [...new Set(preview.competencies.map((c) => c.domain))].sort()
    : [];

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <h2 className="text-body font-semibold">Upload the competency framework</h2>
          <p className="mt-1 text-label text-muted">
            {liveCompetencies} competencies · {liveRoles} roles live · uploading replaces all of them
          </p>
        </div>
        <div>
          <Button onClick={() => fileRef.current?.click()} loading={parsing}>
            {parsing ? <Spinner /> : <Upload size={15} />} Upload sheet
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,.tsv,.txt"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
            }}
          />
        </div>
      </Card>

      {error ? (
        <Callout tone="danger" icon={<TriangleAlert size={15} />}>
          {error}
        </Callout>
      ) : null}

      {preview ? (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet size={16} className="text-brand" />
              <h3 className="text-body font-semibold">{fileName}</h3>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setPreview(null);
                  setFileName("");
                }}
              >
                Cancel
              </Button>
              <Button onClick={() => void commit()} loading={saving}>
                {saving ? <Spinner /> : <Check size={15} />} Publish framework
              </Button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              { label: "Competencies", value: preview.competencies.length },
              { label: "Roles", value: preview.roles.length },
              { label: "Domains", value: domains.length },
              {
                label: "Mappings",
                value: preview.roles.reduce((n, r) => n + r.requirements.length, 0),
              },
            ].map((s) => (
              <div key={s.label} className="rounded-lg bg-sunken p-3">
                <p className="tnum text-title font-semibold">{s.value}</p>
                <p className="text-label text-muted">{s.label}</p>
              </div>
            ))}
          </div>

          {domains.length ? (
            <p className="mt-3 text-label text-muted">Domains: {domains.join(" · ")}</p>
          ) : null}

          {preview.problems.length ? (
            <div className="mt-4 rounded-lg bg-warning-soft p-4">
              <p className="text-support font-medium text-warning">Read with warnings</p>
              <ul className="mt-2 space-y-1">
                {preview.problems.slice(0, 6).map((p) => (
                  <li key={p} className="text-label text-warning">
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* A sample so the admin can eyeball the mapping before publishing. */}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-support">
              <thead>
                <tr className="border-b border-line text-label uppercase tracking-[0.06em] text-subtle">
                  <th className="px-3 py-2 text-left font-semibold">Role</th>
                  <th className="px-3 py-2 text-left font-semibold">Competencies → target level</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule-soft">
                {preview.roles.slice(0, 6).map((r) => {
                  const byId = new Map(preview.competencies.map((c) => [c.id, c.name]));
                  return (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5 font-medium">{r.name}</td>
                      <td className="px-3 py-2.5 text-muted">
                        {r.requirements
                          .map((req) => `${byId.get(req.competencyId) ?? req.competencyId} (L${req.targetLevel})`)
                          .join(", ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {preview.roles.length > 6 ? (
              <p className="mt-2 text-label text-muted">…and {preview.roles.length - 6} more roles.</p>
            ) : null}
          </div>
        </Card>
      ) : null}

      {/* -------------------------- the file format -------------------- */}
      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3.5">
          <h3 className="text-support font-semibold">What the sheet needs</h3>
          <p className="mt-0.5 text-label text-muted">
            One row per role–competency pairing. Columns are matched by name, in any order. Extra
            columns are ignored.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-support">
            <thead>
              <tr className="border-b border-line text-label uppercase tracking-[0.06em] text-subtle">
                <th className="px-5 py-2.5 text-left font-semibold">Column</th>
                <th className="px-5 py-2.5 text-left font-semibold">What goes in it</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule-soft">
              {[
                ["Domain", "Top-level grouping, e.g. AI, Legal, Digital."],
                ["Job Family", "Sub-grouping within the domain."],
                ["Role", "The job role. Each distinct role becomes an assignable role."],
                ["Grade", "The level this role needs on this competency, e.g. L3. Maps to a 1–7 target."],
                ["Competency", "The competency name. Repeated rows build the role’s requirement list."],
                ["Definition", "One sentence on what the competency covers."],
                ["L1 – L7", "Behaviour at each level, kept as levels 1–7."],
                ["Comment", "Optional. “Core”/“primary” here flags a critical requirement."],
              ].map(([col, note]) => (
                <tr key={col}>
                  <td className="px-5 py-3">
                    <code className="rounded bg-sunken px-1.5 py-0.5 text-label">{col}</code>
                  </td>
                  <td className="px-5 py-3 text-muted">{note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
