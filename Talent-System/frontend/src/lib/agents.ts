// ── Shared helpers for the Agent Monitoring UI ──────────────────────────────
import type { BadgeProps } from "@/components/ui/badge";

type Variant = BadgeProps["variant"];

export interface AgentMetrics {
  total_runs: number;
  total_actions: number;
  candidates_screened: number;
  invites_sent: number;
  advanced: number;
  flagged_review: number;
  rejected: number;
  verifications: number;
  interviews_evaluated: number;
  teams_reports: number;
  teams_evaluated: number;
  ranked_jobs: number;
  notifications_sent: number;
  errors: number;
  last_error?: string | null;
  last_tick_ms: number;
  avg_tick_ms: number;
}

/** The metric tiles that make sense for a given agent kind. */
export function statList(kind: string): { label: string; key: keyof AgentMetrics }[] {
  if (kind === "interview") {
    return [
      { label: "Verified", key: "verifications" },
      { label: "AI Evaluated", key: "interviews_evaluated" },
      { label: "Teams Reports", key: "teams_reports" },
      { label: "Teams Scored", key: "teams_evaluated" },
      { label: "Notifications", key: "notifications_sent" },
      { label: "Runs", key: "total_runs" },
    ];
  }
  // screening_ranking (default)
  return [
    { label: "Screened", key: "candidates_screened" },
    { label: "Advanced", key: "advanced" },
    { label: "Review", key: "flagged_review" },
    { label: "Rejected", key: "rejected" },
    { label: "Invites", key: "invites_sent" },
    { label: "Runs", key: "total_runs" },
  ];
}

export interface Agent {
  tenant_id: string;
  agent_id: string;
  kind: string;
  name: string;
  description: string;
  enabled: boolean;
  status: "IDLE" | "RUNNING" | "PAUSED" | "ERROR";
  config: Record<string, any>;
  metrics: AgentMetrics;
  last_run_at?: string | null;
  last_heartbeat_at?: string | null;
  last_summary?: Record<string, any> | null;
  created_at: string;
  updated_at: string;
}

export interface AgentActivity {
  pk: string;
  ts: string;
  agent_id: string;
  at: string;
  level: "info" | "success" | "warning" | "error";
  action: string;
  message: string;
  entity?: { type?: string; id?: string; label?: string };
  meta?: Record<string, any>;
}

export const statusTone: Record<Agent["status"], Variant> = {
  IDLE: "success",
  RUNNING: "warning",
  PAUSED: "muted",
  ERROR: "danger",
};

export const levelTone: Record<AgentActivity["level"], Variant> = {
  info: "secondary",
  success: "success",
  warning: "warning",
  error: "danger",
};

export const levelDot: Record<AgentActivity["level"], string> = {
  info: "bg-secondary",
  success: "bg-success",
  warning: "bg-[hsl(var(--warning))]",
  error: "bg-danger",
};

export function relativeTime(iso?: string | null): string {
  if (!iso) return "never";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const secs = Math.round((Date.now() - then) / 1000);
  if (secs < 5) return "just now";
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** Link target for an activity entity, or null if it isn't linkable. */
export function entityHref(e?: AgentActivity["entity"]): string | null {
  if (!e || !e.id) return null;
  if (e.type === "candidate") return `/candidates/${e.id}`;
  if (e.type === "job") return `/jobs/${e.id}`;
  return null;
}
