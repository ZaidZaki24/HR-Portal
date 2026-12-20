"use client";

/**
 * Referral — employee self-service.
 *
 * Refer someone from your network for an open role: pick the requisition, add the
 * candidate's details, optionally attach their résumé, and submit. The résumé is
 * uploaded straight to object storage with a presigned PUT (same pattern as the
 * careers application form), so we only ever send the backend the returned `key`.
 * Below the form, a running list of the referrals you've made and where they are.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, UserPlus, Paperclip, Send, Inbox } from "lucide-react";
import { toast } from "sonner";
import { referralApi } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Badge, type BadgeProps } from "@/components/ui/badge";

type Job = { job_id: string; title: string; department?: string; location?: string };
type Referral = {
  referral_id: string;
  job_title?: string;
  referred_name?: string;
  referred_email?: string;
  status?: string;
  created_at?: string;
};

// Backend status → badge tone. Anything unmapped falls back to a neutral chip.
const STATUS_TONE: Record<string, BadgeProps["variant"]> = {
  submitted: "secondary",
  received: "secondary",
  under_review: "warning",
  reviewing: "warning",
  screening: "warning",
  shortlisted: "default",
  interviewing: "default",
  interview: "default",
  hired: "success",
  accepted: "success",
  rejected: "danger",
  declined: "danger",
  closed: "muted",
  withdrawn: "muted",
};

function statusLabel(status?: string) {
  const s = (status || "submitted").replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// The api() helper throws Errors shaped like `400: {"detail":"…"}`. Peel off the
// status prefix and surface the backend's `detail` when there is one.
function errorText(err: unknown): string {
  const raw = String((err as { message?: string })?.message ?? err ?? "");
  const body = raw.replace(/^\d+:\s*/, "");
  try {
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed.detail === "string") return parsed.detail;
  } catch {
    /* not JSON — fall through */
  }
  return body || "Something went wrong. Please try again.";
}

export default function ReferralPage() {
  const qc = useQueryClient();

  const jobsQ = useQuery({
    queryKey: ["referral-jobs"],
    queryFn: async () => ((await referralApi.jobs()) as { jobs?: Job[] }).jobs ?? [],
  });
  const mineQ = useQuery({
    queryKey: ["my-referrals"],
    queryFn: async () => ((await referralApi.mine()) as { referrals?: Referral[] }).referrals ?? [],
  });

  const [jobId, setJobId] = React.useState("");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [note, setNote] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const jobs = jobsQ.data ?? [];
  const referrals = mineQ.data ?? [];

  const resetForm = () => {
    setJobId("");
    setName("");
    setEmail("");
    setPhone("");
    setNote("");
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!jobId) {
      toast.error("Please choose a role to refer for.");
      return;
    }
    if (!name.trim()) {
      toast.error("Please enter the candidate's full name.");
      return;
    }
    if (!email.trim()) {
      toast.error("Please enter the candidate's email.");
      return;
    }

    setSubmitting(true);
    try {
      let resume_key: string | undefined;
      if (file) {
        const { upload_url, key } = await referralApi.resumeUrl(file.name);
        const put = await fetch(upload_url, {
          method: "PUT",
          headers: { "Content-Type": file.type || "application/pdf" },
          body: file,
        });
        if (!put.ok) {
          toast.error("Couldn't upload the résumé — please try again.");
          setSubmitting(false);
          return;
        }
        resume_key = key;
      }

      await referralApi.submit({
        job_id: jobId,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        note: note.trim() || undefined,
        resume_key,
      });

      toast.success("Referral submitted");
      resetForm();
      qc.invalidateQueries({ queryKey: ["my-referrals"] });
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
          <UserPlus className="h-5 w-5 text-primary" />
          Refer a candidate
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Know someone great? Refer them for an open role and track where they land.
        </p>
      </div>

      {/* Referral form */}
      <Card className="p-6">
        <div className="mb-5">
          <h2 className="text-base font-semibold text-foreground">New referral</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Pick the role, add their details, and attach a résumé if you have one.
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-5">
          {/* Role */}
          <div className="space-y-1.5">
            <Label htmlFor="referral-job">
              Role <span className="text-danger">*</span>
            </Label>
            <Select value={jobId} onValueChange={setJobId} disabled={jobsQ.isLoading}>
              <SelectTrigger id="referral-job" className="w-full">
                <SelectValue placeholder={jobsQ.isLoading ? "Loading roles…" : "Select a role"} />
              </SelectTrigger>
              <SelectContent>
                {jobs.map((j) => (
                  <SelectItem key={j.job_id} value={j.job_id}>
                    {j.title}
                    {j.department ? ` — ${j.department}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!jobsQ.isLoading && jobs.length === 0 && (
              <p className="text-xs text-muted-foreground">No open roles to refer for right now.</p>
            )}
          </div>

          {/* Name + email */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="referral-name">
                Full name <span className="text-danger">*</span>
              </Label>
              <Input
                id="referral-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="referral-email">
                Email <span className="text-danger">*</span>
              </Label>
              <Input
                id="referral-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="jane@example.com"
                required
              />
            </div>
          </div>

          {/* Phone */}
          <div className="space-y-1.5">
            <Label htmlFor="referral-phone">Phone</Label>
            <Input
              id="referral-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Optional"
            />
          </div>

          {/* Résumé */}
          <div className="space-y-1.5">
            <Label htmlFor="referral-resume">Résumé</Label>
            <Input
              id="referral-resume"
              ref={fileRef}
              type="file"
              accept=".pdf,.doc,.docx"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="cursor-pointer file:mr-3 file:cursor-pointer file:text-muted-foreground"
            />
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Paperclip className="h-3.5 w-3.5" />
              {file ? file.name : "PDF, DOC, or DOCX — optional."}
            </p>
          </div>

          {/* Note */}
          <div className="space-y-1.5">
            <Label htmlFor="referral-note">Note</Label>
            <Textarea
              id="referral-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why they'd be a great fit (optional)."
              rows={3}
            />
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" loading={submitting} disabled={submitting}>
              {!submitting && <Send className="h-4 w-4" />}
              {submitting ? "Submitting…" : "Submit referral"}
            </Button>
            <span className="text-xs text-muted-foreground">
              We'll let you know as your referral moves through the process.
            </span>
          </div>
        </form>
      </Card>

      {/* Your referrals */}
      <Card className="p-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-foreground">Your referrals</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Everyone you've referred, and where they are in the process.
          </p>
        </div>

        {mineQ.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your referrals…
          </div>
        ) : referrals.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <Inbox className="h-7 w-7 text-muted-foreground/70" />
            <p className="text-sm text-muted-foreground">
              You haven't referred anyone yet. Submit a referral above to get started.
            </p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Candidate</TableHead>
                <TableHead>Job</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Submitted</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {referrals.map((r) => (
                <TableRow key={r.referral_id}>
                  <TableCell>
                    <div className="font-medium text-foreground">{r.referred_name || "—"}</div>
                    {r.referred_email && (
                      <div className="text-xs text-muted-foreground">{r.referred_email}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.job_title || "—"}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_TONE[(r.status || "").toLowerCase()] ?? "muted"}>
                      {statusLabel(r.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">
                    {(r.created_at || "").slice(0, 10) || "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
