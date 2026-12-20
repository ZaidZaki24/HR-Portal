"use client";
/**
 * Candidate 360 — one person across both systems.
 *
 * The screen neither Workable nor Moxiv can produce alone: every application
 * this person ever made, next to their AI interview scores. Matching is on
 * normalised email with phone as a fallback, and the basis is shown on screen
 * — after 15 years of self-entered contact details a wrong match is a real
 * possibility, and it should be visible rather than silently merged.
 */
import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft, Mail, Phone, MapPin, ExternalLink, Sparkles, Info,
} from "lucide-react";
import { useParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { workableApi } from "@/lib/api";

const day = (d: any) => (d ? String(d).slice(0, 10) : "—");

export default function Candidate360Page() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = React.useState<any>(null);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    workableApi.candidate(id).then(setD).catch((e) => setErr(String(e.message || e)));
  }, [id]);

  if (err) return <Card className="p-6 text-sm">{err}</Card>;
  if (!d) return <Card className="p-6 text-sm text-muted-foreground">Loading…</Card>;
  if (!d.found) return <Card className="p-6 text-sm">Candidate not found.</Card>;

  const c = d.candidate;
  const apps = d.applications || [];
  const ai = d.ai_interviews || [];

  return (
    <div className="space-y-5">
      <Link href="/workable/candidates"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All candidates
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{c.name || "Unnamed"}</h1>
          {c.headline && <p className="mt-1 text-muted-foreground">{c.headline}</p>}
          <div className="mt-3 flex flex-wrap gap-4 text-sm text-muted-foreground">
            {c.email && <span className="flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{c.email}</span>}
            {c.phone && <span className="flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" />{c.phone}</span>}
            {c.address && <span className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" />{c.address}</span>}
          </div>
        </div>
        {c.profile_url && (
          <a href={c.profile_url} target="_blank" rel="noreferrer"
             className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm hover:border-primary/40">
            Open in Workable <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <h2 className="font-medium">
            Applications <span className="text-muted-foreground">({apps.length})</span>
          </h2>
          <div className="mt-4 space-y-3">
            {apps.map((a: any) => (
              <div key={a.id} className="rounded-xl border border-border/60 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{a.job_title || "—"}</p>
                    <p className="text-xs text-muted-foreground">
                      Applied {day(a.created_at)}
                      {a.common_source && ` · via ${a.common_source}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{a.stage || "—"}</Badge>
                    {a.hired_at && (
                      <Badge className="bg-emerald-500/15 text-emerald-600">
                        Hired {day(a.hired_at)}
                      </Badge>
                    )}
                    {!a.hired_at && a.disqualified === 1 && (
                      <Badge className="bg-rose-500/15 text-rose-600">Rejected</Badge>
                    )}
                  </div>
                </div>
                {a.disqualification_reason && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Reason: {a.disqualification_reason}
                  </p>
                )}
              </div>
            ))}
          </div>
          {apps.length > 1 && (
            <p className="mt-4 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
              This person has applied {apps.length} times. Worth checking before
              re-screening them from scratch.
            </p>
          )}
        </Card>

        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-medium">
              <Sparkles className="h-4 w-4 text-primary" /> Moxiv AI interviews
            </h2>
            {ai.length ? (
              <div className="mt-4 space-y-3">
                {ai.map((r: any) => (
                  <div key={r.interview_id} className="rounded-xl border border-border/60 p-3">
                    <div className="flex items-baseline justify-between">
                      <span className="text-2xl font-semibold tabular-nums">
                        {r.overall_score != null ? Math.round(r.overall_score) : "—"}
                      </span>
                      <Badge variant="outline">{r.recommendation || "—"}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {r.job_title || "—"} · {day(r.evaluated_at)}
                    </p>
                    {r.integrity_score != null && (
                      <p className="text-xs text-muted-foreground">
                        Integrity {Math.round(r.integrity_score)}
                        {r.task_score ? ` · exercises ${Math.round(r.task_score)}` : ""}
                      </p>
                    )}
                    <Link href={`/evaluation/${r.interview_id}`}
                          className="mt-2 inline-block text-xs text-primary hover:underline">
                      Full report →
                    </Link>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                No AI interview on record for this person.
              </p>
            )}
          </Card>

          <Card className="p-4">
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Applications are grouped by {d.match?.on === "email" ? "email address" : "phone number"}
              {d.match?.value ? ` (${d.match.value})` : ""}. Contact details change over
              15 years, so this can under- or over-match.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
