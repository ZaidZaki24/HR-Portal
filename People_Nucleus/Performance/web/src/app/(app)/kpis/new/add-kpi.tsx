"use client";

import { useState } from "react";

import type { ChoiceGroup } from "@/components/forms/form";
import type { GoalAgentStatus, UsedDraft } from "@/lib/goal-agent";

import { GoalAgentBox } from "../goal-agent";
import { KpiForm } from "../kpi-form";

/**
 * Add a KPI: the Goal Agent's box, when it is on for the person's entity
 * (R-07), above the KPI form. Using a draft fills the form, where everything
 * stays editable; the form works the same without the agent.
 */
export function AddKpi({
  planYear,
  groups,
  weights,
  agent,
  words,
}: {
  planYear: number;
  groups: ChoiceGroup[];
  weights: string;
  agent: GoalAgentStatus | undefined;
  /** Words the voice assistant brought: the Goal Agent drafts them at once. */
  words?: string;
}) {
  const [draft, setDraft] = useState<UsedDraft | null>(null);
  return (
    <>
      {agent?.enabled ? (
        <GoalAgentBox planYear={planYear} onUse={setDraft} words={words} />
      ) : agent?.message ? (
        <p
          className="glass mb-6 max-w-xl rounded-2xl border px-4 py-3 text-sm"
          data-testid="agent-off"
        >
          {agent.message}
        </p>
      ) : null}
      {agent?.enabled ? <h2 className="title-section mb-4">The KPI</h2> : null}
      <KpiForm
        mode={{ kind: "create", planYear }}
        groups={groups}
        weights={weights}
        label="Add a KPI"
        draft={draft}
      />
    </>
  );
}
