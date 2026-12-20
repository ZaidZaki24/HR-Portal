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
    <div className="verdict-resolve space-y-7">
      {/* ── Verdict: the fit score, the band, the one action, the one-liner ── */}
      <div className="flex flex-col gap-5 rounded-xl border border-border bg-muted/30 p-5 sm:flex-row sm:items-center">
        <ScoreRing value={score} size={92} label="fit score" animate />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={meta.badge} className="px-2.5 py-0.5 text-sm">{card.band_label}</Badge>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground">
              Recommended: <b className="text-foreground">{meta.word}</b>
            </span>
          </div>
          <p className="text-sm leading-relaxed text-foreground/90">{card.summary}</p>
          <p className="text-[11px] text-muted-foreground">
            Scored from the uploaded résumé against this job&apos;s description. Nothing typed into the apply form is used.
          </p>
        </div>
      </div>

      {/* ── Skills: matched vs. missing, side by side ─────────────────────── */}
      <section className="space-y-3">
        <SectionLabel>Skills check</SectionLabel>
        <div className="grid gap-3 sm:grid-cols-2">
          <SkillGroup icon={CheckCircle2} tone="text-success" title="Found in the résumé"
            items={card.matched_skills} chip="success" empty="None evidenced." />
          <SkillGroup icon={XCircle} tone="text-danger" title="Required but not found"
            items={card.missing_skills} chip="danger" empty="Nothing required was missing." />
        </div>
        {!!card.extra_skills?.length && (
          <SkillGroup title="Other skills the résumé shows"
            items={card.extra_skills} chip="muted" empty="" />
        )}
      </section>

      {/* ── Rubric: one card per criterion, score first, meta quiet ──────── */}
      <section className="space-y-3">
        <SectionLabel>How the fit score was built</SectionLabel>
        <div className="space-y-3">
          {card.criteria.map((c) => (
            <div key={c.key} className="rounded-xl border border-border p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold text-foreground">{c.label}</span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                  {c.score}<span className="text-xs font-normal text-muted-foreground"> / 100</span>
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full transition-all", barTone(c.score))}
                  style={{ width: `${Math.max(2, Math.min(100, c.score))}%` }} />
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Weight {c.weight}% · adds {c.weighted} points to the fit score
              </p>
              {c.assessment && <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{c.assessment}</p>}
              {!!c.evidence?.length && (
                <div className="mt-3 space-y-1.5 border-t border-border pt-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">From the résumé</p>
                  {c.evidence.map((e, i) => (
                    <blockquote key={i} className="border-l-2 border-primary/40 pl-2.5 text-[13px] italic leading-relaxed text-muted-foreground">
                      “{e}”
                    </blockquote>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* ── Flags ────────────────────────────────────────────────────────── */}
      {!!card.red_flags?.length && (
        <div className="rounded-xl border border-danger/30 bg-danger/5 p-4">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-danger">
            <Info className="h-4 w-4" /> Flags to check
          </p>
          <ul className="mt-2 space-y-1.5 pl-1">
            {card.red_flags.map((f, i) => (
              <li key={i} className="flex gap-2 text-sm text-muted-foreground">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-danger" />{f}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</h4>;
}

function SkillGroup({ icon: Icon, tone, title, items, chip, empty }: {
  icon?: any; tone?: string; title: string; items: string[]; chip: any; empty: string;
}) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className={cn("mb-2 flex items-center gap-1.5 text-xs font-medium", tone || "text-muted-foreground")}>
        {Icon && <Icon className="h-3.5 w-3.5" />}{title}
        {!!items?.length && <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{items.length}</span>}
      </p>
      {items?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {items.map((s) => <Badge key={s} variant={chip} className="font-normal">{s}</Badge>)}
        </div>
      ) : empty ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : null}
    </div>
  );
}
