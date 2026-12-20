"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ClipboardList, ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

const rules = [
  "The interview is conducted by an AI avatar that adapts questions to your answers.",
  "Stay in frame and keep your face visible throughout the session.",
  "Do not switch tabs, windows, or use external help — this is monitored.",
  "You may ask the avatar to repeat or clarify a question at any time.",
  "Your responses are transcribed and evaluated against the role's competencies.",
];

export default function InstructionsPage() {
  const { token } = useParams<{ token: string }>();
  const [agreed, setAgreed] = React.useState(false);
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <Card className="w-full max-w-lg p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary/10 text-secondary"><ClipboardList className="h-7 w-7" /></div>
        <h1 className="mt-5 text-center text-2xl font-semibold tracking-tight">Before you begin</h1>
        <p className="mt-1 text-center text-sm text-muted-foreground">Please read and accept the interview guidelines.</p>
        <ul className="mt-6 space-y-3">
          {rules.map((r, i) => (
            <li key={i} className="flex gap-3 text-sm"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{i + 1}</span>{r}</li>
          ))}
        </ul>
        <label className="mt-6 flex items-start gap-2.5 rounded-lg border border-border p-3 text-sm">
          <Checkbox checked={agreed} onCheckedChange={(v) => setAgreed(!!v)} className="mt-0.5" />
          I consent to being recorded and monitored for integrity, and agree to the privacy notice.
        </label>
        <Button className="mt-6 w-full" size="lg" disabled={!agreed} asChild={agreed}>
          {agreed ? <Link href={`/session/${token}/live`}>Start interview <ArrowRight className="h-4 w-4" /></Link> : <span>Start interview</span>}
        </Button>
      </Card>
    </div>
  );
}
