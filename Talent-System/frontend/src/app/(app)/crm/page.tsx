"use client";

import Link from "next/link";
import { Contact, Mail, MessageSquare, Phone, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { UserCell } from "@/components/shared/user-cell";
import { ScorePill } from "@/components/shared/score-ring";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { candidates } from "@/lib/data/candidates";
import type { CandidateStage } from "@/lib/types";

const cols: CandidateStage[] = ["Applied", "Screening", "AI Interview", "Technical Review", "HR Interview", "Offer", "Hired"];

export default function CrmPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Candidate CRM"
        description="A centralized record and communication hub for every candidate across the pipeline."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "CRM" }]}
        icon={<Contact className="h-5 w-5" />}
        actions={<Button><Plus className="h-4 w-4" /> Add candidate</Button>}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total Contacts" value={candidates.length} icon={Contact} />
        <StatCard label="Emails Sent" value={"1.2k"} icon={Mail} hint="this month" />
        <StatCard label="WhatsApp/SMS" value={486} icon={MessageSquare} hint="this month" />
        <StatCard label="Calls Logged" value={92} icon={Phone} hint="this month" />
      </div>

      <div className="flex gap-4 overflow-x-auto pb-4">
        {cols.map((stage) => {
          const items = candidates.filter((c) => c.stage === stage);
          return (
            <div key={stage} className="w-72 shrink-0 rounded-xl bg-muted/40 p-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <span className="text-sm font-semibold">{stage}</span>
                <Badge variant="muted">{items.length}</Badge>
              </div>
              <div className="space-y-2.5">
                {items.map((c) => (
                  <Link key={c.id} href={`/candidates/${c.id}`}>
                    <Card className="p-3.5 transition-all hover:-translate-y-0.5 hover:shadow-md">
                      <div className="flex items-center justify-between">
                        <UserCell name={c.name} subtitle={c.currentCompany} avatar={c.avatar} size="sm" />
                        {c.overallScore && <ScorePill value={c.overallScore} />}
                      </div>
                      <p className="mt-2 truncate text-xs text-muted-foreground">{c.jobTitle}</p>
                      <div className="mt-2.5 flex items-center gap-2 border-t border-border pt-2.5 text-muted-foreground">
                        <Mail className="h-3.5 w-3.5" /><MessageSquare className="h-3.5 w-3.5" /><Phone className="h-3.5 w-3.5" />
                        {c.tags[0] && <Badge variant="outline" className="ml-auto text-[10px]">{c.tags[0]}</Badge>}
                      </div>
                    </Card>
                  </Link>
                ))}
                {items.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">No candidates</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
