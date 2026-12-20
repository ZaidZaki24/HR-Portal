import type { components } from "./api/schema";
import { initials } from "./people";
import { statusLabel, typeLabel, type ScorecardSummary } from "./scorecards";
import {
  NODE_LABELS,
  nodePage,
  stateSummary,
  statusText,
  treeHref,
  type TeamRow,
  type TreeNode,
} from "./views";

/**
 * The organisation graph's data side (A-78). Every node is something the API
 * returned to this person; the graph adds no access of its own (CLAUDE.md
 * section 3). Goals: scorecard, line, team KPI, KPI, one level per click.
 * People: reporting lines within the person's scope, plus the line above
 * them (A-81).
 */

export type Tone = "success" | "warning" | "info" | "muted" | "brand";

export type GraphNode = {
  id: string;
  kind:
    | "year"
    | "scorecard"
    | "scorecard_line"
    | "team_kpi"
    | "kpi"
    | "person"
    | "above";
  /** "Scorecard", "KPI", "Your line"… shown above the name. */
  label: string;
  title: string;
  subtitle?: string;
  /** Always written as text; the tone only colours the rail. */
  status?: { text: string; tone: Tone };
  weight?: string;
  /** How many sit below it, as the API says; 0 for none. */
  below: number;
  /** For loading its children on demand. */
  ref?: { type: TreeNode["type"]; id: string };
  href?: string | null;
  initials?: string;
  me?: boolean;
  /** Something below or on it needs a look (overdue KPIs). */
  attention?: number;
  /** A KPI's latest actual against its target, as the API worked it out (A-84). */
  progress?: string | null;
  /** A person whose goals the viewer may read: opens the alignment view (A-85). */
  align?: boolean;
  /** The viewer may book a check-in with them (the team list says so). */
  canBook?: boolean;
  /** A share out of 100 the API gave, drawn as a bar (a person's weight). */
  meter?: { label: string; value: string };
  facts: [string, string][];
};

export type Graph = {
  nodes: Record<string, GraphNode>;
  children: Record<string, string[]>;
  roots: string[];
  open: string[];
};

const STATUS_TONE: Record<string, Tone> = {
  active: "success",
  agreed: "success",
  published: "success",
  submitted: "warning",
  drafted: "muted",
  draft: "muted",
  closed: "muted",
};

export function nodeId(type: TreeNode["type"], id: string): string {
  return `${type}:${id}`;
}

// ---- goals --------------------------------------------------------------

export function yearNode(year: number, scorecards: number): GraphNode {
  return {
    id: `year:${year}`,
    kind: "year",
    label: "JazzWorld",
    title: `Plan year ${year}`,
    subtitle: "The scorecards you can see",
    below: scorecards,
    facts: [
      ["Plan year", String(year)],
      ["Scorecards you can see", String(scorecards)],
    ],
  };
}

export function scorecardNode(card: ScorecardSummary): GraphNode {
  return {
    id: nodeId("scorecard", card.id),
    kind: "scorecard",
    label: `${typeLabel(card.type)} scorecard`,
    title: card.name,
    subtitle: card.unit_name ?? undefined,
    status: {
      text: statusLabel(card.status),
      tone: STATUS_TONE[card.status] ?? "muted",
    },
    weight: card.weight_total_percent
      ? `${card.weight_total_percent}%`
      : undefined,
    below: card.line_count,
    ref: { type: "scorecard", id: card.id },
    href: `/scorecards/${card.id}`,
    facts: [
      ["Kind", `${typeLabel(card.type)} scorecard`],
      ...(card.unit_name
        ? ([["Unit", card.unit_name]] as [string, string][])
        : []),
      ["State", statusLabel(card.status)],
      ["Lines", String(card.line_count)],
      ["Weight in use", `${card.weight_total_percent}%`],
    ],
  };
}

