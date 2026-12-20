"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles, TriangleAlert } from "lucide-react";
import { Badge, Button, Callout, Card, Field, PillGroup, Segmented, Textarea } from "./ui";
import { PreparingDial } from "./PreparingDial";
import { PROFICIENCY_FRAMEWORK } from "@/lib/types";
import type { Competency, ProficiencyLevel, ResourceModality } from "@/lib/types";

/* ==================================================================== *
 * Everything the candidate is asked before a plan is written.
 *
 * Three questions: how long, how much time, what format. Nothing about
 * WHICH competencies or to WHAT level — those are the role's, and the gaps
 * are the diagnostic's. Asking a candidate to choose their own targets is
 * how a development plan quietly becomes a wish list.
 * ==================================================================== */

const WEEK_OPTIONS = [4, 6, 8, 12];
const MINUTE_OPTIONS = [15, 30, 45, 60];
const DAY_OPTIONS = [3, 4, 5, 6];

const FORMATS: { value: ResourceModality; label: string }[] = [
  { value: "Course", label: "Courses" },
  { value: "Video", label: "Video" },
  { value: "Article", label: "Reading" },
  { value: "Interactive", label: "Interactive" },
  { value: "Practice", label: "Practice" },
  { value: "Book", label: "Books" },
  { value: "SCORM", label: "SCORM courses" },
  { value: "On-the-job", label: "On-the-job" },
];

