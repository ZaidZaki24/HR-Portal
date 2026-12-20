"use client";

import { type ReactNode, useCallback } from "react";

import type { Alignment, Graph, Tone } from "@/lib/organisation";

import { AlignmentPanel } from "./alignment-panel";
import { OrgGraph } from "./org-graph";

/**
 * The people view (A-78): reporting lines, and for anyone whose goals the
 * viewer may read, their goals against the viewer's when clicked (A-85).
 */
export function PeopleGraph({
  graph,
  focusId,
  openId,
  planYear,
  loadAlignment,
  toolbar,
  actions,
  legend,
}: {
  graph: Graph;
  focusId: string;
  /** A person to open at once (the voice assistant's "show me Ali"). */
  openId?: string;
  planYear?: number;
  toolbar?: ReactNode;
  actions?: ReactNode;
  legend?: { tone: Tone; text: string }[];
  loadAlignment: (
    personRef: string,
    planYear?: number,
  ) => Promise<Alignment | null>;
}) {
  const load = useCallback(
    (personRef: string) => loadAlignment(personRef, planYear),
    [loadAlignment, planYear],
  );
  return (
    <OrgGraph
      graph={graph}
      focusId={openId && graph.nodes[openId] ? openId : focusId}
      kind="people"
      ariaLabel="Reporting lines"
      toolbar={toolbar}
      actions={actions}
      legend={legend}
      selectFocus={!!(openId && graph.nodes[openId])}
      panel={(node, close) =>
        node.align ? (
          <AlignmentPanel
            key={node.id}
            personRef={node.id}
            name={node.title}
            canBook={node.canBook ?? false}
            load={load}
            onClose={close}
          />
        ) : null
      }
    />
  );
}