/** A node from `GET /perf/tree`; `scorecardId` lets a line link to its page. */
export function treeNode(node: TreeNode, scorecardId?: string): GraphNode {
  const status = node.status
    ? {
        text: statusText(node.status),
        tone: STATUS_TONE[node.status] ?? ("info" as Tone),
      }
    : undefined;
  const facts: [string, string][] = [["Kind", NODE_LABELS[node.type]]];
  if (node.owner) facts.push(["Owner", node.owner.display_name]);
  if (status) facts.push(["State", status.text]);
  if (node.weight_percent) facts.push(["Weight", `${node.weight_percent}%`]);
  if (node.type === "kpi")
    facts.push([
      "Progress",
      node.progress_percent
        ? `${node.progress_percent}% of target`
        : "No month recorded yet",
    ]);
  // A KPI has goals below it when people link to it (A-105).
  if (node.type !== "kpi" || node.children_count > 0)
    facts.push(["Linked below", String(node.children_count)]);
  return {
    id: nodeId(node.type, node.id),
    kind: node.type,
    label: NODE_LABELS[node.type],
    title: node.name,
    subtitle: node.owner?.display_name,
    status,
    weight: node.weight_percent ? `${node.weight_percent}%` : undefined,
    below: node.children_count,
    ref: { type: node.type, id: node.id },
    progress: node.type === "kpi" ? (node.progress_percent ?? null) : undefined,
    href: nodePage(node, scorecardId),
    initials: node.owner ? initials(node.owner.display_name) : undefined,
    facts,
  };
}

// ---- people -------------------------------------------------------------

type Me = Pick<
  components["schemas"]["Me"],
  "person_ref" | "display_name" | "unit_name" | "reporting_line"
>;

function personNode(row: TeamRow): GraphNode {
  const overdue = row.overdue.length;
  const kpis = stateSummary(row);
  return {
    id: row.person.person_ref,
    kind: "person",
    label: row.unit_name ?? "Person",
    title: row.person.display_name,
    subtitle: kpis,
    status: overdue
      ? { text: `${overdue} overdue`, tone: "warning" }
      : row.active
        ? { text: "On track", tone: "success" }
        : row.submitted
          ? { text: "Waiting for agreement", tone: "info" }
          : { text: "No active KPIs", tone: "muted" },
    weight: `${row.allocated_percent}%`,
    below: 0,
    href: `/?owner=${encodeURIComponent(row.person.person_ref)}`,
    initials: initials(row.person.display_name),
    attention: overdue,
    align: true,
    canBook: row.can_book_check_in,
    meter: { label: "Weight allocated", value: row.allocated_percent },
    facts: [
      ...(row.unit_name
        ? ([["Unit", row.unit_name]] as [string, string][])
        : []),
      ["Reports to", row.manager?.display_name ?? "No one"],
      ["KPIs", kpis],
      ["Weight allocated", `${row.allocated_percent}%`],
      [
        "Overdue",
        overdue ? row.overdue.map((o) => o.text).join("; ") : "Nothing",
      ],
      ["Last check-in", row.last_check_in ?? "None yet"],
      ["Feedback this year", String(row.feedback_count)],
    ],
  };
}

/**
 * What a person above the viewer is to them (A-105): "Your manager", then
 * any other titles the API gives ("HOD", "Divisional head", "CEO"), e.g.
 * "Your manager · HOD". Anyone else in the line is "Your line".
 */
export function lineLabel(index: number, titles: readonly string[]): string {
  const rest = titles.filter((t) => t !== "Manager");
  if (index === 0) return ["Your manager", ...rest].join(" · ");
  return rest.length > 0 ? rest.join(" · ") : "Your line";
}

/**
 * Reporting lines as a forest: each person under their manager when the
 * manager is in view, otherwise at the top of their own branch. The line
 * above the viewer comes from `GET /me` and carries names and units only.
 */
