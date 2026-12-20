"use client";

import * as React from "react";
import {
  LifeBuoy,
  Search,
  BookOpen,
  PlayCircle,
  MessageSquare,
  FileText,
  Rocket,
  ShieldCheck,
  Sparkles,
  Plus,
  ArrowRight,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

const categories = [
  { icon: Rocket, title: "Getting Started", count: 12, desc: "Set up your org, jobs and first interview" },
  { icon: Sparkles, title: "AI Interviews", count: 18, desc: "Adaptive questions, avatar & evaluation" },
  { icon: ShieldCheck, title: "Integrity & Trust", count: 9, desc: "Monitoring, flags and reports" },
  { icon: FileText, title: "Analytics", count: 14, desc: "Dashboards and talent intelligence" },
];

const tickets = [
  { id: "TICK-201", subject: "SSO metadata upload failing", status: "Open", priority: "High", time: "1h ago" },
  { id: "TICK-198", subject: "Bulk candidate import format", status: "In progress", priority: "Medium", time: "1d ago" },
  { id: "TICK-190", subject: "Custom report export to PDF", status: "Resolved", priority: "Low", time: "3d ago" },
];

export default function HelpPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Help Center"
        description="Documentation, tutorials and support — everything you need to get the most out of Nucleus."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Help Center" }]}
        icon={<LifeBuoy className="h-5 w-5" />}
        actions={<Button><Plus className="h-4 w-4" /> New ticket</Button>}
      />

      <div className="relative overflow-hidden rounded-xl border border-border bg-gradient-to-r from-primary/10 to-secondary/5 p-8">
        <div className="mx-auto max-w-xl text-center">
          <h2 className="text-lg font-semibold">How can we help?</h2>
          <div className="relative mt-4">
            <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search the knowledge base…" className="h-12 pl-11 text-base" />
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {categories.map((c) => (
          <Card key={c.title} className="group cursor-pointer p-5 transition-all hover:-translate-y-0.5 hover:shadow-md">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary"><c.icon className="h-5 w-5" /></div>
            <h3 className="mt-3 font-semibold">{c.title}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{c.desc}</p>
            <p className="mt-3 flex items-center gap-1 text-xs font-medium text-primary">{c.count} articles <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" /></p>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard title="Popular Articles" className="lg:col-span-2" noPadding>
          <div className="divide-y divide-border">
            {["Configuring the competency framework", "Understanding integrity signals", "How adaptive question generation works", "Setting up SSO with Okta", "Interpreting the evaluation report"].map((a) => (
              <button key={a} className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-muted/50">
                <BookOpen className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 text-sm font-medium">{a}</span>
                <ArrowRight className="h-4 w-4 text-muted-foreground" />
              </button>
            ))}
          </div>
        </SectionCard>

        <div className="space-y-6">
          <SectionCard title="Video Tutorials">
            <div className="space-y-2">
              {["Platform tour (5 min)", "Creating your first job (3 min)", "Reviewing candidates (4 min)"].map((v) => (
                <button key={v} className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted/50">
                  <PlayCircle className="h-5 w-5 text-primary" /><span className="text-sm">{v}</span>
                </button>
              ))}
            </div>
          </SectionCard>
          <SectionCard title="Contact Support">
            <p className="text-sm text-muted-foreground">Enterprise support responds within 1 hour.</p>
            <Button className="mt-3 w-full"><MessageSquare className="h-4 w-4" /> Chat with us</Button>
          </SectionCard>
        </div>
      </div>

      <SectionCard title="Your Support Tickets" noPadding>
        <div className="divide-y divide-border">
          {tickets.map((t) => (
            <div key={t.id} className="flex items-center gap-4 px-5 py-3.5">
              <Badge variant="outline">{t.id}</Badge>
              <span className="flex-1 text-sm font-medium">{t.subject}</span>
              <Badge variant={t.priority === "High" ? "danger" : t.priority === "Medium" ? "warning" : "muted"}>{t.priority}</Badge>
              <Badge variant={t.status === "Resolved" ? "success" : t.status === "Open" ? "default" : "secondary"}>{t.status}</Badge>
              <span className="hidden text-xs text-muted-foreground sm:inline">{t.time}</span>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
