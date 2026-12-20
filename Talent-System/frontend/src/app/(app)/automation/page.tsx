"use client";

import Link from "next/link";
import { Workflow, Plus, Zap, Play, Pause, MoreHorizontal, GitBranch } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { automations } from "@/lib/data/analytics";
import { cn } from "@/lib/utils";

const statusTone: Record<string, "success" | "warning" | "muted"> = { active: "success", paused: "warning", draft: "muted" };

export default function AutomationPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Automation"
        description="Rule-based workflows that move candidates through your pipeline automatically."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Automation" }]}
        icon={<Workflow className="h-5 w-5" />}
        actions={<Button asChild><Link href="/automation/new"><Plus className="h-4 w-4" /> New automation</Link></Button>}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Active Workflows" value={automations.filter((a) => a.status === "active").length} icon={Zap} hint="running" />
        <StatCard label="Total Runs" value={automations.reduce((s, a) => s + a.runs, 0)} icon={Play} hint="all time" />
        <StatCard label="Paused" value={automations.filter((a) => a.status === "paused").length} icon={Pause} hint="disabled" />
        <StatCard label="Drafts" value={automations.filter((a) => a.status === "draft").length} icon={GitBranch} hint="unpublished" />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {automations.map((a) => (
          <Card key={a.id} className="group p-5 transition-shadow hover:shadow-md">
            <div className="flex items-start justify-between">
              <div className={cn("flex h-10 w-10 items-center justify-center rounded-lg", a.status === "active" ? "bg-success/10 text-success" : "bg-muted text-muted-foreground")}>
                <Zap className="h-5 w-5" />
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild><Link href={`/automation/${a.id}`}>Edit workflow</Link></DropdownMenuItem>
                  <DropdownMenuItem>Duplicate</DropdownMenuItem>
                  <DropdownMenuItem>Run history</DropdownMenuItem>
                  <DropdownMenuItem variant="danger">Delete</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <h3 className="mt-3 font-semibold">{a.name}</h3>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Zap className="h-3 w-3" /> When: {a.trigger}</p>
            <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span><b className="tabular text-foreground">{a.runs}</b> runs</span>
                <span><b className="text-foreground">{a.actions}</b> actions</span>
                <span>· {a.lastRun}</span>
              </div>
              <Badge variant={statusTone[a.status]} className="capitalize">{a.status}</Badge>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