export function peopleGraph(me: Me, rows: TeamRow[]): Graph {
  const nodes: Record<string, GraphNode> = {};
  const managerOf: Record<string, string | undefined> = {};

  for (const row of rows) {
    if (row.person.person_ref === me.person_ref) continue;
    nodes[row.person.person_ref] = personNode(row);
    managerOf[row.person.person_ref] = row.manager?.person_ref;
  }
  nodes[me.person_ref] = {
    id: me.person_ref,
    kind: "person",
    label: "You",
    title: me.display_name,
    subtitle: me.unit_name,
    below: 0,
    href: "/",
    initials: initials(me.display_name),
    me: true,
    facts: [
      ["Unit", me.unit_name],
      ["Reports to", me.reporting_line[0]?.display_name ?? "No one"],
    ],
  };
  managerOf[me.person_ref] = me.reporting_line[0]?.person_ref;
  me.reporting_line.forEach((above, index) => {
    if (!nodes[above.person_ref]) {
      nodes[above.person_ref] = {
        id: above.person_ref,
        kind: "above",
        label: lineLabel(index, above.titles ?? []),
        title: above.display_name,
        subtitle: above.unit_name,
        below: 0,
        href: null,
        initials: initials(above.display_name),
        facts: [
          ["Unit", above.unit_name],
          [
            "Reports to",
            me.reporting_line[index + 1]?.display_name ?? "No one",
          ],
        ],
      };
    }
    managerOf[above.person_ref] ??= me.reporting_line[index + 1]?.person_ref;
  });

  const children: Record<string, string[]> = {};
  const roots: string[] = [];
  const byName = (a: string, b: string) =>
    nodes[a].title.localeCompare(nodes[b].title);
  for (const id of Object.keys(nodes).sort(byName)) {
    const manager = managerOf[id];
    if (manager && nodes[manager]) {
      (children[manager] ??= []).push(id);
    } else {
      roots.push(id);
    }
  }
  for (const id of Object.keys(children)) {
    nodes[id].below = children[id].length;
  }

  // Overdue work below a person tints their branch when it is collapsed.
  for (const id of Object.keys(children)) {
    const below = attentionBelow({ nodes, children }, id);
    if (below) nodes[id].facts.push(["Overdue below", String(below)]);
  }

  // Open the line of sight: everything above the viewer, the viewer, and
  // the top of every branch.
  const open = new Set<string>(roots);
  let current: string | undefined = me.person_ref;
  while (current) {
    open.add(current);
    current = managerOf[current];
  }
  return { nodes, children, roots, open: [...open] };
}

/** How many overdue KPIs sit anywhere below a node, as loaded. */
export function attentionBelow(
  graph: Pick<Graph, "nodes" | "children">,
  id: string,
): number {
  return (graph.children[id] ?? []).reduce(
    (sum, kid) =>
      sum + (graph.nodes[kid]?.attention ?? 0) + attentionBelow(graph, kid),
    0,
  );
}

// ---- alignment (A-85) ---------------------------------------------------

export type Alignment = components["schemas"]["AlignmentOut"];
export type TheirKpi = Alignment["theirs"][number];
export type YourGoal = Alignment["yours"][number];

export function goalKey(goal: Pick<YourGoal, "type" | "id">): string {
  return `${goal.type}:${goal.id}`;
}

/**
 * Their KPIs in the order of the goals they serve, so the lines between
 * the two columns cross as little as they can; KPIs under none of the
 * viewer's goals come last. Ordering only: nothing is worked out.
 */
export function alignmentOrder(alignment: Alignment): TheirKpi[] {
  const place = new Map(
    alignment.yours.map((goal, index) => [goalKey(goal), index]),
  );
  const rank = (kpi: TheirKpi) =>
    kpi.feeds.length === 0
      ? Number.MAX_SAFE_INTEGER
      : Math.min(...kpi.feeds.map((goal) => place.get(goalKey(goal)) ?? 0));
  return [...alignment.theirs].sort((a, b) => rank(a) - rank(b));
}

/** "Serves your KPI Merchant growth and your team KPI Lahore merchants." */
export function servesText(kpi: Pick<TheirKpi, "feeds">): string {
  if (kpi.feeds.length === 0) return "Not under any of your goals.";
  const names = kpi.feeds.map(
    (goal) => `${GOAL_WORDS[goal.type]} ${goal.name}`,
  );
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Serves ${list}.`;
}

const GOAL_WORDS: Record<YourGoal["type"], string> = {
  kpi: "your KPI",
  team_kpi: "your team KPI",
  scorecard_line: "your scorecard line",
};

/** How a goal of the viewer's is named in the alignment view. A line of a
 * scorecard they enter is one of their goals (A-116). */
export function goalLabel(goal: Pick<YourGoal, "type">): string {
  if (goal.type === "team_kpi") return "Team KPI you gave";
  if (goal.type === "scorecard_line") return "Your scorecard line";
  return "Your KPI";
}

/** Where a goal of the viewer's opens. */
export function goalHref(goal: Pick<YourGoal, "type" | "id">): string {
  if (goal.type === "kpi") return `/kpis/${goal.id}`;
  if (goal.type === "team_kpi") return `/team/team-kpis/${goal.id}`;
  return treeHref("scorecard_line", goal.id);
}
