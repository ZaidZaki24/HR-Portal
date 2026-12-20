"use client";

import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import { ArrowLeft, Download, Search, Sparkles } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { sessionById } from "@/lib/data/interviews";
import { cn, initials } from "@/lib/utils";

const transcript = [
  { ai: true, t: "00:32", text: "Thanks for joining. Let's start — can you tell me about a system you designed recently?", tag: null },
  { ai: false, t: "00:58", text: "Sure. I designed a payments ledger with idempotent writes and event sourcing to handle retries safely…", tag: "System Design" },
  { ai: true, t: "03:10", text: "How did you guarantee exactly-once processing across the message queue?", tag: null },
  { ai: false, t: "03:34", text: "I used a dedup table keyed on the message ID with a transactional outbox pattern…", tag: "Distributed Systems" },
  { ai: true, t: "07:22", text: "Let's shift to how you'd design a rate limiter for a distributed API gateway.", tag: null },
  { ai: false, t: "07:40", text: "Token bucket per client stored in Redis for consistency across nodes, with a local cache fallback…", tag: "System Design" },
];

export default function TranscriptPage() {
  const { id } = useParams<{ id: string }>();
  const s = sessionById(id);
  if (!s) return notFound();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs items={[{ label: "Interviews", href: "/interviews" }, { label: s.candidateName, href: `/interviews/${s.id}` }, { label: "Transcript" }]} />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild><Link href={`/interviews/${s.id}`}><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button variant="outline" size="sm"><Download className="h-4 w-4" /> Export</Button>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <UserCell name={s.candidateName} subtitle={`${s.jobTitle} · full transcript & timeline`} size="lg" />
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input placeholder="Search transcript…" className="pl-9" />
      </div>

      <SectionCard title="Transcript">
        <div className="space-y-5">
          {transcript.map((m, i) => (
            <div key={i} className="flex gap-3">
              <div className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold", m.ai ? "bg-secondary/15 text-secondary" : "bg-primary/10 text-primary")}>
                {m.ai ? "AI" : initials(s.candidateName)}
              </div>
              <div className="flex-1">
                <p className="mb-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium">{m.ai ? "AI Avatar" : s.candidateName}</span>
                  <span className="tabular">{m.t}</span>
                  {m.tag && <Badge variant="secondary" className="gap-1"><Sparkles className="h-2.5 w-2.5" />{m.tag}</Badge>}
                </p>
                <p className="text-sm leading-relaxed">{m.text}</p>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
