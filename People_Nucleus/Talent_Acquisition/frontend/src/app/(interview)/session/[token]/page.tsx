"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Video, Clock, ShieldCheck, Sparkles, ArrowRight, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function WaitingRoomPage() {
  const { token } = useParams<{ token: string }>();
  const [job, setJob] = React.useState<{ title?: string; total?: number }>({});

  React.useEffect(() => {
    const cached = sessionStorage.getItem("moxiv_role");
    if (cached) setJob(JSON.parse(cached));
  }, []);

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-2xl rounded-3xl border border-white/15 bg-white/70 p-10 text-center shadow-2xl backdrop-blur-2xl dark:bg-slate-900/60 sm:p-14">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)] text-primary-foreground shadow-lg">
          <Video className="h-8 w-8" />
        </div>

        <h1 className="mt-7 text-4xl font-semibold tracking-tight sm:text-5xl">
          Your interview is ready
        </h1>
        <p className="mt-3 text-lg text-muted-foreground">
          {job.title ?? "Your role"} · Jazz
        </p>

        <div className="mt-9 grid gap-3 text-left sm:grid-cols-2">
          {[
            { icon: ListChecks, t: `${job.total ?? 12} questions`, d: "Adaptive — tailored to your CV" },
            { icon: Clock, t: "~25 minutes", d: "Take your time on each answer" },
            { icon: Sparkles, t: "AI avatar", d: "Speaks each question aloud" },
            { icon: ShieldCheck, t: "Monitored", d: "Stay in frame & full screen" },
          ].map((f) => (
            <div key={f.t} className="flex items-start gap-3 rounded-2xl border border-border/60 bg-muted/40 p-4">
              <f.icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div>
                <p className="font-medium">{f.t}</p>
                <p className="text-sm text-muted-foreground">{f.d}</p>
              </div>
            </div>
          ))}
        </div>

        <Button size="lg" className="mt-9 h-14 w-full rounded-2xl text-base" asChild>
          <Link href={`/session/${token}/consent`}>
            Begin <ArrowRight className="h-5 w-5" />
          </Link>
        </Button>
      </div>
    </div>
  );
}
