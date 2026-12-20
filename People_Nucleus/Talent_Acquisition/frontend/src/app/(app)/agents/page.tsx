"use client";

import * as React from "react";
import Link from "next/link";
import {
  Radar,
  Play,
  Users,
  Send,
  ListChecks,
  Activity,
  ChevronRight,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { ActivityFeed } from "@/components/shared/agent-activity-feed";
import { agentsApi } from "@/lib/api";
import { type Agent, type AgentActivity, statusTone, relativeTime, statList } from "@/lib/agents";
import { cn } from "@/lib/utils";

export default function AgentsPage() {
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ["agents"],
    queryFn: async () => (await agentsApi.list()) as { agents: Agent[] },
    refetchInterval: 5000, // live-ish: reflect runtime ticks without a manual refresh
  });
  const { data: feed } = useQuery({
    queryKey: ["agents-activity"],
    queryFn: async () => (await agentsApi.activity(40)) as { activity: AgentActivity[] },
    refetchInterval: 5000,
  });

  const agents = data?.agents ?? [];

  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      agentsApi.toggle(id, enabled),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["agents"] });
      toast.success(v.enabled ? "Agent resumed" : "Agent paused");
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  const runNow = useMutation({
    mutationFn: (id: string) => agentsApi.runNow(id),
    onSuccess: (r: any) => {
      const s = r?.summary ?? {};
      qc.invalidateQueries({ queryKey: ["agents"] });
      qc.invalidateQueries({ queryKey: ["agents-activity"] });
      toast.success(
        `Tick complete — ${s.actions ?? 0} action(s): ` +
          `${s.candidates_screened ?? 0} screened, ${s.advanced ?? 0} advanced, ` +
          `${s.ranked_jobs ?? 0} re-ranked`,
      );
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  const sum = (k: keyof Agent["metrics"]) =>
    agents.reduce((s, a) => s + (Number(a.metrics?.[k]) || 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agent Monitoring"
        description="Autonomous AI agents that run continuously — screening, scoring, ranking and moving candidates through your pipeline. Watch what each one does, in real time."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Agent Monitoring" }]}
        icon={<Radar className="h-5 w-5" />}
      />

      <div className="grid auto-rows-fr grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Active Agents"
          value={agents.filter((a) => a.enabled).length}
          icon={Activity}
          hint={`${agents.length} total`}
          tone="#1E9E64"
          explain="How many AI agents are currently switched on and running their work loop, out of the total configured."
        />
        <StatCard label="Candidates Screened" value={sum("candidates_screened")} icon={Users} hint="all time" tone="#B5195A"
          explain="Total résumés the screening agents have read and scored against job requirements, across all time." />
        <StatCard label="Interviews Evaluated" value={sum("interviews_evaluated")} icon={Send} hint="AI + Teams" tone="#7E3C9E"
          explain="Completed interviews the agents have scored — both AI interviews and Microsoft Teams sessions." />
        <StatCard label="Total Actions" value={sum("total_actions")} icon={ListChecks} hint="across all agents" tone="#2F78C4"
          explain="Every discrete action the agents have taken — screening, advancing, ranking, posting and more — summed across all agents." />
      </div>

      {error && (
        <Card className="border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          Couldn&apos;t load agents: {String((error as any).message || error)}
        </Card>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => <Skeleton key={i} className="h-56 w-full rounded-xl" />)}
        </div>
      ) : agents.length === 0 ? (
        <EmptyState
          icon={Radar}
          title="No agents yet"
          description="Agents will appear here the first time the backend seeds them."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {agents.map((a) => (
            <AgentCard
              key={a.agent_id}
              agent={a}
              onToggle={(enabled) => toggle.mutate({ id: a.agent_id, enabled })}
              onRun={() => runNow.mutate(a.agent_id)}
              running={runNow.isPending && runNow.variables === a.agent_id}
            />
          ))}
        </div>
      )}

      {/* Global live activity across all agents */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
            </span>
            <h3 className="text-sm font-semibold">Live activity</h3>
          </div>
          <span className="text-xs text-muted-foreground">auto-refreshing</span>
        </div>
        <ActivityFeed items={feed?.activity ?? []} emptyHint="Run an agent to see its actions stream in here." />
      </Card>
    </div>
  );
}

function AgentCard({
  agent,
  onToggle,
  onRun,
  running,
}: {
  agent: Agent;
  onToggle: (enabled: boolean) => void;
  onRun: () => void;
  running: boolean;
}) {
  const m = agent.metrics || ({} as Agent["metrics"]);
  const stats: Array<[string, number]> = statList(agent.kind).map(
    (s) => [s.label, Number(m[s.key] ?? 0)] as [string, number],
  );
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
              agent.status === "RUNNING"
                ? "bg-warning/10 text-[hsl(var(--warning))]"
                : agent.enabled
                  ? "bg-success/10 text-success"
                  : "bg-muted text-muted-foreground",
            )}
          >
            <Radar className={cn("h-5 w-5", agent.status === "RUNNING" && "animate-pulse")} />
          </div>
          <div>
            <Link href={`/agents/${agent.agent_id}`} className="font-semibold hover:underline">
              {agent.name}
            </Link>
            <div className="mt-1 flex items-center gap-2">
              <Badge variant={statusTone[agent.status]} className="capitalize">
                {agent.status === "RUNNING" && (
                  <span className="mr-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                )}
                {agent.status.toLowerCase()}
              </Badge>
              <span className="text-xs text-muted-foreground">
                ran {relativeTime(agent.last_run_at)}
              </span>
            </div>
          </div>
        </div>
        <Switch checked={agent.enabled} onCheckedChange={onToggle} aria-label="Enable agent" />
      </div>

      <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{agent.description}</p>

      <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/30 p-3">
        {stats.map(([label, val]) => (
          <div key={label}>
            <div className="tabular text-lg font-semibold">{val ?? 0}</div>
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
        <span className="text-xs text-muted-foreground">
          {m.total_runs ?? 0} runs · avg {Math.round(m.avg_tick_ms ?? 0)}ms
          {m.errors ? ` · ${m.errors} error(s)` : ""}
        </span>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={onRun} disabled={running}>
            <Play className="h-3.5 w-3.5" /> {running ? "Running…" : "Run now"}
          </Button>
          <Button size="sm" variant="ghost" asChild>
            <Link href={`/agents/${agent.agent_id}`}>
              Details <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </div>
    </Card>
  );
}
