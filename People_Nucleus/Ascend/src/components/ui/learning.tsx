"use client";

import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  BookMarked,
  Bookmark,
  BookmarkCheck,
  ClipboardCheck,
  ExternalLink,
  FlaskConical,
  Headphones,
  MousePointerClick,
  Newspaper,
  PackageOpen,
  PlayCircle,
  Presentation,
  Sparkles,
  Target,
  Users,
  Wrench,
} from "lucide-react";
import { Badge } from "./primitives";
import { Progress } from "./data";
import { formatMinutes } from "@/lib/format";
import { MODALITY_LABELS, PHASE_TITLES } from "@/lib/types";
import type { PlanPhase, ResourceModality } from "@/lib/types";

/* ============================== Modality ============================ */

const MODALITY_META: Record<
  ResourceModality,
  { icon: typeof PlayCircle; tint: string }
> = {
  Course: { icon: Presentation, tint: "text-info bg-info-soft" },
  Interactive: { icon: MousePointerClick, tint: "text-ai bg-ai-soft" },
  Article: { icon: Newspaper, tint: "text-muted bg-sunken" },
  Video: { icon: PlayCircle, tint: "text-brand bg-brand-soft" },
  Book: { icon: BookMarked, tint: "text-warning bg-warning-soft" },
  Podcast: { icon: Headphones, tint: "text-info bg-info-soft" },
  Practice: { icon: Target, tint: "text-success bg-success-soft" },
  Lab: { icon: FlaskConical, tint: "text-success bg-success-soft" },
  SCORM: { icon: PackageOpen, tint: "text-brand bg-brand-soft" },
  Coaching: { icon: Users, tint: "text-ai bg-ai-soft" },
  Assessment: { icon: ClipboardCheck, tint: "text-warning bg-warning-soft" },
  "On-the-job": { icon: Wrench, tint: "text-success bg-success-soft" },
};

export function ModalityIcon({
  modality,
  size = 38,
  className,
  bare,
}: {
  modality: ResourceModality;
  size?: number;
  className?: string;
  /** Glyph only, no tinted container — for inline metadata lines. */
  bare?: boolean;
}) {
  const meta = MODALITY_META[modality] ?? MODALITY_META.Article;
  const Icon = meta.icon;
  if (bare) {
    return <Icon aria-hidden size={size} strokeWidth={1.9} className={clsx("shrink-0", className)} />;
  }
  return (
    <span
      aria-hidden
      className={clsx(
        "flex shrink-0 items-center justify-center",
        size >= 56 ? "rounded-xl" : "rounded-lg",
        meta.tint,
        className,
      )}
      style={{ width: size, height: size }}
    >
      <Icon size={Math.round(size * 0.46)} strokeWidth={1.9} />
    </span>
  );
}

/* ============================= Phase badge ========================== */

const PHASE_TONE: Record<PlanPhase, "info" | "success" | "brand"> = {
  foundation: "info",
  application: "success",
  demonstration: "brand",
};

export function PhaseBadge({ phase, className }: { phase: PlanPhase; className?: string }) {
  return (
    <Badge tone={PHASE_TONE[phase]} className={className}>
      {PHASE_TITLES[phase]}
    </Badge>
  );
}

/* ============================= AI marker ============================ */

/** Marks something the coach selected, with the reason available on request. */
export function AiMarker({
  reason,
  className,
  compact,
}: {
  reason?: string;
  className?: string;
  compact?: boolean;
}) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5", className)}>
      <Badge tone="ai" size={compact ? "sm" : "md"}>
        <Sparkles size={compact ? 9 : 10} /> AI recommended
      </Badge>
      {reason && !compact ? (
        <span className="text-label text-muted">{reason}</span>
      ) : null}
    </span>
  );
}

/* =========================== Save control =========================== */

export function SaveButton({
  saved,
  onToggle,
  className,
  busy,
}: {
  saved: boolean;
  onToggle: () => void;
  className?: string;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={busy}
      aria-pressed={saved}
      aria-label={saved ? "Remove from saved" : "Save for later"}
      title={saved ? "Saved" : "Save for later"}
      className={clsx(
        "flex h-8 w-8 items-center justify-center rounded-md transition-colors duration-150 disabled:opacity-50",
        saved ? "text-brand hover:bg-brand-soft" : "text-subtle hover:bg-sunken hover:text-fg",
        className,
      )}
    >
      {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
    </button>
  );
}

/* =========================== Learning row =========================== */

/**
 * The platform's core list line for a piece of learning. Used in plans, My
 * Learning, search results and the coach drawer so that content reads the
 * same wherever it appears.
 */
export function LearningRow({
  title,
  modality,
  provider,
  minutes,
  href,
  external,
  meta,
  badges,
  actions,
  progress,
  complete,
  rationale,
  className,
  compact,
}: {
  title: string;
  modality: ResourceModality;
  provider: string;
  minutes: number;
  href?: string;
  external?: boolean;
  meta?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  progress?: number;
  complete?: boolean;
  rationale?: string;
  className?: string;
  compact?: boolean;
}) {
  const headingClass =
    "text-body font-semibold text-fg underline-offset-[3px] transition-colors hover:text-brand-strong hover:underline";
  const heading = href ? (
    external ? (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className={clsx("inline-flex items-center gap-1", headingClass)}
      >
        {title}
        <ExternalLink size={12} className="shrink-0 opacity-60" />
      </a>
    ) : (
      <Link href={href} className={headingClass}>
        {title}
      </Link>
    )
  ) : (
    <span className="text-body font-semibold text-fg">{title}</span>
  );

  return (
    <div
      className={clsx(
        "group flex items-start gap-3 py-3",
        complete && "opacity-55",
        className,
      )}
    >
      <ModalityIcon modality={modality} size={compact ? 36 : 44} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {heading}
          {badges}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-support text-muted">
          <span className="font-medium text-subtle">{MODALITY_LABELS[modality]}</span>
          <span aria-hidden className="text-line-heavy">·</span>
          <span className="tnum">{formatMinutes(minutes)}</span>
          <span aria-hidden className="text-line-heavy">·</span>
          <span className="truncate">{provider}</span>
          {meta ? (
            <>
              <span aria-hidden className="text-line-heavy">·</span>
              {meta}
            </>
          ) : null}
        </div>
        {rationale ? (
          <p className="mt-1.5 text-support leading-relaxed text-subtle">{rationale}</p>
        ) : null}
        {typeof progress === "number" && progress > 0 && progress < 100 ? (
          <div className="mt-2.5 flex items-center gap-2.5">
            <Progress value={progress} size="xs" className="w-32" label={`${title} progress`} />
            <span className="data text-label font-semibold text-brand-strong">{progress}%</span>
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1 pt-0.5">{actions}</div> : null}
    </div>
  );
}

/* ============================ Due badge ============================= */

export function DueBadge({ dueAt }: { dueAt: string }) {
  const due = new Date(`${dueAt}T00:00:00Z`).getTime();
  const days = Math.ceil((due - Date.now()) / 86_400_000);
  if (Number.isNaN(days)) return null;
  if (days < 0) return <Badge tone="danger">Overdue</Badge>;
  if (days === 0) return <Badge tone="warning">Due today</Badge>;
  if (days <= 10) return <Badge tone="warning">Due in {days}d</Badge>;
  return <Badge tone="outline">Due {dueAt.slice(5)}</Badge>;
}
