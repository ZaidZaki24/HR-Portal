"use client";

import { Sparkles } from "lucide-react";
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";

import { ActionForm, TextareaField } from "@/components/forms/form";
import { VoluteLoader } from "@/components/loaders/volute-loader";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/lib/format";
import { initialFormState } from "@/lib/forms";
import {
  checkName,
  checkResult,
  confidenceText,
  GOAL_LABELS,
  GOAL_TEXT_MAX,
  goalSchema,
  providerText,
  usedDraft,
  type GoalDraft,
  type UsedDraft,
} from "@/lib/goal-agent";
import { measureText } from "@/lib/kpis";
import { progressText } from "@/lib/results";
import { kpiTypeLabel } from "@/lib/team-kpis";

import { draftGoal, rejectGoalDraft, type GoalState } from "./actions";

const NONE = "none";

/** The drafted fields that have a value, as label and value. */
function draftFacts(draft: GoalDraft): [string, string][] {
  const c = draft.draft;
  const rows: [string, string | null | undefined][] = [
    ["KPI", c.name],
    ["Kind", kpiTypeLabel(c.kpi_type)],
    ["Baseline", measureText(c.baseline, c.unit)],
    ["Threshold", measureText(c.threshold, c.unit)],
    ["Target", measureText(c.target, c.unit)],
    ["Stretch", measureText(c.stretch, c.unit)],
    ["Due date", c.due_date ? formatDay(c.due_date) : null],
    ["Evidence", c.evidence_source],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/**
 * The Goal Agent on the Add a KPI screen (plan 2C; UX-02 *): the person
 * writes the goal in their own words and gets a draft, up to three suggested
 * parents and the checks, each with its sources one tap away. The draft is
 * marked as a draft and decides nothing: the person uses it (and may then
 * edit anything in the form), or rejects it. Both are recorded by the backend.
 */
export function GoalAgentBox({
  planYear,
  onUse,
  words,
  showParents = true,
}: {
  planYear: number;
  onUse: (draft: UsedDraft | null) => void;
  /** Words brought by the voice assistant: drafted once, as if typed. */
  words?: string;
  /** False for a scorecard line, which links to nothing (A-107). */
  showParents?: boolean;
}) {
  const [state, action, pending] = useActionState(
    draftGoal.bind(null, planYear),
    initialFormState({ text: words ?? "" }) as GoalState,
  );
  const box = useRef<HTMLElement>(null);
  const autoDrafted = useRef(false);
  useEffect(() => {
    if (!words || autoDrafted.current) return;
    autoDrafted.current = true;
    // The same submit the person's click makes; nothing is saved by it.
    box.current?.querySelector("form")?.requestSubmit();
  }, [words]);
  // What the person did with each draft, by its id; a new draft starts open.
  const [done, setDone] = useState<Record<string, "used" | "rejected">>({});
  const [parent, setParent] = useState<Record<string, string>>({});
  const [rejecting, startRejecting] = useTransition();
  const [rejectFailed, setRejectFailed] = useState(false);

  const draft = state.status === "success" ? state.draft : undefined;
  const outcome = draft ? done[draft.suggestion_id] : undefined;
  const chosen = draft
    ? (parent[draft.suggestion_id] ?? draft.parents[0]?.id ?? NONE)
    : NONE;

  function use(current: GoalDraft) {
    onUse(
      usedDraft(
        current,
        current.parents.find((p) => p.id === chosen),
      ),
    );
    setDone((all) => ({ ...all, [current.suggestion_id]: "used" }));
  }

  function reject(current: GoalDraft) {
    setRejectFailed(false);
    startRejecting(async () => {
      if (await rejectGoalDraft(current.suggestion_id)) {
        onUse(null);
        setDone((all) => ({ ...all, [current.suggestion_id]: "rejected" }));
      } else {
        setRejectFailed(true);
      }
    });
  }

  return (
    <section
      ref={box}
      aria-labelledby="goal-agent-heading"
      className="agent-panel mb-10 max-w-xl rounded-2xl p-5 sm:p-6"
    >
      <h2
        id="goal-agent-heading"
        className="title-section flex items-center gap-2.5"
      >
        <span
          aria-hidden
          className="flex size-8 items-center justify-center rounded-full text-white"
          style={{ backgroundImage: "var(--brand-disc)" }}
        >
          <Sparkles className="size-4" />
        </span>
        Start from your own words
      </h2>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={goalSchema}
        labels={GOAL_LABELS}
        submitLabel={draft ? "Draft again" : "Draft a KPI"}
        pendingLabel="Drafting…"
        aria-label="Goal Agent"
      >
        <TextareaField
          name="text"
          required
          rows={3}
          maxLength={GOAL_TEXT_MAX}
          description="English or Urdu. For example “Sign up 400 new merchants in Lahore by end of June”."
        />
      </ActionForm>

      {pending ? (
        <p className="text-muted-foreground mt-4">
          <VoluteLoader label="The Goal Agent is drafting" />
        </p>
      ) : null}

      {draft && !pending && outcome !== "rejected" ? (
        <div
          className="border-border animate-rise mt-6 border-t pt-5"
          data-testid="goal-draft"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="title-sub">Draft from the Goal Agent</h3>
            <span className="bg-brand-tint text-brand-strong rounded-full px-2 py-0.5 text-xs font-bold">
              Draft
            </span>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            A suggestion, not a decision. Nothing is saved until you save the
            KPI below.
          </p>

          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {draftFacts(draft).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="tabular-nums" dir="auto">
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          {showParents ? (
            <fieldset className="mt-5">
              <legend className="text-sm font-medium">Suggested parents</legend>
              {draft.parents.length === 0 ? (
                <p className="text-muted-foreground mt-1 text-sm">
                  Nothing to link to yet: your manager has no agreed goals and
                  no scorecard line is published. Choose the parent in the form
                  once there is one.
                </p>
              ) : (
                <div className="mt-2 grid gap-2">
                  {[...draft.parents, null].map((option) => {
                    const value = option?.id ?? NONE;
                    return (
                      <label
                        key={value}
                        className="border-input has-checked:border-brand has-checked:bg-brand-tint has-focus-visible:ring-ring/50 flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors has-focus-visible:ring-3"
                      >
                        <input
                          type="radio"
                          name={`parent-${draft.suggestion_id}`}
                          value={value}
                          checked={chosen === value}
                          disabled={outcome === "used"}
                          onChange={() =>
                            setParent((all) => ({
                              ...all,
                              [draft.suggestion_id]: value,
                            }))
                          }
                          className="accent-brand mt-0.5 size-4 shrink-0 outline-none"
                        />
                        {option ? (
                          <span className="flex min-w-0 flex-col">
                            <span className="font-medium" dir="auto">
                              {option.path.join(" › ")}
                            </span>
                            <span className="text-muted-foreground text-xs">
                              {option.reason}
                            </span>
                            {/* How the parent is doing right now (section 5; plan R2-3A). */}
                            {option.progress ? (
                              <span className="text-xs tabular-nums">
                                {progressText(option.progress)}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span>None of these: I will choose in the form</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          ) : null}

          <h4 className="mt-5 text-sm font-medium">Checks</h4>
          <ul className="divide-border border-border mt-2 divide-y border-y text-sm">
            {draft.checks.map((check) => (
              <li
                key={check.name}
                className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[11rem_1fr]"
              >
                <span>
                  <span className="font-medium">{checkName(check)}</span>
                  <span className="text-muted-foreground">
                    : {checkResult(check)}
                  </span>
                </span>
                <span className="text-muted-foreground" dir="auto">
                  {check.detail}
                </span>
              </li>
            ))}
          </ul>

          <details className="mt-3">
            <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
              Sources and confidence
            </summary>
            <dl className="mt-1 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              <div className="contents">
                <dt className="text-muted-foreground">Confidence</dt>
                <dd>{confidenceText(draft.confidence)}</dd>
              </div>
              {draft.sources
                .filter(
                  (source) =>
                    showParents || source.part !== "Suggested parents",
                )
                .map((source) => (
                  <div key={source.part} className="contents">
                    <dt className="text-muted-foreground">{source.part}</dt>
                    <dd dir="auto">{source.source}</dd>
                  </div>
                ))}
              <div className="contents">
                <dt className="text-muted-foreground">Drafted by</dt>
                <dd>{providerText(draft)}</dd>
              </div>
            </dl>
          </details>

          {outcome === "used" ? (
            <p role="status" className="mt-4 text-sm font-medium">
              The draft is in the form below. Give it a weight, check the rest
              and submit.
            </p>
          ) : (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button
                type="button"
                className="h-11 px-4 md:h-9"
                disabled={rejecting}
                onClick={() => use(draft)}
              >
                Use this draft
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 px-4 md:h-9"
                disabled={rejecting}
                onClick={() => reject(draft)}
              >
                {rejecting ? "Rejecting…" : "Reject draft"}
              </Button>
              <p role="status" className="text-destructive text-sm">
                {rejectFailed
                  ? "The draft could not be rejected just now. Try again."
                  : ""}
              </p>
            </div>
          )}
        </div>
      ) : null}

      {draft && outcome === "rejected" ? (
        <p role="status" className="mt-4 text-sm" data-testid="draft-rejected">
          Draft rejected. Draft again, or enter the KPI yourself below.
        </p>
      ) : null}
    </section>
  );
}
