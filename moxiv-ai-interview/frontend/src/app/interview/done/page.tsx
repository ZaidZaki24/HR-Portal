"use client";

import * as React from "react";
import { CheckCircle2, Mail, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/card";
import { candidateSession } from "@/lib/api";

export default function DonePage() {
  const [who, setWho] = React.useState<{ name?: string; role?: string }>({});

  React.useEffect(() => {
    const s = candidateSession.get();
    if (s) setWho({ name: s.candidate_name, role: s.role_title });
    // The session has done its job. Clearing it means Back can't reopen the room.
    candidateSession.clear();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <Card className="w-full max-w-lg p-10 text-center shadow-xl">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-success/10 text-success">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">
          {who.name ? `Thank you, ${who.name.split(" ")[0]}!` : "Interview complete"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your interview{who.role ? ` for ${who.role}` : ""} has been submitted.
        </p>

        <div className="mt-6 space-y-2.5 rounded-xl border border-border bg-muted/40 p-4 text-left text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-success" /> Your answers and recording were saved securely
          </div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-muted-foreground" /> The AI is evaluating your interview now
          </div>
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-muted-foreground" /> The hiring team will contact you by email
          </div>
        </div>

        <p className="mt-6 text-xs text-muted-foreground">
          You can close this window now — there&apos;s nothing more you need to do.
        </p>
      </Card>
    </div>
  );
}
