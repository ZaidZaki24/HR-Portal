// Shapes returned by GET /admin/house and GET /admin/activity
// (backend: app/modules/activity/house.py). Used by the Nucleus House
// (Admin Console) and the admin view of the Logs page.

export type AgentStatus = "ready" | "working" | "needs_attention" | "unavailable";
export type Outcome = "done" | "failed" | "needs_review" | "info";

export interface Subject { type: string; id: string; label: string; href?: string | null }

export interface Technical {
  message: string;
  reference: string;
  agent_id?: string;
  at?: string | null;
  action?: string;
  level?: string;
  meta?: Record<string, unknown>;
}

export interface Problem {
  id: string;
  scope: "agent" | "item";
  severity: "attention" | "blocking";
  category: string;
  short: string;
  since?: string | null;
  last_seen?: string | null;
  occurrences: number;
  what_happened: string;
  what_it_affects: string;
  what_to_do: string;
  who: string;
  who_label: string;
  action?: { label: string; href: string };
  affected?: Subject[];
  technical: Technical;
}

export interface AgentGuide {
  task: string;
  trigger: string;
  steps: string[];
  needs: string[];
  changes: string[];
}

export interface AgentHealth {
  id: string;
  kind: string;
  name: string;
  plain_name: string;
  what_it_does: string;
  description: string;
  area: string;
  area_label: string;
  room: string;
  status: AgentStatus;
  available: boolean;
  status_sentence: string;
  busy: boolean;
  current_task: { task: string; started_at: string | null; step: string | null } | null;
  enabled: boolean;
  runs_every_seconds: number;
  runs_every: string;
  last_checked_at: string | null;
  last_run: { at: string | null; took_seconds: number; result: string } | null;
  next_run_at: string | null;
  guide: AgentGuide | Record<string, never>;
  recent: { at: string; message: string; outcome: Outcome }[];
  lifetime: { runs: number; actions: number; errors: number };
  last_completed_task: { at: string; summary: string; outcome: string; subject?: Subject | null } | null;
  today: { done: number; failed: number; needs_review: number };
  problems: Problem[];
  technical: Record<string, unknown>;
}

export interface Room {
  key: string;
  name: string;
  floor: number;
  areas: string[];
  area_labels: string[];
  about: string;
  agents: string[];
  status: AgentStatus;
  last_24h: { events: number; people: number; agents: number; failed: number; needs_review: number };
  latest: string | null;
  recent: Brief[];
  people: PeopleGroups;
}

/** One line about who did what, for the house's small lists. */
export interface Brief {
  name: string;
  role_label: string;
  source: "person" | "agent" | "system";
  message: string;
  at: string;
  outcome: Outcome;
  room?: string | null;
}

export interface RoleCount { role: string; label: string; people: number; actions: number }
export interface PeopleGroups { by_role: RoleCount[]; who: Brief[]; total: number }

export interface AttentionItem extends Problem { agent_id: string; agent: string; room: string }

export interface HouseData {
  updated_at: string;
  summary: Record<AgentStatus, number> & { total: number };
  agents: AgentHealth[];
  rooms: Room[];
  attention: AttentionItem[];
  areas: Record<string, string>;
  people: { by_role: RoleCount[]; active_now: Brief[]; sign_ins: number; actions: number };
  roles: Record<string, string>;
}

export interface ActivityEvent {
  id: string;
  at: string;
  source: "person" | "agent" | "system";
  actor: { name: string; role_label?: string; role?: string; email?: string | null; agent_id?: string };
  area: string;
  room?: string | null;
  action: string;
  action_label: string;
  message: string;
  outcome: Outcome;
  repeats?: number;
  first_at?: string | null;
  subject?: Subject | null;
  job_title?: string | null;
  problem?: { what_happened: string; what_it_affects: string; what_to_do: string; who_label: string;
              action?: { label: string; href: string } } | null;
  technical?: { message: string; reference: string; meta?: Record<string, unknown> } | null;
}

export interface ActivityData {
  events: ActivityEvent[];
  counts: { total: number; failed: number; needs_review: number; views?: number; sign_ins?: number; changes?: number };
  jobs: string[];
  actors: string[];
  days: number;
}
