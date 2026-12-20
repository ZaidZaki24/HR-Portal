"use client";

/**
 * Pieces of the line manager / HOD workspace: the summary query every page
 * reads, and the requisition row with its five-step progress line — the one
 * element this workspace is built around. A requisition really is a sequence
 * (raised → approved → live → shortlisting → interviewing), so it is drawn as
 * one.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { taApi } from "@/lib/api";
import { cn } from "@/lib/utils";

export function useManagerSummary() {
  return useQuery({
    queryKey: ["manager-summary"],
    queryFn: () => taApi.managerSummary() as Promise<any>,
    refetchInterval: 30_000,
  });
}

export function relTime(iso?: string | null): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString();
}

export const STATUS_WORD: Record<string, string> = {
  PENDING_APPROVAL: "Waiting for approval",
  APPROVED: "Approved",
  POSTED: "Live",
  REJECTED: "Not approved",
};

const INTERVIEW = ["INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"];
export const stageCount = (r: any, keys: string[]) =>
  keys.reduce((n, k) => n + Number((r.stage_counts || {})[k] || 0), 0);
export const toReview = (r: any) => stageCount(r, ["APPLIED", "LONGLIST"]);

type Step = { label: string; detail: string };

/** Where a requisition is on its way to a hire, and what each step says. */
export function journey(r: any): { steps: Step[]; reached: number; stopped: boolean } {
  const shortlisted = stageCount(r, ["SHORTLIST"]);
  const interviewing = stageCount(r, INTERVIEW);
  const approved = r.status === "APPROVED" || r.status === "POSTED";
  const live = r.status === "POSTED";
  const stopped = r.status === "REJECTED";
  let reached = 0;
  if (approved) reached = 1;
  if (live) reached = 2;
  if (live && (shortlisted || interviewing)) reached = 3;
  if (live && interviewing) reached = 4;
  return {
    stopped,
    reached: stopped ? 1 : reached,
    steps: [
      { label: "Raised", detail: relTime(r.created_at) },
      {
        label: stopped ? "Not approved" : "Approved",
        detail: r.approvals_total ? `${r.approvals_done} of ${r.approvals_total} signed off` : "",
      },
      { label: "Live", detail: live ? (r.posted_at ? relTime(r.posted_at) : "taking applicants") : "" },
      { label: "Shortlisting", detail: live ? `${shortlisted} shortlisted` : "" },
      { label: "Interviewing", detail: live ? `${interviewing} in interviews` : "" },
    ],
  };
}

export function JourneyLine({ r }: { r: any }) {
  const { steps, reached, stopped } = journey(r);
  const now = steps[reached];
  return (
    <div>
    <ol className="grid grid-cols-5" aria-label="Progress">
      {steps.map((s, i) => {
        const done = i < reached || (i === reached && !stopped);
        const current = i === reached;
        const failed = stopped && i === reached;
        return (
          <li key={s.label} className="relative min-w-0 pr-2" aria-current={current ? "step" : undefined}>
            {i < steps.length - 1 && (
              <span
                aria-hidden
                className={cn("absolute left-3 right-0 top-[5px] h-0.5", i < reached && !stopped ? "bg-primary" : "bg-border")}
              />
            )}
            <span
              aria-hidden
              className={cn(
                "relative block h-3 w-3 rounded-full",
                failed ? "bg-danger"
                  : done ? "bg-primary"
                  : "border-2 border-border bg-card",
                current && !failed && "ring-4 ring-primary/15",
              )}
            />
            {/* Five labels don't fit a phone; there the sentence below says it. */}
            <p className={cn("mt-2 hidden truncate text-xs font-medium sm:block", done || failed ? "text-foreground" : "text-muted-foreground")}>
              {s.label}
            </p>
            {s.detail && <p className="hidden truncate text-[11px] text-muted-foreground sm:block">{s.detail}</p>}
          </li>
        );
      })}
    </ol>
    <p className="mt-2 text-xs text-muted-foreground sm:hidden">
      Step {reached + 1} of {steps.length}: <span className="font-medium text-foreground">{now.label}</span>
      {now.detail ? `, ${now.detail}` : ""}
    </p>
    </div>
  );
}

/** One requisition: what it is, where it is, and the next thing to open. */
export function RequisitionRow({ r, showOwner }: { r: any; showOwner?: boolean }) {
  const facts = [r.location, r.grade, `${r.headcount || 1} ${Number(r.headcount) === 1 || !r.headcount ? "position" : "positions"}`]
    .filter(Boolean);
  const review = toReview(r);
  return (
    <li className="grid gap-5 px-5 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr),minmax(0,1.35fr)] lg:items-center lg:gap-10">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2.5">
          <Link
            href={`/talent-acquisition/${r.requisition_id}`}
            className="truncate rounded-sm text-[15px] font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {r.job_title}
          </Link>
          <span className={cn(
            "shrink-0 text-xs font-medium",
            r.status === "POSTED" ? "text-success" : r.status === "REJECTED" ? "text-danger" : "text-muted-foreground",
          )}>
            {STATUS_WORD[r.status] || r.status}
          </span>
        </div>
        <p className="mt-1 truncate text-sm text-muted-foreground">
          {showOwner && r.hiring_manager ? <>For {r.hiring_manager}. </> : null}
          {facts.join(", ")}
        </p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link href={`/talent-acquisition/${r.requisition_id}`} className="font-medium text-primary hover:underline">
            Open requisition
          </Link>
          {r.job_id && (
            <Link href={`/pipeline?job=${r.job_id}`} className="font-medium text-primary hover:underline">
              {review ? `Review ${review} new candidate${review === 1 ? "" : "s"}` : `Pipeline (${r.candidates})`}
            </Link>
          )}
        </div>
      </div>
      <JourneyLine r={r} />
    </li>
  );
}
