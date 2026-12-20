"use client";

/**
 * ATS Screening Scorecard — the auditable "why" behind a candidate's fit score.
 *
 * Renders exactly what the Screening Agent stored on the candidate: the weighted
 * rubric, per-criterion sub-scores with evidence quoted from the résumé, the
 * matched/missing skills, red flags, and the decision band. Every number here is
 * grounded in the uploaded résumé versus the job description — nothing the
 * candidate typed into the apply form is scored.
 */

import * as React from "react";
import { FileWarning, CheckCircle2, XCircle, Info } from "lucide-react";
import { ScoreRing } from "@/components/shared/score-ring";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Criterion = {
  key: string; label: string; weight: number; score: number;
  weighted: number; assessment: string; evidence: string[];
};
export type Scorecard = {
  status: "scored" | "no_resume" | "unreadable";
  score: number | null;
  band: string; band_label: string; recommendation: string;
  summary: string; criteria: Criterion[];
  matched_skills: string[]; missing_skills: string[]; extra_skills: string[];
  red_flags: string[];
  deterministic_skill_match?: number | null;
  engine?: string; provider?: string; scored_at?: string;
  weights?: Record<string, number>;
};

const BAND: Record<string, { badge: any; ring: string; word: string }> = {
  STRONG:     { badge: "success", ring: "text-success", word: "Advance" },
  GOOD:       { badge: "default", ring: "text-primary", word: "Advance" },
  PARTIAL:    { badge: "warning", ring: "text-[hsl(var(--warning))]", word: "Recruiter review" },
  LOW:        { badge: "danger",  ring: "text-danger", word: "Reject" },
  NO_RESUME:  { badge: "muted",   ring: "text-muted-foreground", word: "Needs résumé" },
  UNREADABLE: { badge: "muted",   ring: "text-muted-foreground", word: "Needs review" },
};

const barTone = (v: number) =>
  v >= 75 ? "bg-success" : v >= 60 ? "bg-primary" : v >= 45 ? "bg-[hsl(var(--warning))]" : "bg-danger";

export function ScreeningScorecard({ card }: { card?: Scorecard | null }) {
  if (!card) {
    return (
      <p className="py-3 text-sm text-muted-foreground">
        Not screened yet. The Screening Agent scores every new application against the job description automatically.
      </p>
    );
  }

  // No résumé / unreadable — data problem, routed to a human, never a rejection.
  if (card.status !== "scored") {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4">
        <FileWarning className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--warning))]" />
        <div>
          <p className="text-sm font-medium">Could not screen automatically</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{card.summary}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Routed to recruiter review — a missing or unreadable résumé is never auto-rejected.
          </p>
        </div>
      </div>
    );
  }

  const meta = BAND[card.band] || BAND.PARTIAL;
  const score = Math.round(card.score ?? 0);

  return (
    <div className="verdict-resolve space-y-5">
      {/* Verdict header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <ScoreRing value={score} size={84} label="fit" animate />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={meta.badge}>{card.band_label}</Badge>
            <span className="text-xs text-muted-foreground">
              Recommended action: <b className="text-foreground">{meta.word}</b>
            </span>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">{card.summary}</p>
        </div>
      </div>

      {/* Skills at a glance */}
      <div className="grid gap-3 sm:grid-cols-2">
        <SkillGroup icon={CheckCircle2} tone="text-success" title="Matched skills"
          items={card.matched_skills} chip="success" empty="None evidenced." />
        <SkillGroup icon={XCircle} tone="text-danger" title="Missing / required-but-not-found"
          items={card.missing_skills} chip="danger" empty="Nothing required was missing." />
      </div>
      {!!card.extra_skills?.length && (
        <SkillGroup title="Additional skills the résumé shows"
          items={card.extra_skills} chip="muted" empty="" />
      )}

      {/* Rubric breakdown */}
      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Rubric — résumé vs. job description
        </p>
        <div className="space-y-3">
          {card.criteria.map((c) => (
            <div key={c.key} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">{c.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  <b className="tabular text-foreground">{c.score}</b>/100 · weight {c.weight}% ·
                  contributes <b className="tabular text-foreground">{c.weighted}</b>
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full transition-all", barTone(c.score))}
                  style={{ width: `${Math.max(2, Math.min(100, c.score))}%` }} />
              </div>
              {c.assessment && <p className="mt-2 text-sm text-muted-foreground">{c.assessment}</p>}
              {!!c.evidence?.length && (
                <ul className="mt-1.5 space-y-1">
                  {c.evidence.map((e, i) => (
                    <li key={i} className="flex gap-1.5 text-xs text-muted-foreground">
                      <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-border" />
                      <span className="italic">“{e}”</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Red flags */}
      {!!card.red_flags?.length && (
        <div className="rounded-lg border border-danger/30 bg-danger/5 p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-danger">
            <Info className="h-3.5 w-3.5" /> Flags to check
          </p>
          <ul className="mt-1.5 space-y-1">
            {card.red_flags.map((f, i) => (
              <li key={i} className="text-sm text-muted-foreground">• {f}</li>
            ))}
          </ul>
        </div>
      )}

    </div>
  );
}

function SkillGroup({ icon: Icon, tone, title, items, chip, empty }: {
  icon?: any; tone?: string; title: string; items: string[]; chip: any; empty: string;
}) {
  return (
    <div>
      <p className={cn("mb-1.5 flex items-center gap-1.5 text-xs font-medium", tone || "text-muted-foreground")}>
        {Icon && <Icon className="h-3.5 w-3.5" />}{title}
      </p>
      {items?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {items.map((s) => <Badge key={s} variant={chip}>{s}</Badge>)}
        </div>
      ) : empty ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : null}
    </div>
  );
}
