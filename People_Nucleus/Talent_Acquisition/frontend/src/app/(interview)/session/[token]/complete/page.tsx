"use client";

import * as React from "react";
import { CheckCircle2, Mail, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/card";

export default function CompletePage() {
  // Set on the roles page when the candidate picks a role.
  const [role, setRole] = React.useState<{ title?: string } | null>(null);
  React.useEffect(() => {
    try {
      const raw = sessionStorage.getItem("moxiv_role");
      if (raw) setRole(JSON.parse(raw));
    } catch { /* ignore */ }
  }, []);

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <Card className="w-full max-w-lg p-10 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-success/10 text-success">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">Interview complete</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Thank you for completing your AI interview{role?.title ? ` for ${role.title}` : ""} at Jazz.
        </p>

        <div className="mt-6 space-y-2.5 rounded-xl border border-border bg-muted/40 p-4 text-left text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-success" /> Your responses have been submitted securely
          </div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-muted-foreground" /> Our AI is now evaluating your interview
          </div>
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-muted-foreground" /> The hiring team will be in touch by email
          </div>
        </div>

        <p className="mt-6 text-xs text-muted-foreground">
          You can safely close this window. There&apos;s nothing more you need to do.
        </p>
      </Card>
    </div>
  );
}
