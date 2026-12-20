import { ChevronLeft, ChevronRight, List, Network, Users } from "lucide-react";
import Link from "next/link";

import { TabTransition } from "@/components/app-shell/page-transition";
import { OrgGraph } from "@/components/organisation/org-graph";
import { PeopleGraph } from "@/components/organisation/people-graph";
import { EmptyState } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { canSee } from "@/lib/nav";
import {
  nodeId,
  peopleGraph,
  scorecardNode,
  treeNode,
  yearNode,
  type Graph,
  type GraphNode,
} from "@/lib/organisation";
import { getSession } from "@/lib/session";
import { goalsAreScorecard, ownScorecard } from "@/lib/top-goals";
import { cn } from "@/lib/utils";
import type { NodeType, TreeNode } from "@/lib/views";

import { loadAlignment, loadGoalChildren } from "./actions";

const TYPES: readonly NodeType[] = [
  "scorecard",
  "scorecard_line",
  "team_kpi",
  "kpi",
];
// How many of the person's own KPIs to open the line of sight for.
const OWN_PATHS = 6;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

type Api = Awaited<ReturnType<typeof apiClient>>;

async function tree(api: Api, type: NodeType, id: string) {
  const { data } = await api.GET("/api/v1/perf/tree/{node_type}/{node_id}", {
    params: { path: { node_type: type, node_id: id } },
  });
  return data;
}

/**
 * The goals graph: the plan year's scorecards this person may see, with the
 * branches to their own KPIs (or to the focused node) already open, as the
 * prototype lands on the line of sight. Everything comes from the API.
 */
async function goalsGraph(
  api: Api,
  year: number | undefined,
  focus: { type: NodeType; id: string } | null,
  me: Parameters<typeof ownScorecard>[1],
): Promise<{ graph: Graph; year: number; focusId?: string }> {
  // The focused node's year wins: a KPI from 2028 opens 2028.
  const focusTree = focus ? await tree(api, focus.type, focus.id) : undefined;
  let planYear = year;
  if (focusTree && planYear === undefined) {
    const cardId =
      focusTree.node.type === "scorecard"
        ? focusTree.node.id
        : focusTree.path.find((n) => n.type === "scorecard")?.id;
    if (cardId) {
      const { data: card } = await api.GET(
        "/api/v1/scorecards/{scorecard_id}",
        {
          params: { path: { scorecard_id: cardId } },
        },
      );
      planYear = card?.plan_year;
    }
  }
  const { data: list } = await api.GET("/api/v1/scorecards", {
    params: { query: { plan_year: planYear } },
  });
  const resolvedYear = list?.plan_year ?? planYear ?? new Date().getFullYear();
  const cards = [...(list?.scorecards ?? [])].sort(
    (a, b) =>
      Number(b.type === "JW") - Number(a.type === "JW") ||
      a.name.localeCompare(b.name),
  );

  const root = yearNode(resolvedYear, cards.length);
  const nodes: Record<string, GraphNode> = { [root.id]: root };
  const children: Record<string, string[]> = {
    [root.id]: cards.map((card) => nodeId("scorecard", card.id)),
  };
  for (const card of cards) {
    const node = scorecardNode(card);
    nodes[node.id] = node;
  }
  const open = new Set<string>([root.id]);

  // Paths to open: the focused node's, else the person's own KPIs'.
  const paths: TreeNode[][] = [];
  if (focusTree) {
    paths.push([...focusTree.path, focusTree.node]);
  } else {
    const { data: own } = await api.GET("/api/v1/perf/kpis", {
      params: { query: { plan_year: resolvedYear } },
    });
    const withParent = (own?.kpis ?? [])
      .filter((kpi) => kpi.current.parent && kpi.status !== "closed")
      .slice(0, OWN_PATHS);
    const trees = await Promise.all(
      withParent.map((kpi) => tree(api, "kpi", kpi.id)),
    );
    for (const found of trees) {
      if (found) paths.push([...found.path, found.node]);
    }
  }

  // Load the children of every node on those paths, so the branch is open.
  const toLoad = new Map<string, Pick<TreeNode, "type" | "id">>();
  // The CEO's and a unit CXO's goals are their scorecard (A-107, A-116):
  // with no KPIs of their own, its lines open instead.
  const mine = !focusTree && paths.length === 0 && goalsAreScorecard(me);
  const ownCard = mine ? ownScorecard(cards, me) : undefined;
  if (ownCard)
    toLoad.set(nodeId("scorecard", ownCard.id), {
      type: "scorecard",
      id: ownCard.id,
    });
  // A focused node opens too, so what links to it shows straight away.
  for (const path of paths) {
    for (const node of focusTree ? path : path.slice(0, -1))
      toLoad.set(nodeId(node.type, node.id), node);
  }
  const loaded = await Promise.all(
    [...toLoad.values()].map(async (node) => ({
      id: nodeId(node.type, node.id),
      kids: await loadGoalChildren(node.type, node.id),
    })),
  );
  for (const { id, kids } of loaded) {
    if (!kids || !nodes[id]) continue;
    children[id] = kids.map((kid) => kid.id);
    for (const kid of kids) nodes[kid.id] ??= kid;
    open.add(id);
  }
  // A path node not yet known (a parent added later) still shows.
  for (const path of paths) {
    for (const node of path) {
      const id = nodeId(node.type, node.id);
      nodes[id] ??= treeNode(node);
    }
  }
  return {
    graph: { nodes, children, roots: [root.id], open: [...open] },
    year: resolvedYear,
    focusId: focusTree
      ? nodeId(focusTree.node.type, focusTree.node.id)
      : undefined,
  };
}

