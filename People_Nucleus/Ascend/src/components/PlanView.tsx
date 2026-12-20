"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, Check, ChevronDown, RefreshCw } from "lucide-react";
import { Callout, EmptyState, LinkButton, Spinner, useToast } from "@/components/ui";
import { Page, Row, RowList, Section } from "@/components/ui/layout";
import { NextStep } from "@/components/ai/AiParts";
import { ActivityRow, PhaseLabel } from "@/components/learning/ActivityParts";
import { LevelText } from "@/components/learning/CompetencyParts";
import { formatMinutes, repairGapProse } from "@/lib/format";
import { PHASE_INTENT } from "@/lib/types";
import type { Competency, LearningPlan, PlanPhase } from "@/lib/types";

/* ==================================================================== *
 * The learning plan — the product's central object.
 *
 * The page is the plan and nothing else: the weeks, in three acts, with the
 * activities inside them. Everything that used to sit around it — the
 * narrative, the metric strip, the level grid, the adaptation log, the
 * rationale — was commentary ABOUT the plan rather than the plan, and it
 * pushed the thing the learner came for below the fold.
 *
 * The one exception is a not-feasible verdict, which stays: a plan that
 * cannot close the gap in the time available has to say so.
 * ==================================================================== */

export function PlanView({
  plan: initialPlan,
  competencies,
  daysLeft,
  currentWeek,
}: {
  plan: LearningPlan;
  competencies: Competency[];
  daysLeft: number;
  currentWeek: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const [plan, setPlan] = useState(initialPlan);
  const [pending, setPending] = useState<string | null>(null);
  const [adapting, setAdapting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const byId = useMemo(() => new Map(competencies.map((c) => [c.id, c])), [competencies]);

  const activities = plan.weeks.flatMap((w) => w.activities);
  const done = activities.filter((a) => a.status === "complete").length;
  const percent = activities.length ? Math.round((done / activities.length) * 100) : 0;

  // The week that actually holds the next unfinished activity, so a completed
  // week is never presented as the thing to work on.
  const openWeek =
    plan.weeks.find((w) => w.activities.some((a) => a.status !== "complete")) ??
    plan.weeks[Math.min(currentWeek, plan.weeks.length) - 1];
  const nextActivity = openWeek?.activities.find((a) => a.status !== "complete");
  const minutesLeft = activities
    .filter((a) => a.status !== "complete")
    .reduce((sum, a) => sum + a.minutes, 0);

  const [expanded, setExpanded] = useState<number[]>(openWeek ? [openWeek.week] : []);
  const toggleWeek = (week: number) =>
    setExpanded((prev) => (prev.includes(week) ? prev.filter((w) => w !== week) : [...prev, week]));

  async function toggle(activityId: string, complete: boolean) {
    setPending(activityId);
    setError(null);
    try {
      const res = await fetch("/api/plan", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          planId: plan.id,
          activityId,
          status: complete ? "complete" : "not-started",
        }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { plan?: LearningPlan };
      if (data.plan) setPlan(data.plan);
      router.refresh();
    } catch {
      setError("That didn't save. Check your connection and try again.");
    } finally {
      setPending(null);
    }
  }

  async function review() {
    setAdapting(true);
    setError(null);
    try {
      const res = await fetch("/api/plan/adapt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId: plan.id }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as {
        adaptation: LearningPlan["adaptations"][number] | null;
        plan?: LearningPlan;
        reason?: string;
      };
      if (data.plan) setPlan(data.plan);
      if (data.adaptation) {
        toast.push({
          tone: "success",
          title: "Your journey was adjusted",
          body: data.adaptation.message,
        });
      } else {
        toast.push({ tone: "info", title: "No change needed", body: data.reason });
      }
      router.refresh();
    } catch {
      setError("The review couldn't run just now. Try again in a moment.");
    } finally {
      setAdapting(false);
    }
  }

  // Weeks grouped by act, so the three-act shape is visible rather than implied.
  const acts = useMemo(() => {
    const order: PlanPhase[] = ["foundation", "application", "demonstration"];
    return order
      .map((phase) => ({ phase, weeks: plan.weeks.filter((w) => w.phase === phase) }))
      .filter((a) => a.weeks.length > 0);
  }, [plan.weeks]);

  return (
    <Page className="space-y-8">
      {/* ── 1. What this journey is ──────────────────────────────────── */}
      <div>
        <h1 className="mt-2.5 text-balance">{plan.title}</h1>
      </div>

      {error ? (
        <Callout tone="danger" title="Something didn't go through">
          <p>{error}</p>
        </Callout>
      ) : null}

      {/* ── 6. What happens next: the three acts ────────────────────── */}
      <Section
        title="Your journey"
        meta={`${plan.weeks.length} weeks · ${activities.length} activities · ${formatMinutes(plan.totalMinutes)} · ${percent}% done`}
      >
        <div className="space-y-8">
          {acts.map((act) => (
            <div key={act.phase}>
              <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <PhaseLabel phase={act.phase} />
                <span className="text-support text-subtle">{PHASE_INTENT[act.phase]}</span>
                {/* v2.0 C-52: a finished stage ends in a checkpoint sitting on its skills. */}
                {act.weeks.every((w) => w.activities.every((a) => a.status === "complete")) ? (
                  <Link
                    href={`/assessments?checkpoint=${plan.id}:${act.phase}`}
                    className="ml-auto rounded-full bg-brand px-3 py-1 text-label font-semibold text-onbrand hover:bg-brand-hover"
                  >
                    Take this stage&apos;s checkpoint
                  </Link>
                ) : null}
              </div>

              <div className="space-y-3">
                {act.weeks.map((week) => {
                  const isOpen = expanded.includes(week.week);
                  const weekDone = week.activities.filter((a) => a.status === "complete").length;
                  const isCurrent = week.week === openWeek?.week;
                  return (
                    <div
                      key={week.week}
                      className={clsx(
                        "overflow-hidden rounded-lg bg-surface",
                        isCurrent
                          ? "shadow-[inset_0_0_0_1.5px_var(--brand-line)]"
                          : "shadow-[inset_0_0_0_1px_var(--rule)]",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => toggleWeek(week.week)}
                        aria-expanded={isOpen}
                        className="flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-sunken/60 sm:px-5"
                      >
                        <span className="data w-[72px] shrink-0 text-label uppercase tracking-[0.08em] text-subtle">
                          Week {week.week}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body font-semibold">
                            {week.theme}
                          </span>
                          {week.trimmedByAdaptation ? (
                            <span className="data mt-0.5 block text-label uppercase tracking-[0.08em] text-ai">
                              Trimmed by your coach
                            </span>
                          ) : null}
                        </span>
                        <span className="data hidden shrink-0 text-support text-muted sm:block">
                          {weekDone}/{week.activities.length} · {formatMinutes(week.plannedMinutes)}
                        </span>
                        {isCurrent ? (
                          <span className="hidden shrink-0 rounded-sm bg-brand-soft px-1.5 py-0.5 text-label font-medium uppercase tracking-[0.08em] text-brand-strong md:inline">
                            Current
                          </span>
                        ) : null}
                        <ChevronDown
                          size={15}
                          aria-hidden
                          className={clsx(
                            "shrink-0 text-subtle transition-transform duration-200",
                            isOpen && "rotate-180",
                          )}
                        />
                      </button>

                      {isOpen ? (
                        <div className="border-t border-rule">
                          <RowList framed={false}>
                            {week.activities.map((activity) => (
                              <Row key={activity.id}>
                                <div className="flex items-start gap-3">
                                  <div className="min-w-0 flex-1">
                                    <ActivityRow
                                      activity={activity}
                                      competencyName={byId.get(activity.competencyId)?.name}
                                      showWhy
                                      next={activity.id === nextActivity?.id}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void toggle(
                                        activity.id,
                                        activity.status !== "complete",
                                      )
                                    }
                                    disabled={pending === activity.id}
                                    aria-label={
                                      activity.status === "complete"
                                        ? `Mark ${activity.title} as not started`
                                        : `Mark ${activity.title} complete`
                                    }
                                    className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-md text-subtle transition-colors hover:bg-sunken hover:text-fg disabled:opacity-50"
                                  >
                                    {pending === activity.id ? (
                                      <Spinner />
                                    ) : (
                                      <Check
                                        size={15}
                                        className={
                                          activity.status === "complete" ? "text-success" : undefined
                                        }
                                      />
                                    )}
                                  </button>
                                </div>
                              </Row>
                            ))}
                          </RowList>
                          {week.milestone ? (
                            <p className="border-t border-rule bg-sunken/40 px-4 py-3 text-support text-muted sm:px-5">
                              <span className="font-semibold text-fg">Milestone. </span>
                              {repairGapProse(week.milestone)}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </Section>

    </Page>
  );
}

/** Empty state for a learner with no journeys at all. */
export function NoPlans() {
  return (
    <EmptyState
      title="You have no learning journey yet"
      description="Pick the competencies that matter for your role, take a short assessment, then tell your coach your deadline and the time you have. It builds the journey around that."
      action={
        <LinkButton href="/assessments">
          Build my learning plan <ArrowRight size={15} />
        </LinkButton>
      }
    />
  );
}
