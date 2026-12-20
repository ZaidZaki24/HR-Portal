"use client";

import * as React from "react";
import Link from "next/link";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  type Node,
  type Edge,
  Handle,
  Position,
  BackgroundVariant,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeft, Zap, GitBranch, Send, Bell, UserCheck, Play, Save } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const nodeTone: Record<string, string> = {
  trigger: "border-secondary/40 bg-secondary/5",
  condition: "border-warning/40 bg-warning/5",
  action: "border-primary/40 bg-primary/5",
};
const nodeIconTone: Record<string, string> = {
  trigger: "bg-secondary/15 text-secondary",
  condition: "bg-warning/15 text-[hsl(var(--warning))]",
  action: "bg-primary/15 text-primary",
};

function FlowNode({ data }: { data: any }) {
  const Icon = data.icon;
  return (
    <div className={cn("w-56 rounded-xl border-2 bg-card p-3 shadow-sm", nodeTone[data.kind])}>
      <Handle type="target" position={Position.Top} className="!bg-muted-foreground" />
      <div className="flex items-center gap-2.5">
        <div className={cn("flex h-8 w-8 items-center justify-center rounded-lg", nodeIconTone[data.kind])}><Icon className="h-4 w-4" /></div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{data.kind}</p>
          <p className="text-sm font-medium leading-tight">{data.label}</p>
        </div>
      </div>
      {data.detail && <p className="mt-2 rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground">{data.detail}</p>}
      <Handle type="source" position={Position.Bottom} className="!bg-muted-foreground" />
    </div>
  );
}

const nodeTypes = { flow: FlowNode };

const initialNodes: Node[] = [
  { id: "1", type: "flow", position: { x: 260, y: 20 }, data: { kind: "trigger", label: "Interview completed", detail: "Any AI Avatar interview", icon: Zap } },
  { id: "2", type: "flow", position: { x: 260, y: 180 }, data: { kind: "condition", label: "Score ≥ 85", detail: "Overall evaluation score", icon: GitBranch } },
  { id: "3", type: "flow", position: { x: 60, y: 360 }, data: { kind: "action", label: "Auto-shortlist", detail: "Move to Technical Review", icon: UserCheck } },
  { id: "4", type: "flow", position: { x: 320, y: 360 }, data: { kind: "action", label: "Notify recruiter", detail: "Email + Slack", icon: Bell } },
  { id: "5", type: "flow", position: { x: 320, y: 520 }, data: { kind: "action", label: "Send candidate email", detail: "Next-steps template", icon: Send } },
];

const initialEdges: Edge[] = [
  { id: "e1-2", source: "1", target: "2", animated: true },
  { id: "e2-3", source: "2", target: "3", animated: true, label: "true" },
  { id: "e2-4", source: "2", target: "4", animated: true, label: "true" },
  { id: "e4-5", source: "4", target: "5", animated: true },
];

const palette = [
  { kind: "trigger", label: "Trigger", items: ["Interview completed", "Offer accepted", "Score threshold", "Stage changed"], icon: Zap },
  { kind: "condition", label: "Condition", items: ["Score ≥ X", "Integrity < X", "Department is", "Has tag"], icon: GitBranch },
  { kind: "action", label: "Action", items: ["Auto-shortlist", "Auto-reject", "Notify recruiter", "Send email", "Trigger onboarding"], icon: Play },
];

export default function AutomationBuilderPage() {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Breadcrumbs items={[{ label: "Home", href: "/dashboard" }, { label: "Automation", href: "/automation" }, { label: "New workflow" }]} />
        <div className="flex items-center gap-2">
          <Badge variant="muted" className="gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-success" /> All changes saved</Badge>
          <Button variant="ghost" size="sm" asChild><Link href="/automation"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button variant="outline" size="sm"><Play className="h-4 w-4" /> Test run</Button>
          <Button size="sm"><Save className="h-4 w-4" /> Publish</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        {/* Palette */}
        <Card className="p-4 lg:col-span-1">
          <Input defaultValue="Auto-shortlist high scorers" className="mb-4 font-medium" />
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Building blocks</p>
          <div className="space-y-4">
            {palette.map((p) => (
              <div key={p.kind}>
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium capitalize text-muted-foreground">
                  <span className={cn("flex h-5 w-5 items-center justify-center rounded", nodeIconTone[p.kind])}><p.icon className="h-3 w-3" /></span>
                  {p.label}s
                </div>
                <div className="space-y-1.5">
                  {p.items.map((it) => (
                    <div key={it} className={cn("cursor-grab rounded-lg border px-3 py-2 text-sm transition-colors hover:shadow-xs active:cursor-grabbing", nodeTone[p.kind])}>
                      {it}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Canvas */}
        <Card className="relative h-[640px] overflow-hidden lg:col-span-3">
          <ReactFlow
            nodes={initialNodes}
            edges={initialEdges}
            nodeTypes={nodeTypes}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
            <Controls className="!rounded-lg !border !border-border !bg-card !shadow-sm" />
            <MiniMap className="!rounded-lg !border !border-border" pannable zoomable />
          </ReactFlow>
        </Card>
      </div>
    </div>
  );
}
