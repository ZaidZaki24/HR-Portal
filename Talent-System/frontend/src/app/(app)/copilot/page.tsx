"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bot,
  Send,
  Sparkles,
  Mic,
  Plus,
  Users,
  TrendingUp,
  FileText,
  ArrowRight,
} from "lucide-react";
import { SectionCard } from "@/components/shared/section-card";
import { UserCell } from "@/components/shared/user-cell";
import { ScorePill } from "@/components/shared/score-ring";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Empty, RowsSkeleton, CountUp } from "@/components/premium/states";
import { useJobs } from "@/hooks/use-jobs";
import { cn } from "@/lib/utils";
import { copilotApi } from "@/lib/api";

interface Msg { role: "user" | "ai"; content: React.ReactNode; }

const suggestions = [
  "Show me the top 5 candidates",
  "Who is a strong hire?",
  "Summarize completed interviews",
  "Why was the top candidate recommended?",
];

export default function CopilotPage() {
  /*
   * Context panels read the real pipeline.
   *
   * These were fixtures: an invented top candidate, and hardcoded "6 open jobs
   * / 742 active candidates / 58 interviews this week" counters. A Copilot whose
   * sidebar disagrees with the Candidates screen is worse than one with no
   * sidebar — it makes the assistant look like it is reasoning over fake data.
   */
  const cands = useQuery({
    queryKey: ["candidates"],
    queryFn: () => api<any[]>("/candidates"),
  });
  const jobsQ = useJobs();
  const intvQ = useQuery({ queryKey: ["interviews"], queryFn: () => api<any[]>("/interviews") });

  const scored = (cands.data ?? [])
    .filter((c) => c.overall_score != null)
    .sort((a, b) => (b.overall_score ?? 0) - (a.overall_score ?? 0));
  const best = scored[0];
  const openJobs = (jobsQ.data ?? []).filter(
    (j) => String(j.status ?? "").toUpperCase() === "OPEN").length;

  const [messages, setMessages] = React.useState<Msg[]>([
    {
      role: "ai",
      content: (
        <p>
          I&apos;m your Talent Copilot. I can rank candidates, compare finalists,
          explain evaluations, and summarise pipeline activity. What would you
          like to know?
        </p>
      ),
    },
  ]);
  const [input, setInput] = React.useState("");
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // Live: routes the question to the backend copilot (grounded in real
  // candidate data). Falls back to a friendly message if the backend errors.
  const ask = async (q: string) => {
    if (!q.trim()) return;
    setMessages((m) => [...m, { role: "user", content: q }, { role: "ai", content: <span className="text-muted-foreground">Thinking…</span> }]);
    setInput("");
    try {
      const r: any = await copilotApi.query(q);
      const answer = <p className="whitespace-pre-wrap">{r.answer || "No answer."}</p>;
      setMessages((m) => [...m.slice(0, -1), { role: "ai", content: answer }]);
    } catch {
      setMessages((m) => [...m.slice(0, -1), { role: "ai", content: <p>I couldn't reach the evaluation data just now. Try again in a moment.</p> }]);
    }
  };

  return (
    <div className="grid h-[calc(100vh-8.5rem)] grid-cols-1 gap-6 lg:grid-cols-3">
      {/* Chat */}
      <div className="flex flex-col lg:col-span-2">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[hsl(316_74%_36%)] to-primary text-primary-foreground shadow-sm"><Bot className="h-5 w-5" /></div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">AI Recruiter Copilot</h1>
            <p className="text-sm text-muted-foreground">Grounded in your live hiring data</p>
          </div>
          <Badge variant="secondary" className="ml-auto gap-1"><Sparkles className="h-3 w-3" /> Beta</Badge>
        </div>

        <Card className="flex min-h-0 flex-1 flex-col">
          <div ref={scrollRef} className="flex-1 space-y-5 overflow-y-auto p-5">
            {messages.map((m, i) => (
              <div key={i} className={cn("flex gap-3", m.role === "user" && "flex-row-reverse")}>
                <div className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold", m.role === "ai" ? "bg-secondary/15 text-secondary" : "bg-primary text-primary-foreground")}>
                  {m.role === "ai" ? <Bot className="h-4 w-4" /> : "ML"}
                </div>
                <div className={cn("max-w-[80%] rounded-2xl px-4 py-2.5 text-sm", m.role === "ai" ? "bg-muted" : "bg-primary text-primary-foreground")}>
                  {m.content}
                </div>
              </div>
            ))}
          </div>

          {messages.length <= 1 && (
            <div className="flex flex-wrap gap-2 px-5 pb-3">
              {suggestions.map((s) => (
                <button key={s} onClick={() => ask(s)} className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-muted">
                  {s}
                </button>
              ))}
            </div>
          )}

          <div className="border-t border-border p-3">
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="icon"><Plus className="h-4 w-4" /></Button>
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && ask(input)}
                placeholder="Ask about candidates, jobs, or interviews…"
                className="flex-1"
              />
              <Button variant="ghost" size="icon"><Mic className="h-4 w-4" /></Button>
              <Button size="icon" onClick={() => ask(input)}><Send className="h-4 w-4" /></Button>
            </div>
          </div>
        </Card>
      </div>

      {/* Context panel */}
      <div className="hidden space-y-5 lg:block">
        <SectionCard title="Context" description="What the Copilot can see">
          <div className="space-y-2 text-sm">
            {([
              [openJobs, "open roles", Users],
              [(cands.data ?? []).length, "candidates", Users],
              [(intvQ.data ?? []).length, "interviews", TrendingUp],
            ] as const).map(([v, l, Icon]: any) => (
              <div key={l} className="flex items-center gap-3 rounded-lg bg-muted/50 p-2.5">
                <Icon className="h-4 w-4 text-muted-foreground" />
                <span>
                  <b><CountUp value={v} /></b>{" "}
                  <span className="text-muted-foreground">{l}</span>
                </span>
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard title="Highest scoring">
          {cands.isLoading ? (
            <RowsSkeleton rows={1} />
          ) : best ? (
            <Link href={`/candidates/${best.candidate_id}`} className="block space-y-3">
              <UserCell name={best.name} subtitle={best.job_title || "—"} />
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Overall score</span>
                <ScorePill value={Math.round(best.overall_score)} />
              </div>
              {best.recommendation && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Recommendation</span>
                  <Badge variant="muted">
                    {String(best.recommendation).replace(/_/g, " ").toLowerCase()}
                  </Badge>
                </div>
              )}
            </Link>
          ) : (
            <Empty compact title="No scored candidates"
                   hint="Rankings appear once an interview has been evaluated." />
          )}
        </SectionCard>

        <SectionCard title="Pipeline now">
          {/* Derived from the same queries as the rest of the app, so these
              lines can never contradict the Candidates or Interviews screens. */}
          <div className="space-y-2 text-sm text-muted-foreground">
            <p className="flex gap-2">
              <FileText className="h-4 w-4 shrink-0" />
              {scored.length} of {(cands.data ?? []).length} candidates have been evaluated.
            </p>
            <p className="flex gap-2">
              <FileText className="h-4 w-4 shrink-0" />
              {(intvQ.data ?? []).filter((i: any) => i.status === "COMPLETED").length} interviews completed.
            </p>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
