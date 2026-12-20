import clsx from "clsx";
import Link from "next/link";
import { ArrowRight, Check, Circle, PlayCircle } from "lucide-react";
import { ModalityIcon } from "@/components/ui";
import { formatMinutes, repairGapProse } from "@/lib/format";
import { MODALITY_LABELS, PHASE_TITLES } from "@/lib/types";
import type { PlanActivity, PlanPhase, PlanWeek, ResourceModality } from "@/lib/types";

/* ==================================================================== *
 * Learning activity presentation.
 *
 * An activity is a row, not a card. A week holds many rows inside one
 * surface, so a five-week plan reads as one object rather than twenty-five.
 * ==================================================================== */

/** Where an activity points, given what kind of thing it is. */
export function activityHref(activity: Pick<PlanActivity, "resourceId" | "scormPackageId">) {
  if (activity.scormPackageId) return `/scorm/${activity.scormPackageId}`;
  if (activity.resourceId) return `/learn/${activity.resourceId}`;
  return "#";
}

function StatusMark({ status }: { status: PlanActivity["status"] }) {
  if (status === "complete") {
    return (
      <span
        className="grid h-5 w-5 shrink-0 place-items-center rounded-pill bg-success text-onbrand"
        aria-hidden
      >
        <Check size={12} strokeWidth={3} />
      </span>
    );
  }
  if (status === "in-progress") {
    return (
      <span className="shrink-0 text-brand" aria-hidden>
        <PlayCircle size={19} strokeWidth={2} />
      </span>
    );
  }
  return (
    <span className="shrink-0 text-line-heavy" aria-hidden>
      <Circle size={19} strokeWidth={1.6} />
    </span>
  );
}

const STATUS_WORD: Record<PlanActivity["status"], string> = {
  complete: "Complete",
  "in-progress": "In progress",
  "not-started": "Not started",
};

/**
 * One activity inside a week or an agenda. Status is carried by a mark, a
 * word and position — never by colour alone.
 */
export function ActivityRow({
  activity,
  competencyName,
  showWhy = false,
  next = false,
}: {
  activity: PlanActivity;
  competencyName?: string;
  showWhy?: boolean;
  /** Marks the single activity the learner should do next. */
  next?: boolean;
}) {
  const href = activityHref(activity);
  const done = activity.status === "complete";

  return (
    <div className="flex items-start gap-3.5">
      <span className="mt-0.5">
        <StatusMark status={activity.status} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          {href === "#" ? (
            <span className={clsx("text-body font-medium", done && "text-muted line-through")}>
              {activity.title}
            </span>
          ) : (
            <Link
              href={href}
              className={clsx(
                "text-body font-medium hover:text-brand-strong",
                done && "text-muted line-through",
              )}
            >
              {activity.title}
            </Link>
          )}
          {next ? (
            <span className="data text-label uppercase tracking-[0.08em] text-brand-strong">
              Next
            </span>
          ) : null}
          {activity.addedByAdaptation ? (
            <span className="data text-label uppercase tracking-[0.08em] text-ai">Added</span>
          ) : null}
        </div>

        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-support text-subtle">
          <span className="inline-flex items-center gap-1.5">
            <ModalityIcon bare modality={activity.modality as ResourceModality} size={12} />
            {MODALITY_LABELS[activity.modality as ResourceModality] ?? activity.modality}
          </span>
          <span aria-hidden>·</span>
          <span className="data">{formatMinutes(activity.minutes)}</span>
          {activity.provider ? (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{activity.provider}</span>
            </>
          ) : null}
          {competencyName ? (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{competencyName}</span>
            </>
          ) : null}
        </p>

        {showWhy && activity.rationale ? (
          <p className="mt-1.5 max-w-[62ch] text-support leading-relaxed text-muted">
            {repairGapProse(activity.rationale)}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-3 pt-0.5">
        <span className="hidden text-support text-subtle sm:inline">
          {STATUS_WORD[activity.status]}
        </span>
        {!done && href !== "#" ? (
          <Link
            href={href}
            aria-label={`Open ${activity.title}`}
            className="inline-flex items-center gap-1 whitespace-nowrap text-support font-medium text-brand-strong hover:underline"
          >
            Open
            <ArrowRight size={12} aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/** The three acts, as a label with its intent. */
export function PhaseLabel({ phase, className }: { phase: PlanPhase; className?: string }) {
  return (
    <span className={clsx("data text-label uppercase tracking-[0.08em] text-brand-strong", className)}>
      {PHASE_TITLES[phase]}
    </span>
  );
}

/** Week header: the act, the theme, and what completing it demonstrates. */
export function WeekHeader({
  week,
  totalWeeks,
  current,
  className,
}: {
  week: PlanWeek;
  totalWeeks: number;
  current?: boolean;
  className?: string;
}) {
  const done = week.activities.filter((a) => a.status === "complete").length;
  return (
    <div className={clsx("flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5", className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="data text-label uppercase tracking-[0.08em] text-subtle">
            Week {week.week} of {totalWeeks}
          </span>
          <PhaseLabel phase={week.phase} />
          {current ? (
            <span className="rounded-sm bg-brand-soft px-1.5 py-0.5 text-label font-medium uppercase tracking-[0.08em] text-brand-strong">
              This week
            </span>
          ) : null}
        </div>
        <h3 className="mt-1.5 text-heading">{week.theme}</h3>
      </div>
      <span className="data shrink-0 text-support text-muted">
        {done} of {week.activities.length} done · {formatMinutes(week.plannedMinutes)}
      </span>
    </div>
  );
}
