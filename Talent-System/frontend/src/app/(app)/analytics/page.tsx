"use client";

import * as React from "react";
import Link from "next/link";
import { BarChart3, Download, Calendar, Network, Scale, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AreaTrend, LineTrend, BarSeries, HiringFunnel } from "@/components/charts";
import {
  kpis,
  hiringFunnel,
  candidateTrends,
  timeToHireSeries,
  offerAcceptanceSeries,
  sourceEffectiveness,
  departmentPerformance,
  topRecruiters,
} from "@/lib/data/analytics";
import { UserCell } from "@/components/shared/user-cell";

export default function AnalyticsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Outcome analytics and talent intelligence across your entire hiring operation."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Analytics" }]}
        icon={<BarChart3 className="h-5 w-5" />}
        actions={
          <>
            <Select defaultValue="90d">
              <SelectTrigger className="w-[130px]"><Calendar className="h-4 w-4" /><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="90d">Last 90 days</SelectItem>
                <SelectItem value="12m">Last 12 months</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline"><Download className="h-4 w-4" /> Export</Button>
          </>
        }
      />

      <Tabs defaultValue="overview">
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="funnel">Funnel</TabsTrigger>
          <TabsTrigger value="recruiters">Recruiters</TabsTrigger>
          <TabsTrigger value="quality">Quality of Hire</TabsTrigger>
          <TabsTrigger value="bias">Bias Monitoring</TabsTrigger>
          <TabsTrigger value="sources">Sources</TabsTrigger>
        </TabsList>

        {/* Overview */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Time to Hire" value={`${kpis.timeToHire}d`} delta={kpis.timeToHireDelta} invertDelta />
            <StatCard label="Offer Acceptance" value={`${kpis.offerAcceptance}%`} delta={kpis.offerAcceptanceDelta} />
            <StatCard label="Quality of Hire" value={kpis.qualityOfHire} delta={kpis.qualityOfHireDelta} />
            <StatCard label="Cost per Hire" value="$3.2k" delta={-8.4} invertDelta />
          </div>
          <SectionCard title="Candidate Pipeline" description="Applied vs interviewed vs hired">
            <AreaTrend data={candidateTrends} series={[{ key: "applied", color: "chart-1" }, { key: "interviewed", color: "chart-3" }, { key: "hired", color: "chart-8" }]} height={300} />
          </SectionCard>
          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Time to Hire" description="Days, trending down"><LineTrend data={timeToHireSeries} dataKey="days" color="chart-3" height={220} /></SectionCard>
            <SectionCard title="Offer Acceptance Rate" description="Percent, trending up"><LineTrend data={offerAcceptanceSeries} dataKey="rate" color="chart-1" height={220} /></SectionCard>
          </div>
        </TabsContent>

        {/* Funnel */}
        <TabsContent value="funnel" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Hiring Funnel" description="Conversion across stages"><HiringFunnel data={hiringFunnel} /></SectionCard>
            <SectionCard title="Drop-off Analysis" description="Where candidates exit">
              <div className="space-y-4">
                {[["Resume Screening", 52], ["AI Interview", 48], ["Technical Review", 55], ["HR Interview", 50], ["Offer", 21]].map(([stage, drop]) => (
                  <div key={stage as string}>
                    <div className="mb-1 flex justify-between text-sm"><span>{stage}</span><span className="tabular font-medium text-danger">-{drop}%</span></div>
                    <Progress value={100 - (drop as number)} className="h-2" indicatorClassName="bg-danger" />
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>
        </TabsContent>

        {/* Recruiters */}
        <TabsContent value="recruiters" className="space-y-6">
          <SectionCard title="Recruiter Productivity" noPadding>
            <div className="divide-y divide-border">
              {topRecruiters.map((r, i) => (
                <div key={r.id} className="flex items-center gap-4 px-5 py-4">
                  <span className="tabular w-5 text-sm font-bold text-muted-foreground">{i + 1}</span>
                  <UserCell name={r.name} subtitle={`${r.interviews} interviews`} avatar={r.avatar} />
                  <div className="ml-auto flex items-center gap-6">
                    <div className="text-right"><p className="tabular text-sm font-semibold">{r.hires}</p><p className="text-xs text-muted-foreground">hires</p></div>
                    <div className="hidden text-right sm:block"><p className="tabular text-sm font-semibold">{r.acceptance}%</p><p className="text-xs text-muted-foreground">acceptance</p></div>
                    <div className="hidden w-28 md:block"><Progress value={r.acceptance} className="h-1.5" /></div>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
          <SectionCard title="Department Performance">
            <BarSeries data={departmentPerformance} xKey="dept" height={280} bars={[{ key: "hired", color: "chart-1", label: "Hired" }, { key: "open", color: "chart-4", label: "Open" }]} />
          </SectionCard>
        </TabsContent>

        {/* Quality of hire */}
        <TabsContent value="quality" className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Quality of Hire" value={88} delta={5.1} />
            <StatCard label="90-day Retention" value="96%" delta={2.1} />
            <StatCard label="Ramp Time" value="34d" delta={-11} invertDelta />
            <StatCard label="Manager Satisfaction" value="4.6" delta={3.2} />
          </div>
          <SectionCard title="Quality of Hire by Department">
            <BarSeries data={departmentPerformance.map((d) => ({ dept: d.dept, acceptance: d.acceptance }))} xKey="dept" height={280} bars={[{ key: "acceptance", color: "chart-8", label: "QoH index" }]} />
          </SectionCard>
        </TabsContent>

        {/* Bias monitoring */}
        <TabsContent value="bias" className="space-y-6">
          <div className="rounded-xl border border-success/30 bg-success/5 p-4">
            <div className="flex items-center gap-3">
              <Scale className="h-5 w-5 text-success" />
              <div><p className="text-sm font-semibold">No significant bias detected</p><p className="text-xs text-muted-foreground">Selection rates are within the 4/5ths rule across all monitored groups this quarter.</p></div>
            </div>
          </div>
          <SectionCard title="Selection Rate Parity" description="Pass-through rate by stage across demographic groups (adverse-impact monitoring)">
            <div className="space-y-4">
              {[["Group A", 34], ["Group B", 32], ["Group C", 31], ["Group D", 33]].map(([g, v]) => (
                <div key={g as string}>
                  <div className="mb-1 flex justify-between text-sm"><span>{g}</span><span className="tabular font-medium">{v}% selection rate</span></div>
                  <Progress value={(v as number) * 2.5} className="h-2" indicatorClassName="bg-chart-8" />
                </div>
              ))}
            </div>
          </SectionCard>
        </TabsContent>

        {/* Sources */}
        <TabsContent value="sources" className="space-y-6">
          <SectionCard title="Source Effectiveness" description="Candidates, hires, and quality by source" noPadding>
            <div className="divide-y divide-border">
              {sourceEffectiveness.map((s) => (
                <div key={s.source} className="flex items-center gap-4 px-5 py-4">
                  <span className="w-28 text-sm font-medium">{s.source}</span>
                  <div className="flex-1"><Progress value={(s.hires / s.candidates) * 100 * 5} className="h-2" /></div>
                  <div className="flex items-center gap-6 text-sm">
                    <span className="tabular text-muted-foreground">{s.candidates} cand.</span>
                    <span className="tabular font-semibold">{s.hires} hires</span>
                    <Badge variant={s.quality >= 85 ? "success" : s.quality >= 70 ? "warning" : "muted"}>Q {s.quality}</Badge>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap gap-3">
        <Link href="/analytics/workforce"><Button variant="outline"><Network className="h-4 w-4" /> Workforce Intelligence</Button></Link>
        <Link href="/copilot"><Button variant="outline"><Users className="h-4 w-4" /> Ask Copilot about these metrics</Button></Link>
      </div>
    </div>
  );
}
