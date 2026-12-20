"use client";

/**
 * Automation: the workflows that run on their own. In Nucleus these are the
 * assistants (screening, shortlisting, interview scoring, posting, Culture
 * Quotient…), so this page lists the real ones with real run counts. (It used
 * to show made-up workflows whose "Edit" link led to a missing page.)
 */
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Workflow, Zap, Play, Pause, AlertTriangle, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { LoadProblem } from "@/components/shared/load-problem";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { agentsApi } from "@/lib/api";
import type { Agent } from "@/lib/agents";
import { cn } from "@/lib/utils";

function every(seconds?: number) {
  const s = Number(seconds || 0);
  if (!s) return "Starts when it receives work";
  if (s < 90) return `Runs every ${s} seconds`;
  const m = Math.round(s / 60);
  return m < 90 ? `Runs every ${m} minute${m === 1 ? "" : "s"}` : `Runs every ${Math.round(m / 60)} hours`;
}

function when(iso?: string | null) {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export default function AutomationPage() {
  const qc = useQueryClient();
  // Same key and shape as Agent Monitoring ({ agents: [...] }), which shares
  // this cache. (Reading it as a bare list crashed the page.)
  const q = useQuery({
    queryKey: ["agents"],
    queryFn: async () => (await agentsApi.list()) as { agents: Agent[] },
    refetchInterval: 30_000,
  });
  const run = useMutation({
    mutationFn: (a: Agent) => agentsApi.runNow(a.agent_id),
    onSuccess: (_d, a) => { toast.success(`${a.name} ran`); qc.invalidateQueries({ queryKey: ["agents"] }); },
    onError: (_e, a) => toast.error(`${a.name} couldn't run. Try again, or tell IT support.`),
  });
  const toggle = useMutation({
    mutationFn: (a: Agent) => agentsApi.toggle(a.agent_id, !a.enabled),
    onSuccess: (_d, a) => { toast.success(`${a.name} switched ${a.enabled ? "off" : "on"}`); qc.invalidateQueries({ queryKey: ["agents"] }); },
    onError: () => toast.error("That didn't save. Try again."),
  });
  const raw: unknown = q.data;
  const agents: Agent[] = Array.isArray(raw) ? raw : Array.isArray((raw as any)?.agents) ? (raw as any).agents : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Automation"
        description="The workflows that run on their own: each assistant, what starts it, and how often it has run."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Automation" }]}
        icon={<Workflow className="h-5 w-5" />}
        actions={<Button variant="outline" asChild><Link href="/agents">Agent Monitoring</Link></Button>}
      />

      {q.isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-40" />)}</div>
      ) : q.error ? (
        <LoadProblem error={q.error} what="automation list" onRetry={() => q.refetch()} back={{ href: "/dashboard", label: "Back to the dashboard" }} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Switched on" value={agents.filter((a) => a.enabled).length} icon={Zap} />
            <StatCard label="Total runs" value={agents.reduce((s, a) => s + Number(a.metrics?.total_runs || 0), 0)} icon={Play} hint="all time" />
            <StatCard label="Switched off" value={agents.filter((a) => !a.enabled).length} icon={Pause} />
            <StatCard label="Last run failed" value={agents.filter((a) => a.status === "ERROR").length} icon={AlertTriangle} />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {agents.map((a) => (
              <Card key={a.agent_id} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className={cn("flex h-10 w-10 items-center justify-center rounded-lg", a.enabled ? "bg-success/10 text-success" : "bg-muted text-muted-foreground")}>
                    <Zap className="h-5 w-5" aria-hidden />
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${a.name}`}><MoreHorizontal className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem asChild><Link href={`/agents/${a.agent_id}`}>Settings and run history</Link></DropdownMenuItem>
                      {a.enabled && <DropdownMenuItem onSelect={() => run.mutate(a)}>Run now</DropdownMenuItem>}
                      <DropdownMenuItem onSelect={() => toggle.mutate(a)} variant={a.enabled ? "danger" : "default"}>
                        {a.enabled ? "Switch off" : "Switch on"}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <h3 className="mt-3 font-semibold">{a.name}</h3>
                <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{a.description}</p>
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Zap className="h-3 w-3" aria-hidden /> {every(a.config?.interval_seconds)}</p>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  <span><b className="tabular text-foreground">{Number(a.metrics?.total_runs || 0)}</b> runs · last {when(a.last_run_at)}</span>
                  <Badge variant={!a.enabled ? "muted" : a.status === "ERROR" ? "warning" : "success"}>
                    {!a.enabled ? "Off" : a.status === "ERROR" ? "Last run failed" : a.status === "RUNNING" ? "Running" : "On"}
                  </Badge>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
