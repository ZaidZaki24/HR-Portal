"use client";

/**
 * Candidate CRM: every real candidate, grouped by where they are in hiring,
 * with how to reach them. (This page used to show built-in demo people, so
 * opening any card led to "Candidate not found".)
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Contact, Mail, Phone, Search, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { UserCell } from "@/components/shared/user-cell";
import { ScorePill } from "@/components/shared/score-ring";
import { LoadProblem } from "@/components/shared/load-problem";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { candidatesApi } from "@/lib/api";
import { withFrom } from "@/lib/nav-context";

// The hiring stages, in order (backend config.TA_PIPELINE_STAGES).
const STAGES: { key: string; label: string }[] = [
  { key: "APPLIED", label: "Applied" }, { key: "LONGLIST", label: "Longlist" },
  { key: "SHORTLIST", label: "Shortlist" }, { key: "INTERVIEW_1", label: "Moxiv" },
  { key: "CULTURE_QUOTIENT", label: "Culture Quotient" }, { key: "INTERVIEW_2", label: "Panel interview" },
  { key: "OFFER", label: "Offer" }, { key: "HIRED", label: "Hired" }, { key: "REJECTED", label: "Not selected" },
];

type Row = {
  candidate_id: string; name?: string; email?: string; phone?: string; job_title?: string;
  pipeline_stage?: string; overall_score?: number | null; screening_score?: number | null;
};

export default function CrmPage() {
  const q = useQuery({ queryKey: ["crm-candidates"], queryFn: () => candidatesApi.list() as Promise<Row[]> });
  const [search, setSearch] = React.useState("");
  const rows = React.useMemo(() => {
    const n = search.trim().toLowerCase();
    return (q.data || []).filter((c) => !n || [c.name, c.email, c.phone, c.job_title]
      .some((v) => (v || "").toLowerCase().includes(n)));
  }, [q.data, search]);
  const all = q.data || [];
  const hasEmail = (c: Row) => !!c.email && !c.email.startsWith("cnic:");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Candidate CRM"
        description="Every candidate across all jobs, grouped by hiring stage, with how to reach them. Open a card for the full record."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "CRM" }]}
        icon={<Contact className="h-5 w-5" />}
      />

      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : q.error ? (
        <LoadProblem error={q.error} what="candidate list" onRetry={() => q.refetch()} back={{ href: "/dashboard", label: "Back to the dashboard" }} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Candidates" value={all.length} icon={Users} />
            <StatCard label="Reachable by email" value={all.filter(hasEmail).length} icon={Mail} />
            <StatCard label="Reachable by phone" value={all.filter((c) => c.phone).length} icon={Phone} />
            <StatCard label="Still in hiring" value={all.filter((c) => !["REJECTED", "HIRED"].includes(c.pipeline_stage || "")).length} icon={Contact} />
          </div>

          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email, phone or job" className="pl-9" aria-label="Search candidates" />
          </div>

          {all.length === 0 ? (
            <Card className="p-10 text-center text-sm text-muted-foreground">No candidates yet. They appear here as soon as someone applies.</Card>
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-4">
              {STAGES.map((stage) => {
                const items = rows.filter((c) => (c.pipeline_stage || "APPLIED") === stage.key);
                return (
                  <div key={stage.key} className="w-72 shrink-0 rounded-xl bg-muted/40 p-3">
                    <div className="mb-3 flex items-center justify-between px-1">
                      <span className="text-sm font-semibold">{stage.label}</span>
                      <Badge variant="muted">{items.length}</Badge>
                    </div>
                    <div className="space-y-2.5">
                      {items.slice(0, 60).map((c) => {
                        const email = hasEmail(c) ? c.email : "";
                        const score = c.overall_score ?? c.screening_score;
                        return (
                          <Link key={c.candidate_id} href={withFrom(`/candidates/${c.candidate_id}`, "/crm", "the CRM")} className="block">
                            <Card className="p-3.5 transition-shadow hover:shadow-md">
                              <div className="flex items-center justify-between gap-2">
                                <UserCell name={c.name || email || "Candidate"} subtitle={c.job_title || ""} size="sm" />
                                {score != null && <ScorePill value={Math.round(Number(score))} />}
                              </div>
                              <div className="mt-2.5 space-y-0.5 border-t border-border pt-2.5 text-xs text-muted-foreground">
                                {email && <p className="flex items-center gap-1.5 truncate"><Mail className="h-3.5 w-3.5 shrink-0" />{email}</p>}
                                {c.phone && <p className="flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 shrink-0" />{c.phone}</p>}
                                {!email && !c.phone && <p>No contact details on file</p>}
                              </div>
                            </Card>
                          </Link>
                        );
                      })}
                      {items.length > 60 && <p className="px-1 text-xs text-muted-foreground">{items.length - 60} more. Search to narrow the list.</p>}
                      {items.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">No candidates</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
