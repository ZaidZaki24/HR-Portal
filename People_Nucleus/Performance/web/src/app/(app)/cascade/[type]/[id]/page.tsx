import { ChevronRight, Network } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import { formatPercent } from "@/lib/format";
import { getSession } from "@/lib/session";
import {
  NODE_LABELS,
  nodePage,
  statusText,
  treeHref,
  type NodeType,
} from "@/lib/views";

import { ChildrenTable } from "./children-table";

const TYPES = ["scorecard", "scorecard_line", "team_kpi", "kpi"] as const;

/**
 * The KPI tree (F7; plain BRD section 5: "see the bigger goal it feeds"):
 * where something sits in the cascade, and what links to it below, showing
 * only what the viewer may see (section 12).
 */
export default async function CascadePage(
  props: PageProps<"/cascade/[type]/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { type, id } = await props.params;
  if (!(TYPES as readonly string[]).includes(type)) notFound();
  const nodeType = type as NodeType;

  const api = await apiClient();
  const tree = found(
    await api.GET("/api/v1/perf/tree/{node_type}/{node_id}", {
      params: { path: { node_type: nodeType, node_id: id } },
    }),
  );

  const { node, path } = tree;
  const scorecardId =
    node.type === "scorecard"
      ? node.id
      : path.find((n) => n.type === "scorecard")?.id;
  const own = nodePage(node, scorecardId);
  const facts = [
    node.owner ? `Owner: ${node.owner.display_name}` : "",
    node.status ? statusText(node.status) : "",
    node.weight_percent ? `Weight ${formatPercent(node.weight_percent)}` : "",
  ].filter(Boolean);

  return (
    <>
      {path.length > 0 ? (
        <nav aria-label="Above it in the cascade" className="mb-4">
          <ol className="text-muted-foreground flex flex-wrap items-center gap-1 text-sm">
            {path.map((above) => (
              <li key={above.id} className="flex items-center gap-1">
                <Link
                  href={treeHref(above.type, above.id)}
                  transitionTypes={["nav-back"]}
                  className="hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-sm px-1 underline-offset-4 outline-none hover:underline focus-visible:ring-3 md:min-h-8"
                  dir="auto"
                >
                  {above.name}
                </Link>
                <ChevronRight aria-hidden className="size-3.5" />
              </li>
            ))}
          </ol>
        </nav>
      ) : null}

      <PageHeader
        title={node.name}
        description={NODE_LABELS[node.type]}
        actions={
          <Link
            href={`/organisation?focus=${node.type}:${node.id}`}
            className="border-border-strong bg-card shadow-panel hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex h-11 items-center gap-2 rounded-lg border px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 md:h-9"
          >
            <Network aria-hidden className="size-4" />
            See it in the graph
          </Link>
        }
      />
      {facts.length > 0 || own ? (
        <p className="text-muted-foreground -mt-3 mb-8 text-sm">
          {facts.join(". ")}
          {facts.length > 0 ? ". " : ""}
          {own ? (
            <Link
              href={own}
              className="text-foreground underline underline-offset-4"
            >
              Open the {NODE_LABELS[node.type].toLowerCase()}
            </Link>
          ) : null}
        </p>
      ) : null}

      {/* A KPI has links below it only when goals link to it (A-105). */}
      {node.type === "kpi" && tree.children.length === 0 ? null : (
        <section aria-labelledby="below-heading">
          <h2 id="below-heading" className="title-section mb-3">
            What links to it
          </h2>
          <ChildrenTable rows={tree.children} />
        </section>
      )}
    </>
  );
}
