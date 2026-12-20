"use client";

import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import { ArrowLeft, Save, FileText, Sparkles, ListChecks, Bot, FileSignature, Files, BarChart3, Users } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { jobById } from "@/lib/data/jobs";

const meta: Record<string, { title: string; icon: any; desc: string }> = {
  jd: { title: "JD Builder", icon: FileText, desc: "Author the job description — HR-owned, not AI-generated" },
  rubrics: { title: "Rubric Editor", icon: ListChecks, desc: "Define expected-answer references and scoring rubrics" },
  questions: { title: "Question Strategy", icon: Sparkles, desc: "Adaptive question generation settings" },
  interview: { title: "Interview & Avatar Settings", icon: Bot, desc: "Structure, avatar persona and language" },
  offer: { title: "Offer Template", icon: FileSignature, desc: "Branded offer letter template" },
  documents: { title: "Documents", icon: Files, desc: "Attachments and required documents" },
  analytics: { title: "Job Analytics", icon: BarChart3, desc: "Performance metrics for this role" },
  candidates: { title: "Candidates", icon: Users, desc: "Applicants for this role" },
};

export default function JobSectionPage() {
  const { id, section } = useParams<{ id: string; section: string }>();
  const job = jobById(id);
  const m = meta[section];
  if (!job || !m) return notFound();
  const Icon = m.icon;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Breadcrumbs items={[{ label: "Jobs", href: "/jobs" }, { label: job.title, href: `/jobs/${job.id}` }, { label: m.title }]} />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild><Link href={`/jobs/${job.id}`}><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button size="sm"><Save className="h-4 w-4" /> Save</Button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-primary"><Icon className="h-5 w-5" /></div>
        <div><h1 className="text-2xl font-semibold tracking-tight">{m.title}</h1><p className="text-sm text-muted-foreground">{job.title} · {m.desc}</p></div>
      </div>

      {section === "jd" && (
        <SectionCard title="Job Description" actions={<Badge variant="muted">HR-authored</Badge>}>
          <div className="space-y-4">
            <div><Label>Role summary</Label><Textarea className="mt-1 min-h-[120px]" defaultValue={`We're hiring a ${job.title} to join the ${job.department} team, working on ${job.domain}.`} /></div>
            <div><Label>Responsibilities</Label><Textarea className="mt-1 min-h-[100px]" defaultValue={"• Design and operate systems at scale\n• Collaborate across teams\n• Raise the technical bar"} /></div>
            <div><Label>Requirements</Label><Textarea className="mt-1 min-h-[100px]" defaultValue={job.requiredSkills.map((s) => `• ${s}`).join("\n")} /></div>
          </div>
        </SectionCard>
      )}

      {section === "rubrics" && (
        <div className="space-y-3">
          {job.competencies.map((c) => (
            <SectionCard key={c.id} title={c.name} actions={<Badge variant="outline">pass {c.threshold}</Badge>}>
              <div className="space-y-2">
                <div><Label className="text-xs">Expected-answer reference</Label><Textarea className="mt-1 text-sm" defaultValue={`A strong answer demonstrates ${c.name.toLowerCase()} with concrete examples and correct trade-off reasoning.`} /></div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg border border-success/30 bg-success/5 p-2"><b>Excellent (85+)</b><p className="text-muted-foreground">Deep, correct, well-reasoned</p></div>
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-2"><b>Proficient ({c.threshold}+)</b><p className="text-muted-foreground">Solid with minor gaps</p></div>
                  <div className="rounded-lg border border-danger/30 bg-danger/5 p-2"><b>Below ({"<"}{c.threshold})</b><p className="text-muted-foreground">Incomplete or incorrect</p></div>
                </div>
              </div>
            </SectionCard>
          ))}
        </div>
      )}

      {section === "questions" && (
        <SectionCard title="Adaptive Question Engine" description="Questions are generated per candidate from CV + domain + JD">
          <div className="space-y-5">
            {[["Adaptive follow-ups", "Deeper probing on strong answers; clarify when struggling", true], ["Real-time difficulty adjustment", "Match difficulty to demonstrated depth", true], ["Scenario-based questions", "Include applied scenarios", true], ["Coding questions", "Include live coding tasks", false]].map(([l, d, on]) => (
              <div key={l as string} className="flex items-center justify-between">
                <div><p className="text-sm font-medium">{l}</p><p className="text-xs text-muted-foreground">{d}</p></div>
                <Switch defaultChecked={on as boolean} />
              </div>
            ))}
            <div><div className="flex justify-between"><Label>Number of questions</Label><span className="tabular text-sm">8</span></div><Slider defaultValue={[8]} min={4} max={15} className="mt-3" /></div>
          </div>
        </SectionCard>
      )}

      {section === "interview" && (
        <div className="space-y-5">
          <SectionCard title="Interview Structure">
            <div className="flex flex-wrap gap-2">{["Introduction", "Technical Deep-Dive", "Scenario-Based", "Follow-ups", "Closing"].map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}</div>
          </SectionCard>
          <SectionCard title="AI Avatar">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label>Avatar persona</Label><Input className="mt-1" defaultValue="Professional — Neutral" /></div>
              <div><Label>Primary language</Label><Input className="mt-1" defaultValue="English (US)" /></div>
              <div><Label>Voice</Label><Input className="mt-1" defaultValue="Aria — calm, clear" /></div>
              <div><Label>Time limit</Label><Input className="mt-1" defaultValue="45 minutes" /></div>
            </div>
          </SectionCard>
        </div>
      )}

      {section === "offer" && (
        <SectionCard title="Offer Letter Template" actions={<Badge variant="muted">Branded</Badge>}>
          <Textarea className="min-h-[260px] font-mono text-xs" defaultValue={`Dear {{candidate_name}},\n\nWe are delighted to offer you the position of ${job.title} in our ${job.department} team.\n\nBase salary: {{salary}}\nStart date: {{start_date}}\nLocation: ${job.location} (${job.workModel})\n\nWe were impressed by your performance and look forward to welcoming you to JazzWorld.\n\nSincerely,\n${job.hiringManager}`} />
        </SectionCard>
      )}

      {section === "documents" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {["Job brief.pdf", "Compensation band.xlsx", "Interview guide.pdf", "Scorecard template.pdf"].map((d) => (
            <Card key={d} className="flex items-center gap-3 p-4"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted"><Files className="h-5 w-5 text-muted-foreground" /></div><div className="flex-1"><p className="text-sm font-medium">{d}</p><p className="text-xs text-muted-foreground">Uploaded by {job.hiringManager}</p></div></Card>
          ))}
        </div>
      )}

      {(section === "analytics" || section === "candidates") && (
        <Card className="p-10 text-center">
          <p className="text-sm text-muted-foreground">{section === "candidates" ? "View candidates in the job overview or the main directory." : "Detailed job analytics."}</p>
          <Button className="mt-4" asChild><Link href={section === "candidates" ? `/candidates?job=${job.id}` : "/analytics"}>Open</Link></Button>
        </Card>
      )}
    </div>
  );
}
