"use client";

/**
 * A job's competency framework: the only yardstick the interview evaluator
 * scores against. Loads the real job (GET /jobs/<id>) and saves with
 * PUT /jobs/<id>/competencies. (It used to edit demo jobs only, so every real
 * job showed "404", and Save did nothing.)
 */
import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Target, Trash2, Save } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { LoadProblem } from "@/components/shared/load-problem";
import { jobsApi } from "@/lib/api";
import { cn } from "@/lib/utils";

type Comp = {
  key: string;
  competency_id?: string;
  competency: string;
  weightage: number;
  pass_threshold: number;
  rubric: string;
  sub_competencies?: string[];
};

export default function CompetencyBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const jobQ = useQuery({ queryKey: ["job", id], queryFn: () => jobsApi.get(id) as Promise<any>, retry: false });
  const [comps, setComps] = React.useState<Comp[] | null>(null);
  React.useEffect(() => {
    if (!jobQ.data || comps) return;
    setComps((jobQ.data.competencies || []).map((c: any, i: number) => ({
      key: c.competency_id || `c${i}`, competency_id: c.competency_id, competency: c.competency || "",
      weightage: Number(c.weightage ?? 1), pass_threshold: Number(c.pass_threshold ?? 50),
      rubric: c.rubric || "", sub_competencies: c.sub_competencies || [],
    })));
  }, [jobQ.data, comps]);

  const save = useMutation({
    mutationFn: () => jobsApi.setCompetencies(id, (comps || [])
      .filter((c) => c.competency.trim())
      .map(({ key: _key, ...c }) => ({ ...c, competency: c.competency.trim() }))),
    onSuccess: () => {
      toast.success("Competencies saved");
      qc.invalidateQueries({ queryKey: ["job", id] });
    },
    onError: (e: any) => toast.error(`Couldn't save: ${String(e?.message || e).replace(/^\d+:\s*/, "")}`),
  });

  if (jobQ.isLoading || (jobQ.data && !comps)) {
    return <div className="space-y-4"><Skeleton className="h-8 w-72" /><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></div>;
  }
  if (jobQ.error || !jobQ.data) {
    return <LoadProblem error={jobQ.error || new Error("404: empty")} what="job" onRetry={() => jobQ.refetch()}
      back={{ href: "/jobs", label: "Back to jobs" }} />;
  }

  const job = jobQ.data;
  const list = comps || [];
  const total = list.reduce((s, c) => s + (Number(c.weightage) || 0), 0);
  const set = (i: number, patch: Partial<Comp>) => setComps((cs) => (cs || []).map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const remove = (i: number) => setComps((cs) => (cs || []).filter((_, j) => j !== i));
  const add = () => setComps((cs) => [...(cs || []), { key: `new-${Date.now()}`, competency: "", weightage: 10, pass_threshold: 60, rubric: "" }]);
  const blank = list.some((c) => !c.competency.trim());

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Breadcrumbs items={[{ label: "Jobs", href: "/jobs" }, { label: job.title, href: `/jobs/${id}` }, { label: "Competencies" }]} />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild><Link href={`/jobs/${id}`}><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button size="sm" onClick={() => save.mutate()} loading={save.isPending} disabled={blank}>
            <Save className="h-4 w-4" /> Save framework
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-primary"><Target className="h-5 w-5" /></div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Competency Builder</h1>
          <p className="text-sm text-muted-foreground">{job.title} · what the interview scores against, how much each counts, and the pass mark</p>
        </div>
      </div>

      <div className={cn("flex flex-wrap items-center gap-2 rounded-lg border p-4 text-sm",
        total === 100 ? "border-success/30 bg-success/5" : "border-warning/40 bg-warning/5")}>
        <span className="font-medium">Total weight</span>
        <Badge variant={total === 100 ? "success" : "warning"} className="tabular">{total}%</Badge>
        {total !== 100 && <span className="text-muted-foreground">Weights are shared out in proportion, but 100% is easiest to read.</span>}
        {blank && <span className="text-[hsl(var(--warning))]">Give every competency a name before saving.</span>}
      </div>

      {list.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No competencies yet. Without them this job&apos;s interviews can&apos;t produce a competency score. Add the first one below.
        </Card>
      )}

      <div className="space-y-3">
        {list.map((c, i) => (
          <Card key={c.key} className="p-5">
            <div className="flex items-start gap-4">
              <div className="grid flex-1 gap-4 lg:grid-cols-3">
                <div>
                  <Label htmlFor={`comp-${c.key}`} className="text-xs">Competency</Label>
                  <Input id={`comp-${c.key}`} value={c.competency} onChange={(e) => set(i, { competency: e.target.value })}
                    placeholder="For example, Data analysis" className="mt-1" />
                </div>
                <div>
                  <div className="flex justify-between"><Label className="text-xs">Weight</Label><span className="tabular text-xs font-medium">{c.weightage}%</span></div>
                  <Slider value={[c.weightage]} max={100} step={5} onValueChange={(v) => set(i, { weightage: v[0] })} className="mt-3" aria-label={`Weight for ${c.competency || "this competency"}`} />
                </div>
                <div>
                  <div className="flex justify-between"><Label className="text-xs">Pass mark</Label><span className="tabular text-xs font-medium">{c.pass_threshold}</span></div>
                  <Slider value={[c.pass_threshold]} max={100} step={5} onValueChange={(v) => set(i, { pass_threshold: v[0] })} className="mt-3" aria-label={`Pass mark for ${c.competency || "this competency"}`} />
                </div>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => remove(i)} className="text-danger" aria-label={`Remove ${c.competency || "competency"}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <div className="mt-3">
              <Label htmlFor={`rubric-${c.key}`} className="text-xs text-muted-foreground">How to score it (rubric)</Label>
              <Textarea id={`rubric-${c.key}`} value={c.rubric} onChange={(e) => set(i, { rubric: e.target.value })} rows={2}
                placeholder="What a strong answer shows, and what a weak one misses." className="mt-1 text-sm" />
            </div>
          </Card>
        ))}
      </div>

      <Button variant="outline" onClick={add} className="w-full border-dashed"><Plus className="h-4 w-4" /> Add competency</Button>
    </div>
  );
}