export function PlanIntakeForm({
  competencies,
  targets,
  measured,
  roleName,
  defaults,
}: {
  /** The competencies the plan will cover — the role's, shown not chosen. */
  competencies: Competency[];
  targets: Record<string, ProficiencyLevel>;
  measured: Record<string, ProficiencyLevel>;
  roleName?: string;
  defaults: { minutesPerDay: number; preferences: ResourceModality[] };
}) {
  const router = useRouter();
  const [weeks, setWeeks] = useState(6);
  const [minutesPerDay, setMinutesPerDay] = useState(defaults.minutesPerDay || 30);
  const [daysPerWeek, setDaysPerWeek] = useState(5);
  const [formats, setFormats] = useState<ResourceModality[]>(
    defaults.preferences.length ? defaults.preferences : ["Course", "Article", "Practice"],
  );
  const [motivation, setMotivation] = useState("");
  const [constraints, setConstraints] = useState("");
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [stage, setStage] = useState<"searching" | "writing" | undefined>(undefined);
  const [gaps, setGaps] = useState<
    { competencyId: string; from: number; to: number; estimatedHours: number }[]
  >([]);
  const [error, setError] = useState<string | null>(null);

  const hoursPerWeek = Math.round(((minutesPerDay * daysPerWeek) / 60) * 10) / 10;
  const totalHours = Math.round(hoursPerWeek * weeks);

  const build = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intake: {
            weeks,
            minutesPerDay,
            daysPerWeek,
            preferredModalities: formats,
            motivation,
            constraints,
            role: roleName ?? "",
          },
        }),
      });
      const data = (await response.json()) as {
        building?: boolean;
        gapAnalysis?: { competencyId: string; from: number; to: number; estimatedHours: number }[];
        error?: string;
      };
      if (!response.ok || !data.building) {
        setError(data.error ?? "Your plan could not be built.");
        setBusy(false);
        return;
      }
      // The gaps are computed server-side and come back straight away, so the
      // wait shows what is being closed rather than an empty spinner.
      setGaps(data.gapAnalysis ?? []);
      setBuilding(true);
    } catch {
      setError("The connection dropped before your plan could be started.");
      setBusy(false);
    }
  };

  // Poll while the agent writes. Authoring is about ninety seconds; a dropped
  // poll is not a failed build, so a failed tick just waits for the next one.
  useEffect(() => {
    if (!building) return;
    let cancelled = false;

    const tick = async () => {
      try {
        const response = await fetch("/api/plan");
        const data = (await response.json()) as {
          building: boolean;
          planId?: string;
          error?: string;
          elapsedSeconds?: number;
          stage?: "searching" | "writing";
        };
        if (cancelled) return;
        if (data.elapsedSeconds !== undefined) setElapsed(data.elapsedSeconds);
        if (data.stage) setStage(data.stage);
        if (data.error) {
          setError(data.error);
          setBuilding(false);
          setBusy(false);
          return;
        }
        if (!data.building && data.planId) {
          router.push(`/plans/${data.planId}`);
          router.refresh();
        }
      } catch {
        /* next tick */
      }
    };

    void tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [building, router]);

  if (building) {
    // Every competency the plan is weighed against, not only the ones with a
    // gap. The planner considers all of them — it decides what to skip — and
    // a ring with one node on it reads as a broken graphic rather than a
    // narrow plan.
    const nodes = competencies.map((c) => ({ id: c.id, name: c.name }));

    return (
      <div className="mx-auto max-w-3xl">
        <Card className="p-6 sm:p-8">
          {/* No per-item progress to report: a plan is written in one pass,
              so the core shows elapsed time rather than a percentage that
              would be invented. */}
          <PreparingDial
            competencies={nodes}
            ready={[]}
            centre={{ value: `${elapsed}s`, caption: stage === "searching" ? "searching" : "writing" }}
          />
          <p className="mt-5 text-center text-support font-medium">
            {stage === "searching"
              ? "Finding the best courses and material on the web for your skills…"
              : "Writing your plan from your assessment and the material found…"}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <p className="text-label text-muted">
              You can leave this page — the plan keeps building and will be waiting under My Plan.
            </p>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {error ? (
        <Callout tone="danger" icon={<TriangleAlert size={15} />}>
          {error}
        </Callout>
      ) : null}

      <Card className="p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <Sparkles size={17} />
          </span>
          <div className="min-w-0">
            <h2 className="text-body font-semibold">What your plan will cover</h2>
          </div>
        </div>

        <ul className="mt-5 space-y-2 border-t border-line pt-4">
          {competencies.map((competency) => {
            const from = measured[competency.id];
            const to = targets[competency.id];
            const atTarget = from !== undefined && to !== undefined && from >= to;
            return (
              <li
                key={competency.id}
                className="flex flex-wrap items-baseline justify-between gap-2"
              >
                <span className="text-support font-medium">{competency.name}</span>
                <span className="text-label text-muted">
                  {from ? PROFICIENCY_FRAMEWORK[from] : "not measured"} →{" "}
                  {to ? PROFICIENCY_FRAMEWORK[to] : "—"}
                  {atTarget ? (
                    <Badge tone="success" size="sm" className="ml-2">
                      at target
                    </Badge>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card className="space-y-6 p-6">
        <h2 className="text-body font-semibold">How much time do you have?</h2>

        <Field label="Over how many weeks">
          <Segmented
            value={String(weeks)}
            onChange={(v) => setWeeks(Number(v))}
            options={WEEK_OPTIONS.map((w) => ({ value: String(w), label: `${w} weeks` }))}
          />
        </Field>

        <Field label="Minutes a day">
          <Segmented
            value={String(minutesPerDay)}
            onChange={(v) => setMinutesPerDay(Number(v))}
            options={MINUTE_OPTIONS.map((m) => ({ value: String(m), label: `${m} min` }))}
          />
        </Field>

        <Field label="Days a week">
          <Segmented
            value={String(daysPerWeek)}
            onChange={(v) => setDaysPerWeek(Number(v))}
            options={DAY_OPTIONS.map((d) => ({ value: String(d), label: `${d} days` }))}
          />
        </Field>

        <Field
          label="Formats you prefer"
          hint="A preference, not a filter. If the best thing for a gap is in another format, it is still scheduled."
        >
          <PillGroup
            options={FORMATS}
            values={formats}
            onChange={(next) => setFormats(next as ResourceModality[])}
          />
        </Field>

        <div className="rounded-lg bg-sunken p-4 text-support">
          <p>
            About <span className="tnum font-semibold">{hoursPerWeek}</span> hours a week —{" "}
            <span className="tnum font-semibold">{totalHours}</span> hours in total.
          </p>
          <p className="mt-1 text-label leading-relaxed text-muted">
            If that is not enough to close the measured gaps, your plan will say so and offer
            options rather than quietly producing something that cannot work.
          </p>
        </div>
      </Card>

      <Card className="space-y-5 p-6">
        <h2 className="text-body font-semibold">Anything else? (optional)</h2>
        <Field label="What are you trying to be able to do?" htmlFor="motivation" optional>
          <Textarea
            id="motivation"
            rows={2}
            value={motivation}
            onChange={(e) => setMotivation(e.target.value)}
            placeholder="Run the monthly performance review without my manager rewriting it."
          />
        </Field>
        <Field label="Anything that gets in the way?" htmlFor="constraints" optional>
          <Textarea
            id="constraints"
            rows={2}
            value={constraints}
            onChange={(e) => setConstraints(e.target.value)}
            placeholder="Travelling for two weeks in October."
          />
        </Field>
      </Card>

      <Card className="flex justify-end p-5">
        <Button onClick={() => void build()} loading={busy}>
          Build my plan <ArrowRight size={15} />
        </Button>
      </Card>
    </div>
  );
}
