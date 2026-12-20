"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Radar,
  Play,
  ArrowLeft,
  Users,
  Send,
  ArrowUpRight,
  ShieldAlert,
  Trophy,
  Clock,
  AlertTriangle,
  Save,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { agentsApi } from "@/lib/api";
import { type Agent, type AgentActivity, statusTone, relativeTime } from "@/lib/agents";
import { ActivityFeed } from "@/components/shared/agent-activity-feed";
import { TeamsPanel } from "@/components/shared/teams-panel";
import { cn } from "@/lib/utils";

export default function AgentDetailPage() {
  const params = useParams();
  const id = String(params.id);
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ["agent", id],
    queryFn: async () =>
      (await agentsApi.get(id)) as { agent: Agent; activity: AgentActivity[] },
    refetchInterval: 4000,
  });

  const agent = data?.agent;
  const activity = data?.activity ?? [];

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => agentsApi.toggle(id, enabled),
    onSuccess: (_r, enabled) => {
      qc.invalidateQueries({ queryKey: ["agent", id] });
      toast.success(enabled ? "Agent resumed" : "Agent paused");
    },
  });
  const runNow = useMutation({
    mutationFn: () => agentsApi.runNow(id),
    onSuccess: (r: any) => {
      const s = r?.summary ?? {};
      qc.invalidateQueries({ queryKey: ["agent", id] });
      toast.success(`Tick complete — ${s.actions ?? 0} action(s) taken`);
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (error || !agent) {
    return (
      <Card className="border-danger/30 bg-danger/5 p-6 text-sm text-danger">
        Couldn&apos;t load this agent: {String((error as any)?.message || "not found")}.{" "}
        <Link href="/agents" className="underline">Back to Agent Monitoring</Link>
      </Card>
    );
  }

  const m = agent.metrics;
  const tiles =
    agent.kind === "interview"
      ? [
          { label: "Identities verified", value: m.verifications, icon: ShieldAlert },
          { label: "AI interviews evaluated", value: m.interviews_evaluated, icon: Trophy },
          { label: "Teams reports attached", value: m.teams_reports, icon: Send },
          { label: "Teams interviews scored", value: m.teams_evaluated, icon: ArrowUpRight },
          { label: "Notifications sent", value: m.notifications_sent, icon: Users },
          { label: "Total runs", value: m.total_runs, icon: Clock },
        ]
      : [
          { label: "Candidates screened", value: m.candidates_screened, icon: Users },
          { label: "Advanced to interview", value: m.advanced, icon: ArrowUpRight },
          { label: "Interview invites", value: m.invites_sent, icon: Send },
          { label: "Flagged for review", value: m.flagged_review, icon: ShieldAlert },
          { label: "Auto-rejected", value: m.rejected, icon: AlertTriangle },
          { label: "Notifications sent", value: m.notifications_sent, icon: Trophy },
        ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={agent.name}
        description={agent.description}
        breadcrumbs={[
          { label: "Home", href: "/dashboard" },
          { label: "Agent Monitoring", href: "/agents" },
          { label: agent.name },
        ]}
        icon={<Radar className="h-5 w-5" />}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" asChild>
              <Link href="/agents"><ArrowLeft className="h-4 w-4" /> Back</Link>
            </Button>
            <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5">
              <span className="text-xs text-muted-foreground">{agent.enabled ? "Enabled" : "Paused"}</span>
              <Switch checked={agent.enabled} onCheckedChange={(v) => toggle.mutate(v)} />
            </div>
            <Button onClick={() => runNow.mutate()} disabled={runNow.isPending}>
              <Play className="h-4 w-4" /> {runNow.isPending ? "Running…" : "Run now"}
            </Button>
          </div>
        }
      />

      {/* status strip */}
      <Card className="flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
        <div>
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Status</div>
          <Badge variant={statusTone[agent.status]} className="mt-1 capitalize">
            {agent.status === "RUNNING" && (
              <span className="mr-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
            )}
            {agent.status.toLowerCase()}
          </Badge>
        </div>
        <Meta label="Last run" value={relativeTime(agent.last_run_at)} />
        <Meta label="Heartbeat" value={relativeTime(agent.last_heartbeat_at)} />
        <Meta label="Total runs" value={String(m.total_runs ?? 0)} />
        <Meta label="Avg tick" value={`${Math.round(m.avg_tick_ms ?? 0)} ms`} icon={Clock} />
        <Meta label="Errors" value={String(m.errors ?? 0)} tone={m.errors ? "danger" : undefined} />
      </Card>

      {m.last_error && (
        <Card className="border-danger/30 bg-danger/5 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium text-danger">
            <AlertTriangle className="h-4 w-4" /> Last error
          </div>
          <p className="mt-1 font-mono text-xs text-danger/90">{m.last_error}</p>
        </Card>
      )}

      {/* metric tiles */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        {tiles.map((t) => (
          <Card key={t.label} className="p-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <t.icon className="h-4 w-4" />
            </div>
            <div className="tabular mt-3 text-2xl font-semibold">{t.value ?? 0}</div>
            <div className="text-xs text-muted-foreground">{t.label}</div>
          </Card>
        ))}
      </div>

      {/* Teams companion — only for the Interview Agent */}
      {agent.kind === "interview" && <TeamsPanel />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* activity feed */}
        <Card className="overflow-hidden lg:col-span-2">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
              </span>
              <h3 className="text-sm font-semibold">Activity log</h3>
            </div>
            <span className="text-xs text-muted-foreground">last {activity.length}</span>
          </div>
          <div className="max-h-[560px] overflow-y-auto">
            <ActivityFeed items={activity} emptyHint="No actions yet. Hit “Run now” to trigger a tick." />
          </div>
        </Card>

        {/* config */}
        <ConfigPanel agent={agent} />
      </div>
    </div>
  );
}

function Meta({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: "danger";
}) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-1 flex items-center gap-1.5 text-sm font-medium", tone === "danger" && "text-danger")}>
        {Icon && <Icon className="h-3.5 w-3.5 text-muted-foreground" />}
        {value}
      </div>
    </div>
  );
}

