import type { components } from "@/lib/api/schema";

/**
 * The cascade and manager views' data side (plan 3A). Every number (weights,
 * shares, medians) is the backend's; these only word and group them.
 */

export type TeamList = components["schemas"]["TeamList"];
export type TeamRow = components["schemas"]["TeamRowOut"];
export type HeatMap = components["schemas"]["HeatMap"];
export type StretchTeam = components["schemas"]["StretchTeamOut"];
export type Tree = components["schemas"]["TreeOut"];
export type TreeNode = components["schemas"]["NodeOut"];
export type EntryTimes = components["schemas"]["EntryTimes"];
export type NodeType = TreeNode["type"];

/** "2 active, 1 waiting for agreement, 1 draft", or "No KPIs yet". */
export function stateSummary(
  row: Pick<TeamRow, "active" | "submitted" | "drafted">,
): string {
  const parts = [
    row.active ? `${row.active} active` : "",
    row.submitted ? `${row.submitted} waiting for agreement` : "",
    row.drafted
      ? `${row.drafted} ${row.drafted === 1 ? "draft" : "drafts"}`
      : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "No KPIs yet";
}

/**
 * How strongly to colour a heat-map cell, from the backend's share. Colour
 * only adds to the number, which is always written in the cell.
 */
export function heatLevel(share: string | null): 0 | 1 | 2 | 3 | 4 {
  if (share === null) return 0;
  const value = Number(share);
  if (!Number.isFinite(value) || value <= 0) return 1;
  if (value < 34) return 2;
  if (value < 67) return 3;
  return 4;
}

export const NODE_LABELS: Record<NodeType, string> = {
  scorecard: "Scorecard",
  scorecard_line: "Scorecard line",
  team_kpi: "Team KPI",
  kpi: "KPI",
};

export function treeHref(type: NodeType, id: string): string {
  return `/cascade/${type}/${id}`;
}

/** Where a node's own page is, for "Open" links from the tree. */
export function nodePage(
  node: Pick<TreeNode, "type" | "id">,
  scorecardId?: string,
): string | null {
  switch (node.type) {
    case "scorecard":
      return `/scorecards/${node.id}`;
    case "scorecard_line":
      return scorecardId ? `/scorecards/${scorecardId}` : null;
    case "team_kpi":
      return `/team/team-kpis/${node.id}`;
    case "kpi":
      return `/kpis/${node.id}`;
  }
}

const STATUS_TEXT: Record<string, string> = {
  drafted: "Draft",
  submitted: "Waiting for agreement",
  agreed: "Agreed",
  active: "Active",
  closed: "Closed",
};

export function statusText(status: string | null): string {
  return status ? (STATUS_TEXT[status] ?? status) : "";
}

/** 150 -> "2 min 30 s"; 45 -> "45 s"; 600 -> "10 min". */
export function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest} s`;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

const MONTH = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "2026-10-01" -> "October 2026". */
export function monthLabel(isoDate: string): string {
  return MONTH.format(new Date(`${isoDate}T00:00:00Z`));
}
