"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarPlus, Send } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { candidates } from "@/lib/data/candidates";
import { jobs } from "@/lib/data/jobs";

export default function SchedulePage() {
  const router = useRouter();
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs items={[{ label: "Interviews", href: "/interviews" }, { label: "Schedule" }]} />
        <Button variant="ghost" size="sm" asChild><Link href="/interviews"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-primary"><CalendarPlus className="h-5 w-5" /></div>
        <div><h1 className="text-2xl font-semibold tracking-tight">Schedule an interview</h1><p className="text-sm text-muted-foreground">Send an AI Avatar interview invitation to a candidate.</p></div>
      </div>

      <SectionCard title="Interview Details">
        <div className="space-y-4">
          <div><Label>Candidate</Label><Select><SelectTrigger className="mt-1"><SelectValue placeholder="Select candidate" /></SelectTrigger><SelectContent>{candidates.slice(0, 8).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Job</Label><Select><SelectTrigger className="mt-1"><SelectValue placeholder="Select job" /></SelectTrigger><SelectContent>{jobs.map((j) => <SelectItem key={j.id} value={j.id}>{j.title}</SelectItem>)}</SelectContent></Select></div>
          <div className="grid grid-cols-2 gap-4">
            <div><Label>Date</Label><Input type="date" className="mt-1" defaultValue="2026-07-18" /></div>
            <div><Label>Time</Label><Input type="time" className="mt-1" defaultValue="10:00" /></div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div><Label>Language</Label><Select defaultValue="en"><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="en">English</SelectItem><SelectItem value="de">German</SelectItem><SelectItem value="fr">French</SelectItem></SelectContent></Select></div>
            <div><Label>Duration</Label><Select defaultValue="45"><SelectTrigger className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="30">30 min</SelectItem><SelectItem value="45">45 min</SelectItem><SelectItem value="60">60 min</SelectItem></SelectContent></Select></div>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border p-3"><div><p className="text-sm font-medium">Require identity verification</p><p className="text-xs text-muted-foreground">ID check, face verification & OTP</p></div><Switch defaultChecked /></div>
          <div className="flex items-center justify-between rounded-lg border border-border p-3"><div><p className="text-sm font-medium">Enable integrity monitoring</p><p className="text-xs text-muted-foreground">Full anti-cheating suite</p></div><Switch defaultChecked /></div>
        </div>
      </SectionCard>

      <div className="flex justify-end gap-2">
        <Button variant="outline" asChild><Link href="/interviews">Cancel</Link></Button>
        <Button onClick={() => { toast.success("Interview invitation sent"); router.push("/interviews"); }}><Send className="h-4 w-4" /> Send invitation</Button>
      </div>
    </div>
  );
}