function ConfigPanel({ agent }: { agent: Agent }) {
  const qc = useQueryClient();
  const c = agent.config || {};
  const [form, setForm] = React.useState({
    interval_seconds: c.interval_seconds ?? 60,
    pass_threshold: c.pass_threshold ?? 70,
    review_floor: c.review_floor ?? 45,
    batch_size: c.batch_size ?? 5,
    auto_invite: c.auto_invite ?? true,
  });

  const save = useMutation({
    mutationFn: () => agentsApi.configure(agent.agent_id, form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["agent", agent.agent_id] });
      toast.success("Configuration saved");
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  const num = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: Number(e.target.value) }));

  const isScreening = agent.kind === "screening_ranking";

  return (
    <Card className="p-5">
      <h3 className="text-sm font-semibold">Configuration</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Tune how the agent decides. Changes apply on its next tick.
      </p>
      <div className="mt-4 space-y-4">
        <Field label="Run interval (seconds)" hint="How often the runtime ticks this agent">
          <Input type="number" min={10} value={form.interval_seconds} onChange={num("interval_seconds")} />
        </Field>
        <Field label="Batch size" hint="Max records processed per tick">
          <Input type="number" min={1} max={50} value={form.batch_size} onChange={num("batch_size")} />
        </Field>
        {isScreening && (
          <>
            <Field label="Pass threshold" hint="Fit ≥ this → advance to AI interview + invite">
              <Input type="number" min={0} max={100} value={form.pass_threshold} onChange={num("pass_threshold")} />
            </Field>
            <Field label="Review floor" hint="Fit ≥ this (but below pass) → flag for a recruiter">
              <Input type="number" min={0} max={100} value={form.review_floor} onChange={num("review_floor")} />
            </Field>
            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <div>
                <Label className="text-sm">Auto-send invites</Label>
                <p className="text-xs text-muted-foreground">Email the interview link on pass</p>
              </div>
              <Switch
                checked={form.auto_invite}
                onCheckedChange={(v) => setForm((f) => ({ ...f, auto_invite: v }))}
              />
            </div>
          </>
        )}
      </div>
      <Button className="mt-4 w-full" onClick={() => save.mutate()} disabled={save.isPending}>
        <Save className="h-4 w-4" /> {save.isPending ? "Saving…" : "Save configuration"}
      </Button>
    </Card>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
