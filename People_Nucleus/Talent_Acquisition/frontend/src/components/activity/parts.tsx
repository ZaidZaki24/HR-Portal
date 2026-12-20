"use client";

import * as React from "react";
import Link from "next/link";
import { Bot, ChevronDown, Copy, Check, User, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { When } from "./status";
import type { ActivityEvent, Problem } from "./types";

/** Raw details for support staff: closed by default, one click to copy. */
export function TechnicalDetails({ tech, title = "Technical details (for support)" }: {
  tech: { message?: string; reference?: string; agent_id?: string; at?: string | null; action?: string;
          meta?: Record<string, unknown> } | null | undefined;
  title?: string;
}) {
  const [copied, setCopied] = React.useState(false);
  if (!tech) return null;
  const bundle = [
    tech.reference && `Reference: ${tech.reference}`,
    tech.agent_id && `Assistant: ${tech.agent_id}`,
    tech.action && `Action: ${tech.action}`,
    tech.at && `When: ${new Date(tech.at).toISOString()}`,
    tech.message && `Message: ${tech.message}`,
    tech.meta && Object.keys(tech.meta).length ? `Details: ${JSON.stringify(tech.meta)}` : "",
  ].filter(Boolean).join("\n");
  async function copy() {
    try {
      await navigator.clipboard.writeText(bundle);
      setCopied(true); setTimeout(() => setCopied(false), 1800);
      toast.success("Copied for support");
    } catch { toast.error("Couldn't copy. Select the text and copy it instead."); }
  }
  return (
    <details className="group rounded-lg border border-border/70 bg-muted/40 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <Wrench className="h-3.5 w-3.5" aria-hidden /> {title}
        <ChevronDown className="ml-auto h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-2 border-t border-border/70 px-3 py-2.5">
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground">{bundle}</pre>
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy for support
        </Button>
      </div>
    </details>
  );
}

/** What happened, what it affects, what to do, and who: the review's four questions. */
export function ProblemCallout({ p, agent, compact }: { p: Problem; agent?: string; compact?: boolean }) {
  const blocking = p.severity === "blocking";
  return (
    <div className={cn(
      "rounded-xl border-l-4 px-4 py-3",
      blocking ? "border-danger bg-danger/[0.07]" : "border-warning bg-warning/[0.08]",
    )}>
      {agent && <p className="text-xs font-semibold text-muted-foreground">{agent}</p>}
      <p className="text-sm font-semibold text-foreground">{p.what_happened}</p>
      {!compact && <p className="mt-1 text-sm text-muted-foreground">{p.what_it_affects}</p>}
      <p className="mt-2 text-sm"><span className="font-semibold">What to do: </span>{p.what_to_do}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-background px-2.5 py-1 text-xs font-medium ring-1 ring-border">
          Who: {p.who_label}
        </span>
        {p.action && (
          <Button asChild size="sm" variant={blocking ? "destructive" : "default"}>
            <Link href={p.action.href}>{p.action.label}</Link>
          </Button>
        )}
        {p.last_seen && <span className="text-xs text-muted-foreground">Last seen <When iso={p.last_seen} /></span>}
      </div>
      {!compact && <div className="mt-3"><TechnicalDetails tech={p.technical} /></div>}
    </div>
  );
}

const OUTCOME = {
  done: { label: "Done", cls: "bg-success/10 text-success" },
  failed: { label: "Failed", cls: "bg-danger/10 text-danger" },
  needs_review: { label: "To review", cls: "bg-warning/10 text-[hsl(var(--warning))]" },
  info: { label: "Note", cls: "bg-muted text-muted-foreground" },
} as const;

/** One line of the trail. Failed and to-review lines say what to do right there. */
export function ActivityRow({ e, areaLabel }: { e: ActivityEvent; areaLabel?: string }) {
  const [open, setOpen] = React.useState(false);
  const o = OUTCOME[e.outcome] || OUTCOME.info;
  const bad = e.outcome === "failed" || e.outcome === "needs_review";
  const isAgent = e.source !== "person";
  return (
    <li className={cn(
      "relative rounded-lg py-2.5 pl-3 pr-2",
      e.outcome === "failed" && "border-l-4 border-danger bg-danger/[0.05]",
      e.outcome === "needs_review" && "border-l-4 border-warning bg-warning/[0.05]",
    )}>
      <div className="flex items-start gap-3">
        <span className={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          isAgent ? "bg-primary/10 text-primary" : "bg-muted text-foreground",
        )} aria-hidden>
          {isAgent ? <Bot className="h-4 w-4" /> : initials(e.actor.name) || <User className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-foreground">
            <span className="font-semibold">{e.actor.name}</span>
            <span className="text-muted-foreground"> · {e.actor.role_label || (isAgent ? "Assistant" : "")}</span>
          </p>
          <p className="mt-0.5 break-words text-sm text-foreground">
            {e.message}
            {e.subject?.href && e.subject.label && !e.message.includes(e.subject.label) && (
              <> · <Link className="font-medium text-primary underline-offset-2 hover:underline" href={e.subject.href}>{e.subject.label}</Link></>
            )}
          </p>
          {bad && e.problem && (
            <div className="mt-1.5 space-y-1.5">
              <p className="text-sm"><span className="font-semibold">What to do: </span>{e.problem.what_to_do}</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-background px-2.5 py-0.5 text-xs font-medium ring-1 ring-border">Who: {e.problem.who_label}</span>
                {e.problem.action && (
                  <Button asChild size="sm" variant="outline" className="h-7"><Link href={e.problem.action.href}>{e.problem.action.label}</Link></Button>
                )}
              </div>
            </div>
          )}
          {(e.repeats || 1) > 1 && (
            <p className="mt-1 text-xs font-medium text-muted-foreground">
              Happened {e.repeats} times, first <When iso={e.first_at} />. Shown once.
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <When iso={e.at} />
            {areaLabel && <span className="rounded-full bg-muted px-2 py-0.5">{areaLabel}</span>}
            {e.job_title && <span>{e.job_title}</span>}
            {e.technical && (
              <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
                className="rounded underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {open ? "Hide details" : "Details"}
              </button>
            )}
          </div>
          {open && e.technical && <div className="mt-2"><TechnicalDetails tech={e.technical} /></div>}
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold", o.cls)}>{o.label}</span>
      </div>
    </li>
  );
}

function initials(name?: string) {
  const n = (name || "").split("@")[0].replace(/[._-]+/g, " ").trim();
  return n.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("");
}
