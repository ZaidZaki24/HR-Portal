"use client";

import { Network, TrendingUp, ArrowUpRight, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Heatmap, BarSeries } from "@/components/charts";
import { skillGaps } from "@/lib/data/analytics";
import { recruiters } from "@/lib/data/recruiters";
import { cn } from "@/lib/utils";

const skillMatrix = [
  [90, 72, 55, 40, 30],
  [65, 85, 60, 45, 35],
  [50, 70, 88, 62, 40],
  [40, 55, 72, 80, 58],
  [30, 45, 60, 70, 92],
];

export default function WorkforcePage() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs items={[{ label: "Home", href: "/dashboard" }, { label: "Analytics", href: "/analytics" }, { label: "Workforce Intelligence" }]} />
        <Button variant="ghost" size="sm" asChild><Link href="/analytics"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
      </div>

      <PageHeader
        title="Workforce & Talent Intelligence"
        description="AI-driven skill gaps, succession planning, and internal mobility across the organization."
        icon={<Network className="h-5 w-5" />}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Organization Skill Heatmap" description="Team proficiency across core competencies">
          <Heatmap
            data={skillMatrix}
            rows={["Platform", "Backend", "Frontend", "Data", "Security"]}
            cols={["Design", "Coding", "Cloud", "ML", "Sec"]}
          />
        </SectionCard>

        <SectionCard title="AI Skill Gap Analysis" description="Demand vs. supply across the talent pool">
          <div className="space-y-4">
            {skillGaps.map((s) => {
              const gap = s.demand - s.supply;
              return (
                <div key={s.skill}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="font-medium">{s.skill}</span>
                    <Badge variant={gap > 30 ? "danger" : gap > 15 ? "warning" : "success"}>Gap {gap}</Badge>
                  </div>
                  <div className="relative h-2 overflow-hidden rounded-full bg-muted">
                    <div className="absolute h-full rounded-full bg-chart-1/40" style={{ width: `${s.demand}%` }} />
                    <div className="absolute h-full rounded-full bg-chart-1" style={{ width: `${s.supply}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Succession Planning" description="Readiness for key leadership roles">
          <div className="space-y-3">
            {[
              { role: "Engineering Director", ready: "Elena Voss", readiness: 92 },
              { role: "Head of Data", ready: "James Okafor", readiness: 74 },
              { role: "VP Talent", ready: "Priya Raman", readiness: 88 },
              { role: "Security Lead", ready: "Open — 2 candidates", readiness: 45 },
            ].map((s) => (
              <div key={s.role} className="flex items-center gap-4 rounded-lg border border-border p-3">
                <div className="flex-1"><p className="text-sm font-medium">{s.role}</p><p className="text-xs text-muted-foreground">Successor: {s.ready}</p></div>
                <div className="w-24"><Progress value={s.readiness} className="h-1.5" /><span className="mt-1 text-xs text-muted-foreground">{s.readiness}% ready</span></div>
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard title="Internal Mobility Recommendations" description="AI-matched internal moves">
          <div className="space-y-2">
            {recruiters.slice(0, 4).map((r, i) => (
              <div key={r.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
                <UserCell name={r.name} subtitle={r.role} avatar={r.avatar} size="sm" />
                <ArrowUpRight className="ml-auto h-4 w-4 text-success" />
                <span className="text-sm text-muted-foreground">{["Senior TA Partner", "Data Lead", "Ops Manager", "TA Manager"][i]}</span>
                <Badge variant="success">{[94, 81, 76, 88][i]}% fit</Badge>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Talent Matrix" description="Performance vs. potential (9-box)">
        <div className="grid grid-cols-3 gap-2">
          {["High potential", "Core growth", "Consistent star", "Emerging", "Solid", "High performer", "New / risk", "Developing", "Specialist"].map((label, i) => (
            <div key={i} className={cn("rounded-lg border p-4 text-center", i === 2 && "border-success/40 bg-success/5", i === 5 && "border-primary/40 bg-primary/5")}>
              <p className="text-sm font-medium">{label}</p>
              <p className="tabular mt-1 text-2xl font-semibold text-muted-foreground">{[8, 14, 6, 11, 22, 9, 3, 12, 5][i]}</p>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
