import clsx from "clsx";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { Rungs } from "@/components/ui/data";
import { PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel } from "@/lib/types";
import type { CompetencyView } from "@/lib/derive";
import type { RungSize } from "@/components/ui/data";

/* ==================================================================== *
 * Competency presentation.
 *
 * Two rules run through all of it:
 *   · a level is always name plus ordinal, so the scale needs no learning;
 *   · a gap is never conveyed by colour alone — it carries a number, a
 *     direction and a word.
 * ==================================================================== */

/** Level as text. The canonical way a proficiency level is written. */
export function LevelText({
  level,
  className,
}: {
  level?: ProficiencyLevel;
  className?: string;
}) {
  if (!level) {
    return <span className={clsx("whitespace-nowrap text-subtle", className)}>Not measured</span>;
  }
  return (
    <span className={clsx("whitespace-nowrap", className)}>
      {PROFICIENCY_LABELS[level]} <span className="data text-subtle">({level})</span>
    </span>
  );
}

/**
 * The ladder at list scale. Kept as its own name because it reads as a
 * measurement in a row of measurements, where `Rungs` reads as the object.
 */
export function LevelBar({
  current,
  target,
  className,
  size = "sm",
  animate = false,
}: {
  current?: ProficiencyLevel;
  target?: ProficiencyLevel;
  className?: string;
  size?: RungSize;
  animate?: boolean;
}) {
  return (
    <Rungs
      current={current}
      target={target}
      size={size}
      animate={animate}
      className={className}
    />
  );
}

/**
 * Gap size with direction and a word. Met states recede rather than shout;
 * the distance to climb is the thing worth reading.
 */
export function GapBadge({
  current,
  target,
  className,
}: {
  current?: ProficiencyLevel;
  target?: ProficiencyLevel;
  className?: string;
}) {
  if (target === undefined) {
    return <span className={clsx("text-support text-subtle", className)}>No target set</span>;
  }
  if (current === undefined) {
    return (
      <span
        className={clsx(
          "inline-flex items-center gap-1.5 rounded-pill bg-warning-soft px-2.5 py-1 text-label font-semibold text-warning",
          className,
        )}
      >
        Needs assessment
      </span>
    );
  }
  const gap = target - current;
  if (gap <= 0) {
    return (
      <span
        className={clsx(
          "inline-flex items-center gap-1.5 rounded-pill bg-success-soft px-2.5 py-1 text-label font-semibold text-success",
          className,
        )}
      >
        <Check size={11} strokeWidth={2.6} aria-hidden />
        At expected level
      </span>
    );
  }
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-pill px-2.5 py-1 text-label font-semibold",
        gap >= 2 ? "bg-warning-soft text-warning" : "bg-brand-soft text-brand-strong",
        className,
      )}
    >
      <span className="data">{gap}</span> {gap === 1 ? "level" : "levels"} to climb
    </span>
  );
}

/**
 * One competency as a row. This replaces the competency card everywhere a
 * list or matrix is shown — ten of these fit in the space three cards took.
 */
export function CompetencyRow({
  view,
  showDomain = true,
}: {
  view: CompetencyView;
  showDomain?: boolean;
}) {
  const { competency, current, target, progress, roleCritical } = view;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-5 gap-y-3 lg:grid-cols-[minmax(0,2fr)_minmax(248px,1.6fr)_auto_minmax(0,0.8fr)_auto] lg:items-center">
      {/* Name and description */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <Link
            href={`/competencies/${competency.id}`}
            className="text-body font-semibold text-fg hover:text-brand-strong"
          >
            {competency.name}
          </Link>
          {roleCritical ? (
            <span className="rounded-pill bg-danger-soft px-2 py-px text-label font-semibold uppercase tracking-[0.05em] text-danger">
              Critical
            </span>
          ) : null}
        </div>
        {showDomain ? (
          <p className="mt-0.5 truncate text-support text-subtle">{competency.domain}</p>
        ) : null}
      </div>

      {/* Measured → expected */}
      <div className="hidden min-w-0 items-center gap-3 lg:flex">
        <LevelBar current={current} target={target} size="sm" className="w-20 shrink-0" />
        <p className="min-w-0 text-support text-muted">
          <LevelText level={current} />
          {target !== undefined ? (
            <>
              <span aria-hidden className="mx-1.5 text-subtle">
                →
              </span>
              <LevelText level={target} />
            </>
          ) : null}
        </p>
      </div>

      {/* Gap */}
      <div className="hidden lg:block">
        <GapBadge current={current} target={target} />
      </div>

      {/* Journey progress */}
      <div className="hidden min-w-0 lg:block">
        {view.planId ? (
          <p className="text-support text-muted">
            <span className="data">{progress}%</span>{" "}
            <span className="text-subtle">of journey</span>
          </p>
        ) : (
          <p className="text-support text-subtle">No journey</p>
        )}
      </div>

      {/* Action */}
      <div className="flex items-center justify-end gap-3">
        {/* Compact summary for narrow viewports, where the columns collapse */}
        <span className="flex items-center gap-2 text-support text-muted lg:hidden">
          <LevelBar current={current} target={target} size="xs" className="w-14" />
          <LevelText level={current} />
        </span>
        <Link
          href={view.nextAction.href}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-support font-semibold text-brand-strong hover:underline"
        >
          {view.nextAction.label}
          <ArrowRight size={12} aria-hidden />
        </Link>
      </div>
    </div>
  );
}

/**
 * Compact current → expected readout for rails and detail headers, where the
 * full row would be too wide.
 */
export function LevelReadout({
  current,
  target,
  className,
}: {
  current?: ProficiencyLevel;
  target?: ProficiencyLevel;
  className?: string;
}) {
  return (
    <div className={clsx("min-w-0", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-support text-muted">
          <span className="text-subtle">Now </span>
          <LevelText level={current} className="font-semibold text-fg" />
        </p>
        {target !== undefined ? (
          <p className="text-support text-muted">
            <span className="text-subtle">Role expects </span>
            <LevelText level={target} className="font-semibold text-fg" />
          </p>
        ) : null}
      </div>
      <Rungs current={current} target={target} size="md" className="mt-2.5 w-full" />
    </div>
  );
}
