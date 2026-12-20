"use client";

import { useState } from "react";
import { Badge, Card } from "./ui";
import { PROFICIENCY_FRAMEWORK } from "@/lib/types";
import type { AssessmentRun, Competency, ProficiencyLevel } from "@/lib/types";

/* ==================================================================== *
 * Previous attempts, one at a time.
 *
 * Stacking every attempt down the page buried the current one under
 * history nobody had asked for. A selector shows one report at a time and
 * keeps the page the same height whether there is one attempt or twelve.
 * ==================================================================== */

const STANDING_TONE = {
  solid: "success",
  partial: "warning",
  weak: "danger",
  unproven: "neutral",
} as const;

export function AttemptHistory({
  runs,
  competencies,
  targets,
}: {
  runs: AssessmentRun[];
  competencies: Competency[];
  targets: Record<string, ProficiencyLevel>;
}) {
  const [selectedId, setSelectedId] = useState(runs[0]?.id ?? "");
  const byId = new Map(competencies.map((c) => [c.id, c]));
  const run = runs.find((r) => r.id === selectedId) ?? runs[0];
  if (!run) return null;

  const correct = run.responses.filter((r) => r.correct).length;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-support font-semibold">Previous attempts</h2>
          <p className="mt-0.5 text-label text-muted">
            {runs.length} on record · {run.minutes} min · {correct}/{run.responses.length} correct
            {run.integrity?.terminated ? (
              <span className="font-semibold text-danger"> · ended early for leaving the window</span>
            ) : run.integrity?.violations ? (
              <span className="text-warning"> · {run.integrity.violations} integrity warning{run.integrity.violations === 1 ? "" : "s"}</span>
            ) : null}
          </p>
        </div>

        {runs.length > 1 ? (
          <label className="flex items-center gap-2 text-label text-muted">
            <span>Showing</span>
            <select
              value={run.id}
              onChange={(e) => setSelectedId(e.target.value)}
              aria-label="Choose an attempt to view"
              className="h-9 rounded-md bg-surface px-2.5 text-support shadow-[inset_0_0_0_1px_var(--line-strong)]"
            >
              {runs.map((option, index) => (
                <option key={option.id} value={option.id}>
                  {option.createdAt.slice(0, 10)}
                  {index === 0 ? " — most recent" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="text-label text-muted">{run.createdAt.slice(0, 10)}</span>
        )}
      </div>

      {/* ------------------------- the numbers ------------------------ */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse text-support">
          <thead>
            <tr className="border-b border-line text-label uppercase tracking-[0.06em] text-subtle">
              <th className="px-5 py-2.5 text-left font-semibold">Competency</th>
              <th className="px-3 py-2.5 text-left font-semibold">Measured</th>
              <th className="px-3 py-2.5 text-left font-semibold">Expected</th>
              <th className="px-3 py-2.5 text-right font-semibold">Gap</th>
              <th className="px-5 py-2.5 text-right font-semibold">Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule-soft">
            {run.results.map((result) => {
              const target = targets[result.competencyId];
              const gap = target ? Math.max(0, target - result.measuredLevel) : 0;
              return (
                <tr key={result.competencyId}>
                  <td className="px-5 py-3 font-medium">
                    {byId.get(result.competencyId)?.name ?? result.competencyId}
                  </td>
                  <td className="px-3 py-3">{PROFICIENCY_FRAMEWORK[result.measuredLevel]}</td>
                  <td className="px-3 py-3 text-muted">
                    {target ? PROFICIENCY_FRAMEWORK[target] : "—"}
                  </td>
                  <td className="px-3 py-3 text-right">
                    {gap > 0 ? (
                      <Badge tone={gap >= 2 ? "danger" : "warning"} size="sm">
                        +{gap}
                      </Badge>
                    ) : (
                      <Badge tone="success" size="sm">
                        met
                      </Badge>
                    )}
                  </td>
                  <td className="tnum px-5 py-3 text-right text-muted">
                    {result.itemsCorrect}/{result.itemsAttempted}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* --------------------- sub-skill findings --------------------- */}
      {run.evaluation?.length ? (
        <details className="border-t border-line">
          <summary className="cursor-pointer px-5 py-3 text-support font-medium text-muted hover:text-fg">
            Findings by sub-skill
          </summary>
          <div className="divide-y divide-rule-soft border-t border-line">
            {run.evaluation.map((entry) => (
              <div key={entry.competencyId} className="px-5 py-4">
                <h3 className="text-support font-semibold">
                  {byId.get(entry.competencyId)?.name ?? entry.competencyId}
                </h3>
                <ul className="mt-2.5 space-y-2">
                  {entry.subSkills.map((verdict) => (
                    <li
                      key={verdict.subSkill}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
                    >
                      <Badge
                        size="sm"
                        tone={STANDING_TONE[verdict.standing]}
                        className="w-[86px] justify-center"
                      >
                        {verdict.standing === "unproven" ? "not tested" : verdict.standing}
                      </Badge>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{verdict.subSkill}</span>
                        <span className="block text-label leading-relaxed text-muted">
                          {verdict.whatToWorkOn}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </Card>
  );
}