/**
 * Organisation (A-78): the goals cascade and the reporting lines as a
 * graph. Role views stay intact: each person sees only what the API returns
 * to them, and the graph adds nothing of its own (CLAUDE.md section 3).
 */
export default async function OrganisationPage(
  props: PageProps<"/organisation">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { me, devPeople } = session;
  const params = await props.searchParams;
  const view = first(params.view) === "people" ? "people" : "goals";
  const year = Number(first(params.year)) || undefined;
  const focusParam = first(params.focus) ?? "";
  // The voice assistant opens a person here (A-87); the graph only shows
  // them if the API returned them to this viewer.
  const personParam = first(params.person) ?? "";
  const [focusType, focusId] = focusParam.split(":");
  const focus =
    focusId && TYPES.includes(focusType as NodeType)
      ? { type: focusType as NodeType, id: focusId }
      : null;
  const api = await apiClient();
  const hasTeam = canSee("team", me, devPeople !== null);

  // The data first: the toolbar needs the plan year shown.
  const goals =
    view === "goals" ? await goalsGraph(api, year, focus, me) : null;
  const { data: team } =
    view === "people" && hasTeam
      ? await api.GET("/api/v1/perf/team", {
          params: { query: { plan_year: year } },
        })
      : { data: undefined };
  const shownYear = goals ? goals.year : team?.plan_year;

  const tab =
    "focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold outline-none transition-colors duration-150 focus-visible:ring-3 md:h-8";
  const yearLink =
    "text-ink-2 hover:text-foreground hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex min-h-11 items-center gap-0.5 rounded-lg px-2 text-sm font-semibold tabular-nums outline-none focus-visible:ring-3 md:min-h-8";
  const viewQuery = view === "people" ? "view=people&" : "";

  const toolbar = (
    <>
      <h1 className="mr-1 flex items-center gap-2 pl-1 text-[15px] font-extrabold tracking-[-0.02em] max-md:sr-only">
        <span
          aria-hidden
          className="h-4 w-1 rounded-full"
          style={{ backgroundImage: "var(--brand-gradient)" }}
        />
        Organisation
      </h1>
      <nav
        aria-label="Graph"
        className="bg-surface-2/60 flex items-center gap-0.5 rounded-lg border border-transparent p-0.5"
      >
        <Link
          href="/organisation"
          transitionTypes={["nav-lateral-left"]}
          aria-current={view === "goals" ? "page" : undefined}
          className={cn(
            tab,
            view === "goals"
              ? "bg-primary text-white"
              : "text-ink-2 hover:text-foreground",
          )}
        >
          <Network aria-hidden className="size-4" />
          Goals
        </Link>
        <Link
          href="/organisation?view=people"
          transitionTypes={["nav-lateral-right"]}
          aria-current={view === "people" ? "page" : undefined}
          className={cn(
            tab,
            view === "people"
              ? "bg-primary text-white"
              : "text-ink-2 hover:text-foreground",
          )}
        >
          <Users aria-hidden className="size-4" />
          People
        </Link>
      </nav>
      {shownYear ? (
        <nav
          aria-label="Plan year"
          className="bg-surface-2/60 flex items-center gap-0.5 rounded-lg border border-transparent p-0.5"
        >
          <Link
            href={`/organisation?${viewQuery}year=${shownYear - 1}`}
            aria-label={`Plan year ${shownYear - 1}`}
            className={yearLink}
          >
            <ChevronLeft aria-hidden className="size-4" />
          </Link>
          <span
            aria-current="page"
            className="text-brand-strong px-1.5 text-sm font-bold tabular-nums"
          >
            <span className="max-sm:sr-only">Plan year </span>
            {shownYear}
          </span>
          <Link
            href={`/organisation?${viewQuery}year=${shownYear + 1}`}
            aria-label={`Plan year ${shownYear + 1}`}
            className={yearLink}
          >
            <ChevronRight aria-hidden className="size-4" />
          </Link>
        </nav>
      ) : null}
    </>
  );
  const listLabel =
    view === "goals"
      ? "Scorecards as a list"
      : hasTeam
        ? "Team as a list"
        : "Your KPIs";
  const actions = (
    <Link
      href={view === "goals" ? "/scorecards" : hasTeam ? "/team" : "/"}
      aria-label={listLabel}
      title={listLabel}
      className="bg-surface-2/60 hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-xs font-semibold outline-none focus-visible:ring-3 md:h-9"
    >
      <List aria-hidden className="size-4" />
      <span className="hidden 2xl:inline">{listLabel}</span>
    </Link>
  );

  let content: React.ReactNode;
  if (goals) {
    content =
      goals.graph.children[goals.graph.roots[0]].length === 0 ? (
        <div className="relative h-full">
          <div aria-hidden className="graph-canvas absolute inset-0" />
          <div className="glass-strong absolute top-3 right-3 left-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl border px-3 py-2 md:top-4 md:right-4 md:left-4">
            {toolbar}
            <span className="flex-1" />
            {actions}
          </div>
          <div className="absolute inset-0 grid place-items-center px-4 pt-24">
            <div className="w-full max-w-md">
              <EmptyState
                title={`No scorecards for ${goals.year} yet`}
                scene="cascade"
              >
                The graph starts at the scorecards you can see. It fills in once
                the plan year&apos;s scorecards are started.
              </EmptyState>
            </div>
          </div>
        </div>
      ) : (
        <OrgGraph
          key={`goals-${goals.year}-${focusParam}`}
          kind="goals"
          graph={goals.graph}
          focusId={goals.focusId}
          loadChildren={loadGoalChildren}
          ariaLabel={`Goals cascade for ${goals.year}`}
          toolbar={toolbar}
          actions={actions}
          legend={[
            { tone: "success", text: "Active or published" },
            { tone: "warning", text: "Waiting for agreement" },
            { tone: "muted", text: "Draft" },
          ]}
        />
      );
  } else {
    content = (
      <PeopleGraph
        key={`people-${shownYear}-${personParam}`}
        graph={peopleGraph(me, team?.people ?? [])}
        focusId={me.person_ref}
        openId={personParam || undefined}
        planYear={shownYear}
        loadAlignment={loadAlignment}
        toolbar={toolbar}
        actions={actions}
        legend={[
          { tone: "success", text: "On track" },
          { tone: "info", text: "Waiting for agreement" },
          { tone: "warning", text: "Overdue" },
          { tone: "muted", text: "No active KPIs" },
        ]}
      />
    );
  }

  // The whole work area is the canvas, as in the prototype; the toolbar
  // floats over it.
  return (
    <div data-canvas-page className="canvas-page relative">
      <TabTransition tab={view} className="h-full">
        {content}
      </TabTransition>
    </div>
  );
}
