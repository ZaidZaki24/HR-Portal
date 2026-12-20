"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, ArrowRight, ArrowLeft, Building2, Palette, Network, ShieldCheck, UserPlus, PartyPopper, Upload, Plus } from "lucide-react";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Logo } from "@/components/layout/logo";
import { cn } from "@/lib/utils";

const steps = [
  { id: "profile", label: "Organization", icon: Building2 },
  { id: "brand", label: "Branding", icon: Palette },
  { id: "departments", label: "Departments", icon: Network },
  { id: "permissions", label: "Roles", icon: ShieldCheck },
  { id: "invite", label: "Invite", icon: UserPlus },
  { id: "done", label: "Finish", icon: PartyPopper },
];

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = React.useState(0);
  const isLast = step === steps.length - 1;
  const Icon = steps[step].icon;

  return (
    <div className="space-y-8">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome to Nucleus</h1>
        <p className="mt-1 text-sm text-muted-foreground">Let's set up your organization in a few steps.</p>
      </div>

      {/* Progress */}
      <div className="flex items-center justify-center gap-2">
        {steps.map((s, i) => (
          <div key={s.id} className="flex items-center">
            <span className={cn("flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold", i < step ? "bg-success text-success-foreground" : i === step ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
              {i < step ? <Check className="h-4 w-4" /> : i + 1}
            </span>
            {i < steps.length - 1 && <div className={cn("h-px w-8", i < step ? "bg-success" : "bg-border")} />}
          </div>
        ))}
      </div>

      <SectionCard title={steps[step].label}>
        {step === 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label>Organization name</Label><Input className="mt-1" placeholder="Your organisation" /></div>
            <div><Label>Industry</Label><Input className="mt-1" placeholder="Financial services" /></div>
            <div><Label>Company size</Label><Input className="mt-1" placeholder="5,000–10,000" /></div>
            <div><Label>Primary region</Label><Input className="mt-1" placeholder="Europe" /></div>
            <div><Label>Website</Label><Input className="mt-1" placeholder="northwind.com" /></div>
          </div>
        )}
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex items-center gap-4 rounded-lg border border-dashed border-border p-6"><Logo /><Button variant="outline" size="sm" className="ml-auto"><Upload className="h-4 w-4" /> Upload logo</Button></div>
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Primary color</Label><Input className="mt-1" defaultValue="#880939" /></div>
              <div><Label>Secondary color</Label><Input className="mt-1" defaultValue="#5A024E" /></div>
            </div>
          </div>
        )}
        {step === 2 && (
          <div className="space-y-3">
            {["Engineering", "Data", "Design", "Security"].map((d) => (
              <div key={d} className="flex items-center gap-3 rounded-lg border border-border p-3"><Network className="h-4 w-4 text-muted-foreground" /><Input defaultValue={d} className="flex-1 border-0 shadow-none focus-visible:ring-0" /></div>
            ))}
            <Button variant="outline" className="w-full border-dashed"><Plus className="h-4 w-4" /> Add department</Button>
          </div>
        )}
        {step === 3 && (
          <div className="space-y-2">
            {[["Super Admin", "Full access"], ["Recruiter", "Jobs, candidates, interviews"], ["Hiring Manager", "Evaluation & comparison"], ["Proctor", "Integrity center"]].map(([r, p]) => (
              <div key={r} className="flex items-center gap-3 rounded-lg border border-border p-3"><Checkbox defaultChecked /><div className="flex-1"><p className="text-sm font-medium">{r}</p><p className="text-xs text-muted-foreground">{p}</p></div></div>
            ))}
          </div>
        )}
        {step === 4 && (
          <div className="space-y-3">
            {["priya.raman@northwind.com", "elena.voss@northwind.com"].map((e) => (
              <div key={e} className="flex items-center gap-2"><Input defaultValue={e} className="flex-1" /><Badge variant="muted">Recruiter</Badge></div>
            ))}
            <Button variant="outline" className="w-full border-dashed"><Plus className="h-4 w-4" /> Add another</Button>
          </div>
        )}
        {step === 5 && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 text-success"><PartyPopper className="h-7 w-7" /></div>
            <p className="text-lg font-semibold">You're all set!</p>
            <p className="max-w-sm text-sm text-muted-foreground">Your organization is ready. Create your first job and start interviewing.</p>
          </div>
        )}
      </SectionCard>

      <div className="flex items-center justify-between">
        <Button variant="ghost" onClick={() => step > 0 && setStep(step - 1)} disabled={step === 0}><ArrowLeft className="h-4 w-4" /> Back</Button>
        <Button onClick={() => (isLast ? router.push("/dashboard") : setStep(step + 1))}>
          {isLast ? "Go to dashboard" : "Continue"} <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
