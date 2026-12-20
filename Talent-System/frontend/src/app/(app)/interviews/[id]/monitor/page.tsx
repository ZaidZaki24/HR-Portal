"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import {
  Radio,
  AlertTriangle,
  Users as UsersIcon,
  MonitorSmartphone,
  Volume2,
  Eye,
  Wifi,
  Camera,
  Mic,
  ShieldAlert,
  Clock,
  ArrowLeft,
  Maximize2,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { ScoreRing } from "@/components/shared/score-ring";
import { Waveform } from "@/components/shared/waveform";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { sessionById, eventsBySession } from "@/lib/data/interviews";
import { candidateById } from "@/lib/data/candidates";
import { initials, cn } from "@/lib/utils";

const sevTone: Record<string, string> = {
  high: "border-danger/30 bg-danger/5",
  medium: "border-warning/30 bg-warning/5",
  low: "border-border bg-muted/40",
};
const sevBadge: Record<string, "danger" | "warning" | "muted"> = { high: "danger", medium: "warning", low: "muted" };

export default function LiveMonitorPage() {
  const { id } = useParams<{ id: string }>();
  const session = sessionById(id);
  if (!session) return notFound();
  const candidate = candidateById(session.candidateId);
  const events = eventsBySession(id);
  const [elapsed, setElapsed] = React.useState(1710); // seconds

  React.useEffect(() => {
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/dashboard" },
            { label: "Interviews", href: "/interviews" },
            { label: "Live Monitor" },
          ]}
        />
        <Button variant="ghost" size="sm" asChild><Link href="/interviews"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Badge variant="danger" className="gap-1.5 px-2.5 py-1"><span className="h-2 w-2 animate-pulse rounded-full bg-current" /> LIVE</Badge>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{session.candidateName}</h1>
            <p className="text-sm text-muted-foreground">{session.jobTitle} · {session.language}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5">
          <Clock className="h-4 w-4 text-muted-foreground" />
          <span className="tabular text-sm font-semibold">{mm}:{ss}</span>
          <span className="text-xs text-muted-foreground">/ {session.duration}:00</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Camera + transcript */}
        <div className="space-y-6 xl:col-span-2">
          <Card className="overflow-hidden">
            <div className="relative aspect-video bg-gradient-to-br from-slate-900 to-slate-800">
              {/* simulated candidate feed */}
              <div className="absolute inset-0 grid-bg opacity-20" />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                <Avatar className="h-24 w-24 border-2 border-white/20">
                  {candidate?.avatar && <AvatarImage src={candidate.avatar} alt={session.candidateName} />}
                  <AvatarFallback className="bg-slate-700 text-2xl text-white">{initials(session.candidateName)}</AvatarFallback>
                </Avatar>
                <p className="text-sm text-white/70">Candidate camera feed</p>
              </div>
              <div className="absolute left-3 top-3 flex items-center gap-2">
                <Badge variant="danger" className="gap-1"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> REC</Badge>
                <Badge variant="muted" className="bg-black/40 text-white">1080p · 30fps</Badge>
              </div>
              <div className="absolute bottom-3 right-3">
                <Button size="icon-sm" variant="secondary" className="bg-black/40 text-white hover:bg-black/60"><Maximize2 className="h-4 w-4" /></Button>
              </div>
              {/* face bounding box */}
              <div className="absolute left-1/2 top-1/2 h-40 w-32 -translate-x-1/2 -translate-y-[60%] rounded-lg border-2 border-success/70" />
            </div>
            <div className="flex items-center justify-between border-t border-border p-4">
              <div className="flex items-center gap-4">
                <DeviceStat icon={Camera} label="Camera" ok />
                <DeviceStat icon={Mic} label="Mic" ok />
                <DeviceStat icon={Wifi} label="Network" ok />
                <DeviceStat icon={MonitorSmartphone} label="Single screen" ok />
              </div>
              <div className="h-8 w-32"><Waveform bars={28} color="bg-success" /></div>
            </div>
          </Card>

          <SectionCard title="Live Transcript" actions={<Badge variant="muted">Auto-transcribing</Badge>} noPadding>
            <div className="max-h-72 space-y-4 overflow-y-auto p-5">
              {[
                { who: "AI Avatar", text: "Can you walk me through how you'd design a rate limiter for a distributed API gateway?", ai: true, t: "27:40" },
                { who: session.candidateName, text: "Sure. I'd start with a token bucket algorithm per client, stored in a shared store like Redis to keep counters consistent across nodes…", ai: false, t: "27:58" },
                { who: "AI Avatar", text: "Good. How would you handle Redis becoming a bottleneck at very high throughput?", ai: true, t: "28:44" },
                { who: session.candidateName, text: "I'd shard by client key and add a local in-memory cache with a short TTL as a first line, falling back to Redis…", ai: false, t: "28:58" },
              ].map((m, i) => (
                <div key={i} className="flex gap-3">
                  <div className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold", m.ai ? "bg-secondary/15 text-secondary" : "bg-primary/10 text-primary")}>
                    {m.ai ? "AI" : initials(session.candidateName)}
                  </div>
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{m.who} <span className="ml-1 tabular font-normal">{m.t}</span></p>
                    <p className="text-sm">{m.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        {/* Integrity rail */}
        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <ScoreRing value={session.integrityScore ?? 82} size={88} strokeWidth={8} label="integrity" />
              <div>
                <p className="text-sm font-semibold">Confidence Score</p>
                <p className="text-sm text-muted-foreground">Identity match: <span className="font-medium text-success">98%</span></p>
                <p className="mt-1 text-xs text-muted-foreground">{events.filter((e) => !e.resolved).length} active flags this session</p>
              </div>
            </div>
          </Card>

          <SectionCard title="Live Integrity Signals">
            <div className="grid grid-cols-2 gap-3">
              <SignalTile icon={UsersIcon} label="Faces in frame" value="1" ok />
              <SignalTile icon={Eye} label="Gaze on-screen" value="94%" ok />
              <SignalTile icon={Volume2} label="Voices detected" value="2" warn />
              <SignalTile icon={MonitorSmartphone} label="Window focus" value="OK" ok />
            </div>
          </SectionCard>

          <SectionCard title="Alert Feed" actions={<Badge variant="danger">{events.filter((e) => e.severity === "high").length} high</Badge>} noPadding>
            <div className="max-h-80 space-y-2 overflow-y-auto p-3">
              {events.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">No alerts — clean session.</p>}
              {events.map((e) => (
                <div key={e.id} className={cn("rounded-lg border p-3", sevTone[e.severity])}>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      {e.severity === "high" ? <ShieldAlert className="h-4 w-4 text-danger" /> : <AlertTriangle className="h-4 w-4 text-[hsl(var(--warning))]" />}
                      {e.type}
                    </span>
                    <Badge variant={sevBadge[e.severity]} className="tabular">{e.timestamp}</Badge>
                  </div>
                  <p className="mt-1 pl-5.5 text-xs text-muted-foreground">{e.description}</p>
                </div>
              ))}
            </div>
          </SectionCard>

          <Button variant="outline" className="w-full" asChild>
            <Link href={`/integrity/${session.id}`}><Radio className="h-4 w-4" /> Open full integrity report</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function DeviceStat({ icon: Icon, label, ok }: { icon: any; label: string; ok?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Icon className={cn("h-4 w-4", ok ? "text-success" : "text-danger")} /> {label}
    </span>
  );
}

function SignalTile({ icon: Icon, label, value, ok, warn }: { icon: any; label: string; value: string; ok?: boolean; warn?: boolean }) {
  return (
    <div className={cn("rounded-lg border p-3", warn ? "border-warning/30 bg-warning/5" : "border-border")}>
      <div className="flex items-center justify-between">
        <Icon className={cn("h-4 w-4", warn ? "text-[hsl(var(--warning))]" : ok ? "text-success" : "text-muted-foreground")} />
        <span className={cn("tabular text-lg font-semibold", warn && "text-[hsl(var(--warning))]")}>{value}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
