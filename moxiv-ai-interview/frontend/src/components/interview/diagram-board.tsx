"use client";
/**
 * The system-design canvas: React Flow, so components can be dragged and
 * joined by dragging from one handle to another. Loaded only when a diagram
 * exercise appears. The exercise state stays the plain {nodes, edges} shape
 * the server scores; this translates it to and from React Flow's.
 *
 * React Flow keeps its own node objects here: it measures each node before
 * showing it, and rebuilding them from the plain shape on every change would
 * throw those measurements away and leave the nodes invisible.
 */
import * as React from "react";
import "@xyflow/react/dist/style.css";
import {
  Background, Controls, MarkerType, ReactFlow, applyEdgeChanges, applyNodeChanges,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type ReactFlowInstance,
} from "@xyflow/react";

export type BoardNode = { id: string; label: string; x: number; y: number };
export type BoardEdge = { from: string; to: string };

const NODE_STYLE = {
  background: "rgb(30 41 59)", color: "rgba(255,255,255,0.9)", fontSize: 12,
  border: "1px solid rgba(255,255,255,0.18)", borderRadius: 10, padding: "6px 10px", width: "auto",
};

const toFlow = (n: BoardNode): Node => ({
  id: n.id, position: { x: n.x, y: n.y }, data: { label: n.label }, style: NODE_STYLE,
});

export default function DiagramBoard({ nodes, edges, onChange }: {
  nodes: BoardNode[];
  edges: BoardEdge[];
  onChange: (next: { nodes: BoardNode[]; edges: BoardEdge[] }) => void;
}) {
  const [flowNodes, setFlowNodes] = React.useState<Node[]>(() => nodes.map(toFlow));
  const flow = React.useRef<ReactFlowInstance | null>(null);
  const count = React.useRef(nodes.length);

  // Components added from the palette (or removed) arrive through props; the
  // ones already on the board keep their measured React Flow objects.
  React.useEffect(() => {
    setFlowNodes((current) => {
      const byId = new Map(current.map((n) => [n.id, n]));
      return nodes.map((n) => byId.get(n.id) ?? toFlow(n));
    });
    // A component just added may land outside the view: bring everything back in.
    if (nodes.length > count.current) {
      setTimeout(() => flow.current?.fitView({ padding: 0.3, maxZoom: 1.2, duration: 250 }), 50);
    }
    count.current = nodes.length;
  }, [nodes]);

  const plain = (list: Node[]): BoardNode[] => list.map((n) => ({
    id: n.id, label: String(n.data?.label ?? ""), x: Math.round(n.position.x), y: Math.round(n.position.y),
  }));

  const flowEdges: Edge[] = edges.map((e) => ({
    id: `${e.from}->${e.to}`, source: e.from, target: e.to, animated: true,
    style: { stroke: "rgb(129 140 248)", strokeWidth: 2 },
    markerEnd: { type: MarkerType.ArrowClosed, color: "rgb(129 140 248)" },
  }));

  return (
    <ReactFlow
      nodes={flowNodes}
      edges={flowEdges}
      colorMode="dark"
      fitView
      fitViewOptions={{ padding: 0.3, maxZoom: 1.2 }}
      onInit={(instance) => { flow.current = instance; }}
      proOptions={{ hideAttribution: true }}
      onNodesChange={(changes: NodeChange[]) => {
        const next = applyNodeChanges(changes, flowNodes);
        setFlowNodes(next);
        // Only moves and removals change the answer; measuring and selecting don't.
        if (changes.some((c) => (c.type === "position" && !c.dragging) || c.type === "remove")) {
          const kept = new Set(next.map((n) => n.id));
          onChange({ nodes: plain(next), edges: edges.filter((e) => kept.has(e.from) && kept.has(e.to)) });
        }
      }}
      onEdgesChange={(changes: EdgeChange[]) => {
        if (!changes.some((c) => c.type === "remove")) return;
        const next = applyEdgeChanges(changes, flowEdges);
        onChange({ nodes, edges: next.map((e) => ({ from: e.source, to: e.target })) });
      }}
      onConnect={(c: Connection) => {
        if (!c.source || !c.target || c.source === c.target) return;
        if (edges.some((e) => e.from === c.source && e.to === c.target)) return;
        onChange({ nodes, edges: [...edges, { from: c.source, to: c.target }] });
      }}
    >
      <Background color="rgba(255,255,255,0.08)" gap={18} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
