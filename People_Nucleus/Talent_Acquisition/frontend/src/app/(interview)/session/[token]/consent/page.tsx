"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { ShieldCheck, Video, Eye, Database, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { interviewApi } from "@/lib/api";
import { toast } from "sonner";

const TERMS = [
  { icon: Video, t: "Recording", d: "Your audio and video are recorded for evaluation of this interview." },
  { icon: Eye, t: "Integrity monitoring", d: "We check that you stay in frame and on screen. Activity is flagged for a human to review — never auto-rejected." },
  { icon: Database, t: "Data & retention", d: "Your data is stored securely and kept per the company's retention policy. You may request deletion at any time." },
];

export default function ConsentPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [agreed, setAgreed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  async function accept() {
    setBusy(true);
    try {
      await interviewApi.consent({ recording: true, privacy: true, integrity: true });
      router.push(`/session/${token}/device`);
    } catch {
      toast.error("Could not record your consent");
    } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-2xl rounded-3xl border border-white/15 bg-white/70 p-10 shadow-2xl backdrop-blur-2xl dark:bg-slate-900/60 sm:p-14">
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)] text-primary-foreground shadow-lg">
            <ShieldCheck className="h-8 w-8" />
          </div>
          <h1 className="mt-7 text-4xl font-semibold tracking-tight sm:text-5xl">Before we start</h1>
          <p className="mt-3 text-lg text-muted-foreground">
            Please read and agree to continue.
          </p>
        </div>

        <div className="mt-9 space-y-3">
          {TERMS.map((t) => (
            <div key={t.t} className="flex items-start gap-4 rounded-2xl border border-border/60 bg-muted/40 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <t.icon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-base font-medium">{t.t}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t.d}</p>
              </div>
            </div>
          ))}
        </div>

        <label className="mt-8 flex cursor-pointer items-center gap-3 rounded-2xl border border-border/60 bg-background/60 p-5">
          <Checkbox checked={agreed} onCheckedChange={(v: any) => setAgreed(!!v)} />
          <span className="text-[15px]">
            I understand and consent to being recorded and monitored for this interview.
          </span>
        </label>

        <Button
          size="lg"
          className="mt-6 h-14 w-full rounded-2xl text-base"
          disabled={!agreed || busy}
          onClick={accept}
        >
          {busy ? "Saving…" : "I agree — continue"} <ArrowRight className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );
}
