"use client";

import * as React from "react";
import Link from "next/link";
import {
  ShieldCheck,
  ShieldAlert,
  Fingerprint,
  MonitorSmartphone,
  Users as UsersIcon,
  Volume2,
  Eye,
  AlertTriangle,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SectionCard } from "@/components/shared/section-card";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { BarSeries } from "@/components/charts";
import { integrityEvents, interviews } from "@/lib/data/interviews";
import { cn } from "@/lib/utils";

const catIcon: Record<string, any> = {
  identity: Fingerprint,
  device: MonitorSmartphone,
  screen: MonitorSmartphone,
  environment: UsersIcon,
  behavioral: Eye,
};
const sevBadge: Record<string, "danger" | "warning" | "muted"> = { high: "danger", medium: "warning", low: "muted" };

/** Lower integrity score = higher review risk (matches the badge tone thresholds). */
const riskBand = (score?: number) => {
  const s = score ?? 100;
  return s >= 90 ? "low" : s >= 75 ? "medium" : "high";
};

export default function IntegrityPage() {
  const byCat = ["identity", "device", "screen", "environment", "behavioral"].map((cat) => ({
    category: cat.charAt(0).toUpperCase() + cat.slice(1),
    events: integrityEvents.filter((e) => e.category === cat).length,
  }));

  const flaggedSessions = interviews.filter((i) => i.flags > 0).sort((a, b) => b.flags - a.flags);

  const [fRisk, setFRisk] = React.useState("");
  const [fStatus, setFStatus] = React.useState("");
  const rows = flaggedSessions.filter((s) =>
    (!fRisk || riskBand(s.integrityScore) === fRisk) &&
    (!fStatus || s.status === fStatus));
  const riskOpts = ["high", "medium", "low"]
    .filter((r) => flaggedSessions.some((s) => riskBand(s.integrityScore) === r))
    .map((r) => ({ value: r, label: `${r[0].toUpperCase()}${r.slice(1)} risk` }));
  const statusOpts = Array.from(new Set(flaggedSessions.map((s) => String(s.status || "")).filter(Boolean))).sort();
  const pg = usePagination(rows, 10);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrity Center"
        description="Monitoring flags risk — it never auto-disqualifies. Every signal is surfaced for human review."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Integrity Center" }]}
        icon={<ShieldCheck className="h-5 w-5" />}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Open Flags" value={integrityEvents.filter((e) => !e.resolved).length} icon={ShieldAlert} hint="need review" />
        <StatCard label="High Severity" value={integrityEvents.filter((e) => e.severity === "high").length} icon={AlertTriangle} hint="priority" />
        <StatCard label="Flagged Sessions" value={flaggedSessions.length} icon={UsersIcon} hint="with signals" />
        <StatCard label="Avg. Integrity" value={92} icon={ShieldCheck} hint="platform-wide" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <SectionCard title="Flags by Category" description="Distribution of integrity signals" className="xl:col-span-1">
          <BarSeries data={byCat} xKey="category" layout="vertical" height={240} bars={[{ key: "events", color: "chart-6", label: "Events" }]} />
        </SectionCard>

        <SectionCard
          title="Flagged Sessions"
          description="Sessions requiring review, most flags first"
          className="xl:col-span-2"
          noPadding
          actions={
            <>
              <SelectFilter label="Risk" value={fRisk} onChange={setFRisk} options={riskOpts} />
              <SelectFilter label="Status" value={fStatus} onChange={setFStatus} options={statusOpts} />
            </>
          }
        >
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Candidate</TableHead>
                <TableHead className="hidden md:table-cell">Role</TableHead>
                <TableHead>Integrity</TableHead>
                <TableHead>Flags</TableHead>
                <TableHead className="text-right">Report</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.pageItems.map((s) => (
                <TableRow key={s.id}>
                  <TableCell><UserCell name={s.candidateName} subtitle={s.language} /></TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{s.jobTitle}</TableCell>
                  <TableCell>
                    <Badge variant={(s.integrityScore ?? 100) >= 90 ? "success" : (s.integrityScore ?? 100) >= 75 ? "warning" : "danger"}>{s.integrityScore ?? "—"}</Badge>
                  </TableCell>
                  <TableCell><Badge variant="danger">{s.flags}</Badge></TableCell>
                  <TableCell className="text-right"><Button size="sm" variant="outline" asChild><Link href={`/integrity/${s.id}`}>Review</Link></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="px-5 py-3">
            <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="sessions" />
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Recent Flagged Events" description="Real-time integrity signal stream" noPadding>
        <div className="divide-y divide-border">
          {integrityEvents.map((e) => {
            const Icon = catIcon[e.category];
            return (
              <div key={e.id} className="flex items-center gap-4 px-5 py-3.5">
                <div className={cn("flex h-9 w-9 items-center justify-center rounded-lg", e.severity === "high" ? "bg-danger/10 text-danger" : e.severity === "medium" ? "bg-warning/10 text-[hsl(var(--warning))]" : "bg-muted text-muted-foreground")}>
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{e.type}</p>
                  <p className="truncate text-xs text-muted-foreground">{e.candidateName} · {e.description}</p>
                </div>
                <Badge variant={sevBadge[e.severity]} className="capitalize">{e.severity}</Badge>
                <Badge variant="muted" className="tabular hidden sm:inline-flex">{e.timestamp}</Badge>
                {e.resolved ? <Badge variant="success">Resolved</Badge> : <Button size="sm" variant="ghost" asChild><Link href={`/integrity/${e.sessionId}`}>Open</Link></Button>}
              </div>
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
}
