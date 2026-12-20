"use client";

/**
 * Marketplace — Opportunities list.
 *
 * Every internal opening (role / gig / mentorship / rotation), with a filter by
 * type and a dialog to post a new one. Each row links into the detail view where
 * the AI matcher ranks the internal population.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Compass, Plus, Briefcase, Sparkles, GraduationCap, Repeat, ArrowRight, Loader2,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
  DialogFooter, DialogTrigger, DialogClose,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { marketplaceApi } from "@/lib/api";

const TYPE_META: Record<string, { label: string; icon: any; tone: string }> = {
  role: { label: "Role", icon: Briefcase, tone: "text-plum-500" },
  gig: { label: "Gig", icon: Sparkles, tone: "text-plum-500" },
  mentorship: { label: "Mentorship", icon: GraduationCap, tone: "text-emerald-500" },
  rotation: { label: "Rotation", icon: Repeat, tone: "text-amber-500" },
};

export default function OpportunitiesPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = React.useState<string>("all");
  const [fStatus, setFStatus] = React.useState("");
  const [fDept, setFDept] = React.useState("");
  const q = useQuery({
    queryKey: ["mkt-opps"],
    queryFn: async () => (await marketplaceApi.opportunities()).opportunities as any[],
    refetchInterval: 8000,
  });

  const opps = (q.data ?? [])
    .filter((o) => filter === "all" || o.type === filter)
    .filter((o) => !fStatus || String(o.status || "") === fStatus)
    .filter((o) => !fDept || String(o.department || "") === fDept);
  const statusOpts = Array.from(new Set((q.data ?? []).map((o) => String(o.status || "")).filter(Boolean))).sort();
  const deptOpts = Array.from(new Set((q.data ?? []).map((o) => String(o.department || "")).filter(Boolean))).sort();
  const pg = usePagination(opps, 12);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Opportunities"
        actions={<CreateOpportunityDialog onCreated={() => qc.invalidateQueries({ queryKey: ["mkt-opps"] })} />}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={setFilter}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="role">Roles</TabsTrigger>
            <TabsTrigger value="gig">Gigs</TabsTrigger>
            <TabsTrigger value="mentorship">Mentorships</TabsTrigger>
            <TabsTrigger value="rotation">Rotations</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          <SelectFilter label="Status" value={fStatus} onChange={setFStatus} options={statusOpts} />
          <SelectFilter label="Department" value={fDept} onChange={setFDept} options={deptOpts} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {q.isLoading
          ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44" />)
          : pg.pageItems.map((o) => <Row key={o.opportunity_id} o={o} />)}
      </div>
      {!q.isLoading && opps.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No opportunities here yet.
        </Card>
      )}
      {!q.isLoading && (
        <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="opportunities" />
      )}
    </div>
  );
}

function Row({ o }: { o: any }) {
  const meta = TYPE_META[o.type] ?? TYPE_META.role;
  const Icon = meta.icon;
  const count = o.match_count ?? (o.matches?.length ?? 0);
  return (
    <Link href={`/marketplace/opportunities/${o.opportunity_id}`}>
      <Card className="hover-lift group flex h-full flex-col p-4">
        <div className="flex items-center justify-between">
          <Badge variant="muted" className="gap-1"><Icon className={`h-3 w-3 ${meta.tone}`} />{meta.label}</Badge>
          <Badge variant={o.status === "OPEN" ? "success" : "muted"}>{o.status}</Badge>
        </div>
        <p className="mt-2.5 font-medium leading-snug text-foreground">{o.title}</p>
        <p className="text-xs text-muted-foreground">
          {o.department || "—"}{o.location ? ` · ${o.location}` : ""}{o.commitment ? ` · ${o.commitment}` : ""}
        </p>
        {o.summary && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{o.summary}</p>}
        <div className="mt-auto flex items-center justify-between border-t border-border pt-2.5">
          <span className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{count}</span> internal matches
          </span>
          <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
      </Card>
    </Link>
  );
}

function CreateOpportunityDialog({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<any>({ type: "role" });
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  const create = useMutation({
    mutationFn: () => marketplaceApi.createOpportunity(form),
    onSuccess: () => {
      toast.success("Opportunity posted.");
      setOpen(false);
      setForm({ type: "role" });
      onCreated();
    },
    onError: (e: any) => toast.error(e.message || "Could not post"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm"><Plus className="mr-1.5 h-4 w-4" />Post opportunity</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Post an internal opportunity</DialogTitle>
          <DialogDescription>
            Open a role, gig, mentorship or rotation to your own people. The matcher ranks
            internal candidates for it automatically.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Title">
              <Input value={form.title || ""} onChange={(e) => set("title", e.target.value)}
                placeholder="e.g. ML Platform Engineer" />
            </Field>
            <Field label="Type">
              <Select value={form.type} onValueChange={(v) => set("type", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="role">Role</SelectItem>
                  <SelectItem value="gig">Gig</SelectItem>
                  <SelectItem value="mentorship">Mentorship</SelectItem>
                  <SelectItem value="rotation">Rotation</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Department"><Input value={form.department || ""} onChange={(e) => set("department", e.target.value)} /></Field>
            <Field label="Location"><Input value={form.location || ""} onChange={(e) => set("location", e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Seniority"><Input value={form.level || ""} onChange={(e) => set("level", e.target.value)} placeholder="e.g. Senior" /></Field>
            <Field label="Commitment"><Input value={form.commitment || ""} onChange={(e) => set("commitment", e.target.value)} placeholder="Full-time / ~20% for 6 weeks" /></Field>
          </div>
          <Field label="Summary"><Input value={form.summary || ""} onChange={(e) => set("summary", e.target.value)} placeholder="One line" /></Field>
          <Field label="Description">
            <Textarea rows={3} value={form.description || ""} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <Field label="Required skills (comma-separated)">
            <Input value={form.required_skills || ""} onChange={(e) => set("required_skills", e.target.value)}
              placeholder="Python, AWS, Kubernetes" />
          </Field>
          <Field label="Nice to have (comma-separated)">
            <Input value={form.nice_to_have || ""} onChange={(e) => set("nice_to_have", e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !form.title}>
            {create.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Post opportunity
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
