"use server";

import { apiClient } from "@/lib/api/server";
import { treeNode, type Alignment, type GraphNode } from "@/lib/organisation";
import type { NodeType } from "@/lib/views";

const TYPES: readonly NodeType[] = [
  "scorecard",
  "scorecard_line",
  "team_kpi",
  "kpi",
];
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * One level below a node of the goals graph (A-78), exactly as
 * `GET /perf/tree` gives it to this person: the tree already leaves out what
 * they may not see.
 */
export async function loadGoalChildren(
  type: NodeType,
  id: string,
): Promise<GraphNode[] | null> {
  if (!TYPES.includes(type) || !UUID.test(id)) return null;
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/perf/tree/{node_type}/{node_id}", {
    params: { path: { node_type: type, node_id: id } },
  });
  if (!data) return null;
  const scorecardId =
    data.node.type === "scorecard"
      ? data.node.id
      : data.path.find((n) => n.type === "scorecard")?.id;
  return data.children.map((child) => treeNode(child, scorecardId));
}

const PERSON_REF = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A person's KPIs and how much of their weight sits under the caller's
 * goals (A-85), exactly as `GET /perf/people/{ref}/alignment` gives it: the
 * backend answers only someone who may read that person's goals.
 */
export async function loadAlignment(
  personRef: string,
  planYear?: number,
): Promise<Alignment | null> {
  if (!PERSON_REF.test(personRef)) return null;
  const year =
    planYear &&
    Number.isInteger(planYear) &&
    planYear >= 2020 &&
    planYear <= 2100
      ? planYear
      : undefined;
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/perf/people/{person_ref}/alignment", {
    params: { path: { person_ref: personRef }, query: { plan_year: year } },
  });
  return data ?? null;
}
