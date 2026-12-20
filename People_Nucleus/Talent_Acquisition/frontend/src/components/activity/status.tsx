"use client";

import * as React from "react";
import { CheckCircle2, Loader2, AlertTriangle, XCircle, PauseCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentStatus } from "./types";

/** The four statuses, in the words shown to users. Never colour alone.
 *  "Busy" is the review's "Working": the admin asked for busy / free. */
export const STATUS: Record<AgentStatus, { label: string; meaning: string; text: string; bg: string; ring: string }> = {
  ready: {
    label: "Ready", meaning: "Free: switched on and waiting for its next task. Everything it did last worked.",
    text: "text-success", bg: "bg-success/10", ring: "ring-success/30",
  },
  working: {
    label: "Busy", meaning: "Doing a task right now. The task it is on is shown next to it.",
    text: "text-primary", bg: "bg-primary/10", ring: "ring-primary/30",
  },
  needs_attention: {
    label: "Needs attention", meaning: "Still available, but something it did failed or needs a person to check.",
    text: "text-[hsl(var(--warning))]", bg: "bg-warning/10", ring: "ring-warning/30",
  },
  unavailable: {
    label: "Unavailable", meaning: "Can't do its job right now: switched off, or a service it depends on can't be reached.",
    text: "text-danger", bg: "bg-danger/10", ring: "ring-danger/30",
  },
};

// Room light in the house drawing (fixed palette: the house is an illustration
// and keeps its night colours in light and dark mode).
export const GLOW: Record<AgentStatus | "off", string> = {
  ready: "#2BBF7E", working: "#E2558A", needs_attention: "#F0A23A", unavailable: "#F0524A", off: "#7A6873",
};

export function StatusIcon({ status, off, className }: { status: AgentStatus; off?: boolean; className?: string }) {
  const c = cn("h-4 w-4 shrink-0", className);
  if (status === "unavailable" && off) return <PauseCircle className={c} aria-hidden />;
  if (status === "ready") return <CheckCircle2 className={c} aria-hidden />;
  if (status === "working") return <Loader2 className={cn(c, "motion-safe:animate-spin")} aria-hidden />;
  if (status === "needs_attention") return <AlertTriangle className={c} aria-hidden />;
  return <XCircle className={c} aria-hidden />;
}

export function StatusBadge({ status, off, className }: { status: AgentStatus; off?: boolean; className?: string }) {
  const s = STATUS[status];
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold",
      off ? "bg-muted text-muted-foreground" : cn(s.bg, s.text), className,
    )}>
      <StatusIcon status={status} off={off} className="h-3.5 w-3.5" />
      {off ? "Switched off" : s.label}
    </span>
  );
}

const RTF = typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat("en", { numeric: "auto" }) : null;

/** "4 minutes ago", with the exact time for a tooltip. */
export function ago(iso?: string | null): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.round((t - Date.now()) / 1000);
  const a = Math.abs(s);
  if (!RTF) return new Date(iso).toLocaleString();
  if (a < 45) return "just now";
  if (a < 3600) return RTF.format(Math.round(s / 60), "minute");
  if (a < 86400) return RTF.format(Math.round(s / 3600), "hour");
  return RTF.format(Math.round(s / 86400), "day");
}

export function When({ iso, className }: { iso?: string | null; className?: string }) {
  if (!iso) return <span className={className}>never</span>;
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString()} className={className}>{ago(iso)}</time>
  );
}
