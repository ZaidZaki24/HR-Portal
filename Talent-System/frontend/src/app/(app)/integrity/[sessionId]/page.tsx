"use client";

import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import {
  ArrowLeft,
  Download,
  Fingerprint,
  MonitorSmartphone,
  Eye,
  Users as UsersIcon,
  ShieldCheck,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { ScoreRing } from "@/components/shared/score-ring";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { sessionById, eventsBySession } from "@/lib/data/interviews";
import { cn } from "@/lib/utils";

const sevBadge: Record<string, "danger" | "warning" | "muted"> = { high: "danger", medium: "warning", low: "muted" };

export default function IntegrityReportPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const session = sessionById(sessionId);
  if (!session) return notFound();
  const events = eventsBySession(sessionId);

  const checks = [
    { label: "Government ID", status: "Verified", ok: true },
    { label: "Face verification", status: "Match 98%", ok: true },
    { label: "Email OTP", status: "Verified", ok: true },
    { label: "Phone OTP", status: "Verified", ok: true },
    { label: "Liveness detection", status: "Passed", ok: true },
    { label: "Continuous face-match", status: "1 dip to 71%", ok: false },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs items={[{ label: "Home", href: "/dashboard" }, { label: "Integrity Center", href: "/integrity" }, { label: session.candidateName }]} />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild><Link href="/integrity"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button variant="outline" size="sm"><Download className="h-4 w-4" /> Export report</Button>
        </div>
      </div>

      <Card className="p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <UserCell name={session.candidateName} subtitle={`${session.jobTitle} · ${session.language}`} avatar="" size="lg" />
          </div>
          <div className="flex items-center gap-6">
            <ScoreRing value={session.integrityScore ?? 82} size={92} strokeWidth={8} label="integrity" />
            <div className="space-y-1">
              <Badge variant={(session.integrityScore ?? 0) >= 90 ? "success" : "warning"}>
                {(session.integrityScore ?? 0) >= 90 ? "Clean session" : "Review recommended"}
              </Badge>
              <p className="text-sm text-muted-foreground">{events.length} events · {events.filter((e) => e.severity === "high").length} high severity</p>
              <p className="text-xs text-muted-foreground">Session {session.id} · {session.duration} min</p>
            </div>
          </div>
        </div>
      </Card>

      <Tabs defaultValue="identity">
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="identity">Identity</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="events">Flagged Events</TabsTrigger>
          <TabsTrigger value="behavior">Behavior</TabsTrigger>
          <TabsTrigger value="environment">Environment</TabsTrigger>
          <TabsTrigger value="device">Device</TabsTrigger>
        </TabsList>

        <TabsContent value="identity">
          <SectionCard title="Identity Verification">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {checks.map((c) => (
                <div key={c.label} className={cn("flex items-center gap-3 rounded-lg border p-3", c.ok ? "border-border" : "border-warning/40 bg-warning/5")}>
                  <div className={cn("flex h-9 w-9 items-center justify-center rounded-lg", c.ok ? "bg-success/10 text-success" : "bg-warning/10 text-[hsl(var(--warning))]")}>
                    {c.ok ? <CheckCircle2 className="h-5 w-5" /> : <Fingerprint className="h-5 w-5" />}
                  </div>
                  <div><p className="text-sm font-medium">{c.label}</p><p className="text-xs text-muted-foreground">{c.status}</p></div>
                </div>
              ))}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="timeline">
          <SectionCard title="Event Timeline" noPadding>
            <div className="relative space-y-0 p-6">
              <div className="absolute bottom-6 left-[27px] top-6 w-px bg-border" />
              {events.map((e) => (
                <div key={e.id} className="relative flex gap-4 pb-6 last:pb-0">
                  <div className={cn("z-10 flex h-4 w-4 shrink-0 translate-y-1 items-center justify-center rounded-full ring-4 ring-background", e.severity === "high" ? "bg-danger" : e.severity === "medium" ? "bg-warning" : "bg-muted-foreground")} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="tabular text-xs font-medium text-muted-foreground"><Clock className="mr-1 inline h-3 w-3" />{e.timestamp}</span>
                      <span className="text-sm font-medium">{e.type}</span>
                      <Badge variant={sevBadge[e.severity]} className="capitalize">{e.severity}</Badge>
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{e.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="events">
          <SectionCard title="All Flagged Events" noPadding>
            <div className="divide-y divide-border">
              {events.map((e) => (
                <div key={e.id} className="flex items-center gap-4 px-5 py-4">
                  <Badge variant={sevBadge[e.severity]} className="tabular">{e.timestamp}</Badge>
                  <div className="flex-1"><p className="text-sm font-medium">{e.type}</p><p className="text-xs text-muted-foreground">{e.description}</p></div>
                  <Badge variant="outline" className="capitalize">{e.category}</Badge>
                  {e.resolved ? <Badge variant="success">Resolved</Badge> : <Button size="sm" variant="outline">Mark reviewed</Button>}
                </div>
              ))}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="behavior"><AnalysisPanel icon={Eye} title="Behavioral Signals" items={[["Off-screen gaze", "94% on-screen — within normal range"], ["Response timing", "1 unusually long pause (48s)"], ["Communication consistency", "Consistent style across answers"]]} /></TabsContent>
        <TabsContent value="environment"><AnalysisPanel icon={UsersIcon} title="Environment Analysis" items={[["Faces in frame", "Mostly 1 — one multi-face event"], ["Background noise", "2 voices detected briefly"], ["Lighting quality", "Good throughout"]]} /></TabsContent>
        <TabsContent value="device"><AnalysisPanel icon={MonitorSmartphone} title="Device Analysis" items={[["Virtual camera", "None detected"], ["Multiple sessions", "None detected"], ["Screen sharing", "None detected"], ["Full-screen", "Maintained 96% of session"]]} /></TabsContent>
      </Tabs>

      <SectionCard title="Recruiter Review Notes" actions={<ShieldCheck className="h-4 w-4 text-muted-foreground" />}>
        <Textarea placeholder="Add your review notes for this session… These are attached to the hiring decision record." className="min-h-[100px]" />
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline">Flag for escalation</Button>
          <Button>Save & mark reviewed</Button>
        </div>
      </SectionCard>
    </div>
  );
}

function AnalysisPanel({ icon: Icon, title, items }: { icon: any; title: string; items: [string, string][] }) {
  return (
    <SectionCard title={title}>
      <div className="space-y-3">
        {items.map(([k, v]) => (
          <div key={k} className="flex items-start gap-3 rounded-lg border border-border p-3">
            <Icon className="mt-0.5 h-4 w-4 text-muted-foreground" />
            <div><p className="text-sm font-medium">{k}</p><p className="text-xs text-muted-foreground">{v}</p></div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}
