import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { apiClient, found } from "@/lib/api/server";
import { formatDateTime } from "@/lib/format";
import type { ChoiceGroup } from "@/components/forms/form";
import {
  scopeLabel,
  statusLabel,
  SUPPORTING_TYPES,
  typeLabel,
} from "@/lib/scorecards";
import { getSession } from "@/lib/session";

import { LockedLabel, StatusLabel } from "../scorecard-table";
import { ForecastPanel } from "./forecast-panel";
import { ScorecardEditor } from "./scorecard-editor";

/**
 * One scorecard (UX-07's line rows *). Readers see its lines and, once it is
 * published, each line's result, achievement and credit and the score (plan
 * R2-3A); whoever enters it (R-04) adds, edits and removes lines and
 * publishes it; Finance enters, loads and checks results; the Group CFO
 * locks them and approves restatements (plan R2-3B). Below them, where it is
 * forecast to land and the forecast's track record (plan R2-3C). What each
 * person may do comes from `allowed_actions`.
 */
export default async function ScorecardPage(
  props: PageProps<"/scorecards/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;

  const api = await apiClient();
  const card = found(
    await api.GET("/api/v1/scorecards/{scorecard_id}", {
      params: { path: { scorecard_id: id } },
    }),
  );

  // Results exist only for a published scorecard (plan R2-3A).
  const results =
    card.status === "published"
      ? (
          await api.GET("/api/v1/scorecards/{scorecard_id}/results", {
            params: { path: { scorecard_id: id } },
          })
        ).data
      : undefined;

  // Where it is forecast to land, and the agent's track record (plan R2-3C).
  const forecast =
    card.status === "published"
      ? (
          await api.GET("/api/v1/scorecards/{scorecard_id}/forecast", {
            params: { path: { scorecard_id: id } },
          })
        ).data
      : undefined;

  // Once locked, the score's versions: the lock and each change after it (plan R2-3B).
  const versions = results?.lock
    ? ((
        await api.GET("/api/v1/scorecards/{scorecard_id}/score-versions", {
          params: { path: { scorecard_id: id } },
        })
      ).data ?? [])
    : [];

  // The Goal Agent drafts a new line for whoever enters it (A-107).
  const agent = card.allowed_actions.includes("add_line")
    ? (await api.GET("/api/v1/agents/goal")).data
    : undefined;

  // A unit or function line names the JazzWorld line it supports (A-105):
  // the choices are this year's published JazzWorld lines.
  let supports: ChoiceGroup[] = [];
  if (SUPPORTING_TYPES.includes(card.type)) {
    const list = await api.GET("/api/v1/scorecards", {
      params: { query: { plan_year: card.plan_year, type: "JW" } },
    });
    const jw = list.data?.scorecards.find((c) => c.status === "published");
    if (jw) {
      const detail = await api.GET("/api/v1/scorecards/{scorecard_id}", {
        params: { path: { scorecard_id: jw.id } },
      });
      if (detail.data) {
        supports = [
          {
            label: detail.data.name,
            choices: detail.data.lines.map((l) => ({
              value: l.id,
              label: l.kpi_name,
            })),
          },
        ];
      }
    }
  }

  return (
    <>
      <Link
        href={`/scorecards?year=${card.plan_year}`}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Scorecards {card.plan_year}
      </Link>
      <header className="mb-6 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight" dir="auto">
            {card.name}
          </h1>
          <StatusLabel status={card.status} text={statusLabel(card.status)} />
          {card.locked_at ? <LockedLabel /> : null}
        </div>
        <p className="text-muted-foreground text-sm">
          {scopeLabel(card)}
          {card.type !== "JW" ? ` (${typeLabel(card.type)})` : null}. Entered by{" "}
          <span dir="auto">{card.created_by.display_name}</span>
          {card.published_by && card.published_at ? (
            <>
              ; published by{" "}
              <span dir="auto">{card.published_by.display_name}</span> on{" "}
              <span className="tabular-nums">
                {formatDateTime(card.published_at)}
              </span>
            </>
          ) : null}
          {card.locked_by && card.locked_at ? (
            <>
              ; results locked by{" "}
              <span dir="auto">{card.locked_by.display_name}</span> on{" "}
              <span className="tabular-nums">
                {formatDateTime(card.locked_at)}
              </span>
            </>
          ) : null}
          .
        </p>
        {card.status === "published" ? (
          <Link
            href={`/cascade/scorecard/${card.id}`}
            className="text-sm underline underline-offset-4 sm:self-start"
          >
            What links to this scorecard
          </Link>
        ) : null}
      </header>

      <ScorecardEditor
        card={card}
        supports={supports}
        agent={agent}
        results={results}
        versions={versions}
      />
      {forecast ? <ForecastPanel card={card} forecast={forecast} /> : null}
    </>
  );
}
