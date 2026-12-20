"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardList, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { taApi } from "@/lib/api";
import { onFillRequisition, onSubmitRequisition } from "@/components/alex/alex-form-bus";

const REASONS = ["Replacement", "Backfill", "New headcount", "Intern/Contractual"];
const WORKTYPES = ["Full-time", "Part-time", "Contract", "Internship"];

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const HIRING_TYPES = [
  { value: "new_headcount", label: "New headcount" },
  { value: "backfill", label: "Backfill" },
  { value: "resignation", label: "Resignation replacement" },
];

export default function NewRequisitionPage() {
  return (
    <React.Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading…</div>}>
      <NewRequisitionForm />
    </React.Suspense>
  );
}

function NewRequisitionForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const [f, setF] = React.useState<Record<string, any>>(() => ({
    hiring_type: sp.get("hiring_type") || "new_headcount",
    resignation_id: sp.get("res") || "",
    job_title: sp.get("job_title") || "",
    department: sp.get("department") || "",
    division: sp.get("division") || "",
    location: sp.get("location") || "",
    grade: sp.get("grade") || "",
    reason_for_hiring: sp.get("hiring_type") === "resignation" ? "Replacement" : "New headcount",
    worktype: "Full-time", headcount: 1,
  }));
  const set = (k: string) => (e: any) => setF((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));

  const dirQ = useQuery({
    queryKey: ["ta-directory"],
    queryFn: async () => (await taApi.directory()).divisions as any[],
  });
  const divisions = dirQ.data || [];
  const divInfo = divisions.find((d) => d.division === f.division);

  const create = useMutation({
    mutationFn: () => {
      const toCsv = (v: string) => (v || "").split(",").map((x) => x.trim()).filter(Boolean);
      return taApi.createRequisition({
        ...f,
        headcount: Number(f.headcount || 1),
        approvers: toCsv(f.approvers || ""),
      });
    },
    onSuccess: (r: any) => {
      toast.success(`Requisition raised — approval emails sent to ${(r.approvers || []).length} POC(s).`);
      router.push(`/talent-acquisition/${r.requisition_id}`);
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  const valid = (f.job_title || "").trim() && (f.approvers || "").includes("@");

  // ── Let Alex (voice) fill and submit this form ──────────────────────────────
  const validRef = React.useRef(false); validRef.current = !!valid;
  const submitRef = React.useRef<() => void>(() => {});
  submitRef.current = () => {
    if (validRef.current) create.mutate();
    else toast.message("Add the approver email(s) first, then say “raise it”.");
  };
  React.useEffect(() => {
    const norm = (fields: Record<string, any>) => {
      const out: Record<string, any> = { ...fields };
      if (Array.isArray(out.approvers)) out.approvers = out.approvers.join(", ");
      if (out.headcount != null) out.headcount = Number(out.headcount) || 1;
      return out;
    };
    const off1 = onFillRequisition((fields) => setF((s) => ({ ...s, ...norm(fields) })));
    const off2 = onSubmitRequisition(() => submitRef.current());
    return () => { off1(); off2(); };
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="New requisition"
        description="What the HRBP enters in the system to raise the requisition. Approvers get an email; once they sign off, the Job Posting Agent publishes the role."
        breadcrumbs={[{ label: "Talent Acquisition", href: "/talent-acquisition" }, { label: "New requisition" }]}
        icon={<ClipboardList className="h-5 w-5" />}
      />

      <SectionCard title="Requisition">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-sm">Hiring type</Label>
            {f.resignation_id ? (
              <div className="flex items-center gap-2">
                <Badge variant="secondary">Resignation replacement</Badge>
                <span className="text-xs text-muted-foreground">Linked to resignation {f.resignation_id}</span>
              </div>
            ) : (
              <Select value={f.hiring_type} onValueChange={set("hiring_type")}>
                <SelectTrigger className="sm:max-w-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {HIRING_TYPES.filter((t) => t.value !== "resignation").map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <Field label="Job title *"><Input value={f.job_title || ""} onChange={set("job_title")} placeholder="Backend Engineer" /></Field>
          <div className="space-y-1.5">
            <Label className="text-sm">Division</Label>
            <Select value={f.division || ""} onValueChange={set("division")}>
              <SelectTrigger><SelectValue placeholder="Select division" /></SelectTrigger>
              <SelectContent>
                {divisions.map((d) => <SelectItem key={d.division} value={d.division}>{d.division}</SelectItem>)}
              </SelectContent>
            </Select>
            {divInfo && (
              <p className="text-xs text-muted-foreground">
                Stream Head: {divInfo.stream_head || "—"} · Recruiter: {(divInfo.recruiters || []).join(", ") || "—"} · HRBP: {(divInfo.hrbps || []).join(", ") || "—"}
              </p>
            )}
          </div>
          <Field label="Department"><Input value={f.department || ""} onChange={set("department")} /></Field>
          <Field label="Location"><Input value={f.location || ""} onChange={set("location")} placeholder="Islamabad" /></Field>
          <Field label="Grade"><Input value={f.grade || ""} onChange={set("grade")} /></Field>
          <Field label="Hiring manager"><Input value={f.hiring_manager || ""} onChange={set("hiring_manager")} placeholder="name or email" /></Field>
          <Field label="TA responsible"><Input value={f.requisition_owner || ""} onChange={set("requisition_owner")} placeholder="name or email" /></Field>
          <Field label="Reason for hiring">
            <Select value={f.reason_for_hiring} onValueChange={set("reason_for_hiring")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {f.reason_for_hiring === "Replacement" && (
            <Field label="Replacement details" hint="Name + employee ID of the person being replaced">
              <Input value={f.replacement_details || ""} onChange={set("replacement_details")} />
            </Field>
          )}
          <Field label="Headcount"><Input type="number" min={1} value={f.headcount} onChange={set("headcount")} /></Field>
          <Field label="Worktype">
            <Select value={f.worktype} onValueChange={set("worktype")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{WORKTYPES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-sm">Jobs to be done</Label>
            <Textarea rows={4} value={f.jobs_to_be_done || ""} onChange={set("jobs_to_be_done")} />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Approvers">
        <Field label="Approver emails">
          <Input value={f.approvers || ""} onChange={set("approvers")} placeholder="manager@jazz.com.pk, hrbp@jazz.com.pk" />
        </Field>
      </SectionCard>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => router.push("/talent-acquisition")}>Cancel</Button>
        <Button onClick={() => create.mutate()} disabled={!valid || create.isPending}>
          <Send className="h-4 w-4" /> {create.isPending ? "Raising…" : "Raise requisition"}
        </Button>
      </div>
    </div>
  );
}
