"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import { ArrowLeft, Plus, Target, Trash2, Save, GripVertical, Sparkles } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { jobById } from "@/lib/data/jobs";
import { cn } from "@/lib/utils";

export default function CompetencyBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const job = jobById(id);
  if (!job) return notFound();

  const [comps, setComps] = React.useState(job.competencies.map((c) => ({ ...c })));
  const total = comps.reduce((s, c) => s + c.weight, 0);

  const setWeight = (i: number, w: number) =>
    setComps((cs) => cs.map((c, j) => (j === i ? { ...c, weight: w } : c)));
  const setThreshold = (i: number, t: number) =>
    setComps((cs) => cs.map((c, j) => (j === i ? { ...c, threshold: t } : c)));
  const remove = (i: number) => setComps((cs) => cs.filter((_, j) => j !== i));
  const add = () => setComps((cs) => [...cs, { id: `new-${cs.length}`, name: "New competency", weight: 10, threshold: 65 }]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Breadcrumbs items={[{ label: "Jobs", href: "/jobs" }, { label: job.title, href: `/jobs/${job.id}` }, { label: "Competencies" }]} />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild><Link href={`/jobs/${job.id}`}><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button size="sm"><Save className="h-4 w-4" /> Save framework</Button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-primary"><Target className="h-5 w-5" /></div>
        <div><h1 className="text-2xl font-semibold tracking-tight">Competency Builder</h1><p className="text-sm text-muted-foreground">{job.title} · define competencies, weights, thresholds and rubrics</p></div>
      </div>

      <div className={cn("flex items-center justify-between rounded-lg border p-4", total === 100 ? "border-success/30 bg-success/5" : "border-warning/40 bg-warning/5")}>
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">Total weight</span>
          <Badge variant={total === 100 ? "success" : "warning"} className="tabular">{total}%</Badge>
          {total !== 100 && <span className="text-muted-foreground">must equal 100%</span>}
        </div>
        <Button variant="secondary" size="sm"><Sparkles className="h-4 w-4" /> Suggest with AI</Button>
      </div>

      <div className="space-y-3">
        {comps.map((c, i) => (
          <Card key={c.id} className="p-5">
            <div className="flex items-start gap-4">
              <GripVertical className="mt-2 h-5 w-5 cursor-grab text-muted-foreground" />
              <div className="grid flex-1 gap-4 lg:grid-cols-3">
                <div className="lg:col-span-1">
                  <Label className="text-xs">Competency</Label>
                  <Input defaultValue={c.name} className="mt-1" />
                </div>
                <div>
                  <div className="flex justify-between"><Label className="text-xs">Weight</Label><span className="tabular text-xs font-medium">{c.weight}%</span></div>
                  <Slider value={[c.weight]} max={50} step={5} onValueChange={(v) => setWeight(i, v[0])} className="mt-3" />
                </div>
                <div>
                  <div className="flex justify-between"><Label className="text-xs">Pass threshold</Label><span className="tabular text-xs font-medium">{c.threshold}</span></div>
                  <Slider value={[c.threshold]} max={100} step={5} onValueChange={(v) => setThreshold(i, v[0])} className="mt-3" />
                </div>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => remove(i)} className="text-danger"><Trash2 className="h-4 w-4" /></Button>
            </div>
            <div className="mt-3 pl-9">
              <Label className="text-xs text-muted-foreground">Scoring rubric</Label>
              <Input defaultValue={`Evaluate ${c.name.toLowerCase()} against depth, correctness and reasoning. Excellent ≥ 85, Proficient ≥ ${c.threshold}.`} className="mt-1 text-xs" />
            </div>
          </Card>
        ))}
      </div>

      <Button variant="outline" onClick={add} className="w-full border-dashed"><Plus className="h-4 w-4" /> Add competency</Button>
    </div>
  );
}
