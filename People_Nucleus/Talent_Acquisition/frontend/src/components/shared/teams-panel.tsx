"use client";

import * as React from "react";
import { Video, Plus, ExternalLink, FileText, ArrowUpRight } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { teamsApi, candidatesApi } from "@/lib/api";
import { relativeTime } from "@/lib/agents";

const statusTone: Record<string, BadgeProps["variant"]> = {
  SCHEDULED: "secondary",
  LIVE: "warning",
  TRANSCRIBED: "warning",
  EVALUATED: "success",
};

interface TeamsInterview {
  interview_id: string;
  candidate_id: string;
  teams_status: string;
  teams_mode?: string;
  join_url?: string;
  report_url?: string;
  line_manager?: string;
  scheduled_at?: string;
}

export function TeamsPanel() {
  const qc = useQueryClient();

  const { data } = useQuery({
    queryKey: ["teams-interviews"],
    queryFn: async () => (await teamsApi.list()) as { interviews: TeamsInterview[] },
    refetchInterval: 5000,
  });
  const { data: candidates } = useQuery({
    queryKey: ["candidates-min"],
    queryFn: async () => (await candidatesApi.list()) as any[],
  });

  const nameById: Record<string, string> = React.useMemo(() => {
    const m: Record<string, string> = {};
    (candidates || []).forEach((c) => (m[c.candidate_id] = c.name || c.email || c.candidate_id));
    return m;
  }, [candidates]);

  const interviews = (data?.interviews || []).slice().sort(
    (a, b) => (b.scheduled_at || "").localeCompare(a.scheduled_at || ""),
  );

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Video className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Microsoft Teams interviews</h3>
        </div>
        <ScheduleDialog
          candidates={candidates || []}
          onDone={() => qc.invalidateQueries({ queryKey: ["teams-interviews"] })}
        />
      </div>

      {interviews.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-muted-foreground">
          No Teams interviews yet. Click <b>Schedule</b> to create one.
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {interviews.map((t) => (
            <li key={t.interview_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{nameById[t.candidate_id] || t.candidate_id}</span>
                  <Badge variant={statusTone[t.teams_status] || "muted"}>{t.teams_status}</Badge>
                  {t.teams_mode && (
                    <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{t.teams_mode}</span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span>line mgr: {t.line_manager || "—"}</span>
                  <span>· {relativeTime(t.scheduled_at)}</span>
                  {t.join_url && (
                    <a href={t.join_url} target="_blank" rel="noreferrer"
                       className="inline-flex items-center gap-0.5 text-primary hover:underline">
                      Join Teams <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {t.report_url && (
                    <a href={t.report_url} target="_blank" rel="noreferrer"
                       className="inline-flex items-center gap-0.5 text-primary hover:underline">
                      Prior evaluation <ArrowUpRight className="h-3 w-3" />
                    </a>
                  )}
                  {t.teams_status === "EVALUATED" && (
                    <a href={`/evaluation/${t.interview_id}`}
                       className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
                      View this interview&apos;s result <ArrowUpRight className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
              {t.teams_status !== "EVALUATED" && (
                <TranscriptDialog
                  interview={t}
                  onDone={() => qc.invalidateQueries({ queryKey: ["teams-interviews"] })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ScheduleDialog({ candidates, onDone }: { candidates: any[]; onDone: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [candidateId, setCandidateId] = React.useState("");
  const [lineManager, setLineManager] = React.useState("");

  const schedule = useMutation({
    mutationFn: () =>
      teamsApi.schedule({ candidate_id: candidateId, line_manager_email: lineManager || undefined }),
    onSuccess: (r: any) => {
      setOpen(false);
      setCandidateId("");
      setLineManager("");
      onDone();
      const emailBit =
        r.invite_email === "SENT"
          ? ` Invite emailed to ${r.candidate_email}.`
          : r.invite_email === "FAILED"
            ? " ⚠️ Invite email failed — check SMTP settings."
            : " No candidate email on file to send the invite.";
      toast.success(`Teams interview scheduled (${r.mode}).` + emailBit, { duration: 6000 });
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm"><Plus className="h-3.5 w-3.5" /> Schedule</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Schedule a Teams interview</DialogTitle>
          <DialogDescription>
            Creates a Microsoft Teams meeting and lets the Interview Agent attach the candidate&apos;s
            prior evaluation for the line manager.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label className="text-sm">Candidate</Label>
            <Select value={candidateId} onValueChange={setCandidateId}>
              <SelectTrigger><SelectValue placeholder="Select a candidate" /></SelectTrigger>
              <SelectContent>
                {candidates.map((c) => (
                  <SelectItem key={c.candidate_id} value={c.candidate_id}>
                    {c.name || c.email || c.candidate_id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">Line manager email (optional)</Label>
            <Input type="email" placeholder="manager@company.com" value={lineManager}
                   onChange={(e) => setLineManager(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button onClick={() => schedule.mutate()} disabled={!candidateId || schedule.isPending}>
            {schedule.isPending ? "Scheduling…" : "Schedule interview"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TranscriptDialog({ interview, onDone }: { interview: TeamsInterview; onDone: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");

  const deliver = useMutation({
    mutationFn: () => teamsApi.deliverTranscript(interview.interview_id, text),
    onSuccess: () => {
      setOpen(false);
      setText("");
      onDone();
      toast.success("Transcript delivered — the Interview Agent will evaluate it on its next tick.");
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><FileText className="h-3.5 w-3.5" /> Deliver transcript</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deliver interview transcript</DialogTitle>
          <DialogDescription>
            In production Microsoft Graph delivers this automatically after the meeting. For testing,
            paste the conversation transcript here — the Interview Agent will evaluate it and record the
            result in the platform.
          </DialogDescription>
        </DialogHeader>
        <Textarea rows={10} placeholder={"Manager: ...\nCandidate: ..."} value={text}
                  onChange={(e) => setText(e.target.value)} />
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button onClick={() => deliver.mutate()} disabled={!text.trim() || deliver.isPending}>
            {deliver.isPending ? "Delivering…" : "Deliver transcript"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
