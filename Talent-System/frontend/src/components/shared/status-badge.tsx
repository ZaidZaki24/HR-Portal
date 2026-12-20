import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  CandidateStage,
  InterviewStatus,
  JobStatus,
  Recommendation,
  RiskLevel,
} from "@/lib/types";

type Variant = BadgeProps["variant"];

const jobMap: Record<JobStatus, { v: Variant; label: string }> = {
  open: { v: "success", label: "Open" },
  draft: { v: "muted", label: "Draft" },
  paused: { v: "warning", label: "Paused" },
  closed: { v: "muted", label: "Closed" },
  filled: { v: "default", label: "Filled" },
};

const stageMap: Record<CandidateStage, Variant> = {
  Applied: "muted",
  Screening: "secondary",
  "AI Interview": "default",
  "Technical Review": "secondary",
  "HR Interview": "secondary",
  Offer: "warning",
  Hired: "success",
  Rejected: "danger",
};

const interviewMap: Record<InterviewStatus, { v: Variant; label: string }> = {
  scheduled: { v: "secondary", label: "Scheduled" },
  live: { v: "danger", label: "Live" },
  completed: { v: "success", label: "Completed" },
  "no-show": { v: "muted", label: "No-show" },
  cancelled: { v: "muted", label: "Cancelled" },
};

const riskMap: Record<RiskLevel, { v: Variant; label: string }> = {
  low: { v: "success", label: "Low risk" },
  medium: { v: "warning", label: "Medium risk" },
  high: { v: "danger", label: "High risk" },
};

const recMap: Record<Recommendation, { v: Variant; label: string }> = {
  "strong-hire": { v: "success", label: "Strong Hire" },
  hire: { v: "default", label: "Hire" },
  "lean-hire": { v: "warning", label: "Lean Hire" },
  "no-hire": { v: "danger", label: "No Hire" },
};

/*
 * Every lookup below goes through `resolve`.
 *
 * These used to destructure the map directly — `const { v, label } = jobMap[status]`
 * — which throws a TypeError and blanks the whole page the moment a value
 * arrives that is not in the map. That is exactly what happened when a raw
 * backend status ("OPEN") reached a badge expecting the adapted one ("open").
 *
 * A badge is a label. It has no business taking a screen down over an
 * unrecognised string, so an unknown value now renders as a neutral pill
 * showing the raw text — which is also far easier to diagnose than a white
 * screen, because you can see the offending value.
 */
function resolve<K extends string>(
  map: Record<K, { v: Variant; label: string }>,
  key: K | string | null | undefined,
): { v: Variant; label: string } {
  const hit = key == null ? undefined : (map as Record<string, { v: Variant; label: string }>)[key];
  if (hit) return hit;
  // Try a case-insensitive match before giving up: "OPEN" vs "open" is the most
  // common mismatch, and it is a presentation difference, not unknown data.
  if (typeof key === "string") {
    const lower = key.toLowerCase();
    const ci = (map as Record<string, { v: Variant; label: string }>)[lower];
    if (ci) return ci;
    return { v: "muted", label: key.replace(/[_-]+/g, " ") };
  }
  return { v: "muted", label: "—" };
}

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const { v, label } = resolve(jobMap, status);
  return <Badge variant={v}>{label}</Badge>;
}

export function StageBadge({ stage }: { stage: CandidateStage }) {
  const v = stageMap[stage] ?? "muted";
  return <Badge variant={v}>{stage || "—"}</Badge>;
}

export function InterviewStatusBadge({ status }: { status: InterviewStatus }) {
  const { v, label } = resolve(interviewMap, status);
  return (
    <Badge variant={v} className="gap-1.5">
      {status === "live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {label}
    </Badge>
  );
}

export function RiskBadge({ level }: { level: RiskLevel }) {
  const { v, label } = resolve(riskMap, level);
  return <Badge variant={v}>{label}</Badge>;
}

export function RecommendationBadge({ rec, className }: { rec: Recommendation; className?: string }) {
  const { v, label } = resolve(recMap, rec);
  return <Badge variant={v} className={cn(className)}>{label}</Badge>;
}
