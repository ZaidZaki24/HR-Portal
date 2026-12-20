"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowRight, History, Lightbulb, CircleCheck, TriangleAlert } from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  ErrorState,
  LinkButton,
  PageHeader,
  Progress,
  Spinner,
  useToast,
} from "./ui";
import { PreparingDial } from "./PreparingDial";
import { RatingWheel } from "./assessment/RatingWheel";
import { QuestionView, initialAnswer, isComplete, selfSubmitting } from "./assessment/QuestionView";
import { Burst, ScoreRing } from "./assessment/motion";
import { QuestionTimer } from "./assessment/QuestionTimer";
import {
  ProctorBlocker,
  ProctorRules,
  ProctorWarning,
  enterFullscreen,
  exitFullscreen,
  useProctor,
} from "./assessment/Proctor";
import { INTEGRITY_LABEL, SERIOUS, type IntegrityKind } from "@/lib/integrity";
import { planSitting } from "@/lib/assessment";
import { PASS_SCORE, type PublicItem, type Reveal } from "@/lib/question-scoring";
import { LEVELS, PROFICIENCY_FRAMEWORK, type ProficiencyLevel as Level } from "@/lib/types";
import type {
  AssessmentRun,
  Competency,
  CompetencyEvaluation,
  ProficiencyLevel,
  QuestionAnswer,
} from "@/lib/types";

/** Colour for a sub-skill standing. Never the only signal — the word shows too. */
const STANDING_TONE = {
  solid: "success",
  partial: "warning",
  weak: "danger",
  unproven: "neutral",
} as const;

/* ==================================================================== *
 * Sitting the diagnostic.
 *
 * Three states, and no choices to make: start, answer, read the diagnosis.
 * There is no self-rating — the candidate's level is measured from how they
 * answer, not from a number they pick first. Which competencies are measured
 * is not their decision either: they come from the job role their
 * administrator assigned, so the measurement is against the framework rather
 * than against whatever someone felt like being tested on.
 * ==================================================================== */

type Phase = "intro" | "preparing" | "assess" | "results";

interface Graded {
  score: number;
  feedback?: string;
  expected?: string;
  reveal: Reveal;
  /** The clock ran out on this one. */
  timedOut?: boolean;
}

/** Rough minutes per question by tier, for the estimate on the intro screen. */
const MINUTES = { text: 1.5, activity: 2.5, simulation: 3 } as const;

interface Status {
  preparing: string[];
  ready: string[];
  canBegin: boolean;
  done: boolean;
  error?: string;
}

export function AssessmentRunner({
  competencies,
  targets,
  roleName,
  hasHistory,
  request,
  mode = "measure",
  sittingsAfter = 0,
  latest,
}: {
  /** The latest measuring result, shown on the start screen so it can be viewed again. */
  latest?: {
    id: string;
    createdAt: string;
    results: { competencyId: string; name: string; measuredLevel: Level; selfRated?: Level }[];
  };
  /** Exactly the competencies this candidate's role requires. */
  competencies: Competency[];
  targets: Record<string, ProficiencyLevel>;
  roleName?: string;
  /** What this sitting measures (v2.0 C-42) or which plan stage it checks (C-52). */
  request?: { scope?: string; skillId?: string; checkpoint?: { planId: string; phase: string } };
  mode?: "measure" | "checkpoint";
  /** Sittings still needed after this one for a full role measure. */
  sittingsAfter?: number;
  /** Whether there is anything on the previous-attempts page to link to. */
  hasHistory: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const byId = new Map(competencies.map((c) => [c.id, c]));

  const [phase, setPhase] = useState<Phase>("intro");
  const [status, setStatus] = useState<Status | null>(null);

  const [item, setItem] = useState<PublicItem | null>(null);
  const [answer, setAnswer] = useState<QuestionAnswer>({});
  const [graded, setGraded] = useState<Graded | null>(null);
  // This question's clock: the server says how long is left; the deadline is
  // that, from now — so a refresh resumes the countdown rather than resetting it.
  const [clock, setClock] = useState<{ deadline: number; limit: number } | null>(null);
  const [progress, setProgress] = useState({ answered: 0, total: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<AssessmentRun | null>(null);
  // The sub-skill diagnosis lands after the results do — the levels are
  // arithmetic and instant, the agent's reading takes about forty seconds.
  const [evaluation, setEvaluation] = useState<CompetencyEvaluation[]>([]);
  const [evaluating, setEvaluating] = useState(false);

  // Before a measuring sitting the candidate rates themselves on each skill.
  const [ratings, setRatings] = useState<Record<string, Level>>({});
  const asksRating = mode === "measure";
  const allRated = !asksRating || competencies.every((c) => ratings[c.id]);

  // Proctoring.
  const [accepted, setAccepted] = useState(false);
  const [resumable, setResumable] = useState<{ answered: number; total: number } | null>(null);
  const [warning, setWarning] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const violationsSeen = useRef(0);

  const shownAt = useRef<number>(Date.now());
  // The answer as it stands, for the timer to submit at zero.
  const latestAnswer = useRef<QuestionAnswer>({});
  latestAnswer.current = answer;
  const liveRegion = useRef<HTMLDivElement>(null);

  const post = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch("/api/assessment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      throw Object.assign(new Error(String(data.error ?? "Something went wrong.")), { data });
    }
    return data;
  }, []);

  /** Scores what was answered and shows the results — the normal end, or an early one. */
  const finishNow = useCallback(async () => {
    try {
      const finished = await post({ action: "finish" });
      const scored = finished.run as AssessmentRun;
      setRun(scored);
      setEvaluation(scored.evaluation ?? []);
      setEvaluating(Boolean(finished.evaluating));
      setPhase("results");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The assessment could not be finished.");
    }
  }, [post, router]);

  /** A paper ended for integrity, from any response that says so. */
  const endedByServer = useCallback(
    (e: unknown) => {
      const data = (e as { data?: Record<string, unknown> })?.data;
      if (!data?.terminated) return false;
      setEnded(true);
      setWarning(null);
      void finishNow();
      return true;
    },
    [finishNow],
  );

  const reportIntegrity = useCallback(
    async (kind: IntegrityKind) => {
      try {
        const data = await post({ action: "integrity", kind });
        const violations = Number(data.violations ?? 0);
        if (data.terminated) {
          setEnded(true);
          setWarning(null);
          await finishNow();
        } else if (SERIOUS.includes(kind) && violations > violationsSeen.current) {
          setWarning(violations);
        }
        violationsSeen.current = Math.max(violationsSeen.current, violations);
      } catch (e) {
        endedByServer(e);
      }
    },
    [post, finishNow, endedByServer],
  );

  const proctor = useProctor({ enabled: phase === "assess" && !ended, onEvent: (k) => void reportIntegrity(k) });

  // Leave fullscreen once the paper is over.
  useEffect(() => {
    if (phase === "results") void exitFullscreen();
  }, [phase]);

  // A paper already in progress — the page was reloaded or reopened — is
  // resumed, not restarted.
  useEffect(() => {
    void (async () => {
      try {
        const data = await post({ action: "status" });
        if (!data.active) return;
        violationsSeen.current = Number(data.violations ?? 0);
        if (data.started) {
          setResumable({ answered: Number(data.answered ?? 0), total: Number(data.total ?? 0) });
        } else {
          setStatus(data as unknown as Status);
          setPhase("preparing");
        }
      } catch {
        /* nothing in progress */
      }
    })();
  }, [post]);

  const resume = async () => {
    setBusy(true);
    setError(null);
    await enterFullscreen();
    try {
      const data = await post({ action: "resume" });
      violationsSeen.current = Number(data.violations ?? 0);
      if (data.terminated) {
        setEnded(true);
        await finishNow();
        return;
      }
      setProgress({ answered: Number(data.answered ?? 0), total: Number(data.total ?? 0) });
      setPhase("assess");
      if (Number(data.violations ?? 0) > 0) setWarning(Number(data.violations));
      void fetchNext();
    } catch (e) {
      if (!endedByServer(e)) setError(e instanceof Error ? e.message : "The assessment could not be resumed.");
    } finally {
      setBusy(false);
    }
  };

  /* ------------------------- preparation ------------------------- */

  const begin = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await post({ action: "start", ...(request ?? {}), ...(asksRating ? { selfRatings: ratings } : {}) });
      setProgress({ answered: 0, total: Number(data.total) || 0 });
      setStatus({
        preparing: (data.preparing as string[]) ?? [],
        ready: [],
        canBegin: false,
        done: false,
      });
      setPhase("preparing");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The assessment could not be started.");
    } finally {
      setBusy(false);
    }
  };

  // Poll while the paper is being written. Items are authored per candidate,
  // which takes a little over a minute per competency, so this is a real
  // wait and the UI names what it is waiting for rather than spinning.
  useEffect(() => {
    if (phase !== "preparing") return;
    let cancelled = false;

    const tick = async () => {
      try {
        const data = (await post({ action: "status" })) as unknown as Status & { active: boolean };
        if (cancelled) return;
        if (!data.active) {
          setPhase("intro");
          return;
        }
        setStatus(data);
        // Cleared again when a stopped paper resumes (e.g. after a key is fixed).
        setError(data.error ?? null);
      } catch {
        // A dropped poll is not a failed assessment — the job continues
        // server-side and the next tick picks it up.
      }
    };

    void tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [phase, post]);

  // Poll for the diagnosis. Cheap, and it stops as soon as it lands.
  useEffect(() => {
    if (!evaluating || !run) return;
    let cancelled = false;

    const tick = async () => {
      try {
        const data = await post({ action: "evaluation", runId: run.id });
        if (cancelled) return;
        if (data.evaluation) {
          setEvaluation(data.evaluation as CompetencyEvaluation[]);
          setEvaluating(false);
        } else if (!data.pending) {
          setEvaluating(false);
        }
      } catch {
        /* next tick */
      }
    };

    void tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [evaluating, run, post]);

  /* --------------------------- answering -------------------------- */

  const fetchNext = useCallback(async () => {
    setBusy(true);
    setGraded(null);
    setItem(null);
    try {
      // Questions are written while the candidate answers. Usually the next
      // one is ready; when it is not, wait — and after a long wait the server
      // serves an approved bank question instead of leaving them stuck.
      const waitingSince = Date.now();
      for (let attempt = 0; attempt < 200; attempt++) {
        const data = await post({ action: "next", waited: Math.round((Date.now() - waitingSince) / 1000) });
        if (data.progress) setProgress(data.progress as { answered: number; total: number });
        if (data.item) {
          const next = data.item as PublicItem;
          const limit = Number(data.timeLimit) || 0;
          const leftSeconds = data.timeLeft === undefined ? limit : Number(data.timeLeft);
          setClock(limit ? { limit, deadline: Date.now() + leftSeconds * 1000 } : null);
          setItem(next);
          setAnswer(initialAnswer(next));
          shownAt.current = Date.now();
          return;
        }
        if (data.done) break;
        await new Promise((r) => setTimeout(r, 2500));
      }

      await finishNow();
    } catch (e) {
      if (!endedByServer(e)) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }, [post, finishNow, endedByServer]);

  const submitAnswer = useCallback(
    async (override?: QuestionAnswer, opts?: { timedOut?: boolean }) => {
      if (!item || graded) return;
      const given = override ?? answer;
      setBusy(true);
      try {
        const data = await post({
          action: "grade",
          itemId: item.id,
          answer: given,
          seconds: Math.max(1, Math.round((Date.now() - shownAt.current) / 1000)),
          timedOut: opts?.timedOut ?? false,
        });
        const result: Graded = {
          score: Number(data.score ?? 0),
          feedback: data.feedback ? String(data.feedback) : undefined,
          expected: data.expected ? String(data.expected) : undefined,
          reveal: data.reveal as Reveal,
          timedOut: Boolean(data.timedOut),
        };
        setAnswer(given);
        setGraded(result);
        setProgress((p) => ({ ...p, answered: p.answered + 1 }));
        if (liveRegion.current) {
          liveRegion.current.textContent = `Scored ${Math.round(result.score * 100)} percent.`;
        }
      } catch (e) {
        if (!endedByServer(e)) setError(e instanceof Error ? e.message : "That answer could not be submitted.");
      } finally {
        setBusy(false);
      }
    },
    [item, graded, answer, post, endedByServer],
  );

  const errorBanner = error ? (
    <Callout tone="danger" className="mb-5" icon={<TriangleAlert size={15} />}>
      {error}
    </Callout>
  ) : null;

  /* =============================== INTRO =========================== */

  if (phase === "intro") {
    const plan = planSitting(competencies.length, mode);
    const minutes = Math.round(
      (plan.tiers.text * MINUTES.text + plan.tiers.activity * MINUTES.activity + plan.tiers.simulation * MINUTES.simulation) / 5,
    ) * 5;
    const left = competencies.filter((c) => !ratings[c.id]).length;
    const rating = asksRating && !resumable;
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Assessment"
          title={mode === "checkpoint" ? "Stage checkpoint" : "Measure where you stand"}
          description={`${competencies.length} ${competencies.length === 1 ? "skill" : "skills"}${roleName ? ` for ${roleName}` : ""} · ${plan.total} questions · about ${minutes} min`}
          actions={
            hasHistory ? (
              <LinkButton href="/assessments/attempts" variant="secondary">
                <History size={15} /> Previous attempts
              </LinkButton>
            ) : undefined
          }
        />

        {errorBanner}

        {latest && mode === "measure" && !resumable ? (
          <Card className="p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="text-title font-semibold">Your latest result</h2>
              <span className="text-label text-muted">
                {new Date(latest.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              </span>
            </div>
            <ul className="mt-3 divide-y divide-rule-soft">
              {latest.results.map((r) => {
                const target = targets[r.competencyId];
                const met = target ? r.measuredLevel >= target : undefined;
                return (
                  <li key={r.competencyId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                    <span className="min-w-0 font-medium">{r.name}</span>
                    <span className="flex items-center gap-3 text-label text-muted">
                      {r.selfRated ? <span>You rated P{r.selfRated}</span> : null}
                      <span className="tnum font-semibold text-fg">Measured P{r.measuredLevel}</span>
                      {target ? (
                        <span className={clsx("rounded-full px-2 py-0.5 font-semibold", met ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
                          {met ? "Target met" : `Target P${target}`}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <LinkButton href="/plans" size="sm">
                Build my plan <ArrowRight size={14} />
              </LinkButton>
              <LinkButton href="/assessments/attempts" size="sm" variant="secondary">
                <History size={14} /> All results
              </LinkButton>
            </div>
          </Card>
        ) : null}

        {rating ? (
          <section aria-labelledby="rate-heading" className="space-y-3">
            <h2 id="rate-heading" className="text-title font-semibold">
              {latest ? "Take it again: rate yourself on each skill" : "Rate yourself on each skill"}
            </h2>
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {competencies.map((c) => {
                const rated = ratings[c.id];
                const describe = rated ? c.levelDescriptors?.[String(rated)] : undefined;
                return (
                  <li key={c.id} className={clsx("card flex flex-col items-center p-5 text-center", rated && "ring-1 ring-[var(--line-strong)]")}>
                    <p className="line-clamp-2 min-h-[2.75rem] text-body font-semibold">{c.name}</p>
                    <div className="mt-2">
                      <RatingWheel label={c.name} value={rated} target={targets[c.id]} onChange={(l) => setRatings((r) => ({ ...r, [c.id]: l }))} />
                    </div>
                    {targets[c.id] ? (
                      <p className="mt-2 flex items-center gap-1.5 text-label text-muted">
                        <span className="inline-block h-[3px] w-3 rounded-full bg-[var(--text-1)]" aria-hidden="true" /> Role target P{targets[c.id]}
                      </p>
                    ) : null}
                    {describe ? (
                      <p className="mt-2 line-clamp-2 text-label text-muted" title={describe}>{describe}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : (
          <Card className="p-5">
            <ul className="flex flex-wrap gap-2">
              {competencies.map((c) => (
                <li key={c.id} className="rounded-full bg-sunken px-3 py-1.5 text-support font-medium">
                  {c.name}
                  {targets[c.id] ? <span className="ml-1.5 text-muted">P{targets[c.id]}</span> : null}
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="p-5">
          {resumable ? (
            <div className="rounded-xl bg-warning-soft p-4">
              <p className="text-support font-semibold">You have an assessment in progress</p>
              <p className="mt-1 text-support text-muted">
                {resumable.answered} of {resumable.total} answered. Resuming counts as leaving the assessment once.
              </p>
              <Button className="mt-3" onClick={() => void resume()} loading={busy} disabled={busy}>
                <ArrowRight size={15} /> Resume in fullscreen
              </Button>
            </div>
          ) : (
            <>
              <ProctorRules accepted={accepted} onAccept={setAccepted} compact />
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Button
                  onClick={async () => {
                    await enterFullscreen();
                    void begin();
                  }}
                  loading={busy}
                  disabled={busy || !accepted || !allRated}
                >
                  {busy ? <Spinner /> : <ArrowRight size={15} />} Start assessment
                </Button>
                {!allRated ? (
                  <span className="text-label text-muted">Rate {left} more {left === 1 ? "skill" : "skills"} to start</span>
                ) : null}
              </div>
            </>
          )}
        </Card>
      </div>
    );
  }

  /* ============================= PREPARING ========================= */

  if (phase === "preparing") {
    const readyIds = status
      ? competencies.filter((c) => !status.preparing.includes(c.id)).map((c) => c.id)
      : [];

    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Assessment" title="Developing your Assessment" />

        <div className="mx-auto max-w-3xl">
          {errorBanner}

          <Card className="p-6 sm:p-8">
            <PreparingDial
              competencies={competencies.map((c) => ({ id: c.id, name: c.name }))}
              ready={readyIds}
            />

            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <p className="text-label text-muted">
                {readyIds.length === 0
                  ? "Writing your first questions — about half a minute."
                  : "You can begin — the rest arrive while you answer."}
              </p>
              <Button
                onClick={async () => {
                  await enterFullscreen();
                  setPhase("assess");
                  void fetchNext();
                }}
                disabled={!status?.canBegin}
              >
                Begin <ArrowRight size={15} />
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  /* ============================== ASSESS =========================== */

  if (phase === "assess") {
    const total = progress.total || planSitting(competencies.length, mode).total;
    const pct = total ? Math.round((progress.answered / total) * 100) : 0;
    const competency = item ? byId.get(item.competencyId) : undefined;
    const isLast = total > 0 && progress.answered >= total;
    const auto = item ? selfSubmitting(item) : false;

    return (
      <div className="mx-auto max-w-6xl">
        {errorBanner}

        {/* --------------------------- progress -------------------------- */}
        <div className="mb-5">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-support text-muted">
              Question{" "}
              <span className="tnum font-medium text-fg">
                {Math.min(progress.answered + (graded ? 0 : 1), total || 1)}
              </span>{" "}
              of <span className="tnum">{total}</span>
            </p>
            <span className="flex items-center gap-4">
              {item && clock ? (
                <QuestionTimer
                  deadline={clock.deadline}
                  limit={clock.limit}
                  stopped={Boolean(graded)}
                  // Time's up: submit whatever has been done. Partial work
                  // still earns partial credit.
                  onExpire={() => void submitAnswer(latestAnswer.current, { timedOut: true })}
                />
              ) : null}
              <span className="tnum text-label text-subtle">{pct}%</span>
            </span>
          </div>
          <Progress value={pct} label="Assessment progress" />
        </div>

        <div aria-live="polite" className="sr-only" ref={liveRegion} />
        <ProctorBlocker state={proctor} />
        {warning !== null ? <ProctorWarning violations={warning} onClose={() => setWarning(null)} /> : null}

        {!item ? (
          <Card className="flex flex-col items-center justify-center gap-3 py-24 text-muted">
            <Spinner size={20} className="text-brand" />
            <p className="text-support">Writing your next question…</p>
          </Card>
        ) : (
          // No selecting text to copy out; the answer box still takes typing.
          <div key={item.id} className="anim-rise select-none [&_input]:select-text [&_textarea]:select-text">
            <QuestionView
              item={item}
              competencyName={competency?.name}
              answer={answer}
              onChange={setAnswer}
              reveal={graded?.reveal ?? null}
              locked={Boolean(graded) || busy}
              onComplete={(final) => void submitAnswer(final)}
            />

            {graded ? (
              <div
                className={clsx(
                  "q-pop relative mt-5 flex items-start gap-4 rounded-2xl px-5 py-4",
                  graded.score >= 0.85 ? "bg-success-soft" : graded.score >= PASS_SCORE ? "bg-brand-soft" : "bg-warning-soft",
                )}
              >
                <span className="relative">
                  <ScoreRing score={graded.score} />
                  {graded.score >= 0.85 ? <Burst /> : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-body font-semibold">
                    {graded.score >= PASS_SCORE ? <CircleCheck size={16} className="text-success" /> : <Lightbulb size={16} className="text-warning" />}
                    {graded.timedOut
                      ? `Time's up — scored ${Math.round(graded.score * 100)}% on what you'd done`
                      : graded.score >= 0.999
                      ? "Full marks!"
                      : graded.score >= 0.85
                        ? "Great call"
                        : graded.score >= PASS_SCORE
                          ? "Good — nearly there"
                          : "Here's what good looked like"}
                  </p>
                  {graded.feedback ? <p className="mt-1 text-support leading-relaxed">{graded.feedback}</p> : null}
                  <p className="mt-1 text-support leading-relaxed text-muted">{graded.reveal.rationale}</p>
                  {graded.expected && graded.score < 0.999 && auto ? (
                    <p className="mt-1.5 text-label text-muted">Best course: {graded.expected}</p>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-3">
              {busy && !graded ? (
                <span className="flex items-center gap-2 text-label text-muted">
                  <Spinner size={13} /> {auto ? "Scoring the simulation…" : "Marking…"}
                </span>
              ) : null}
              {graded ? (
                <Button onClick={() => void fetchNext()} loading={busy}>
                  {isLast ? "See my results" : "Next question"} <ArrowRight size={15} />
                </Button>
              ) : !auto ? (
                <Button
                  onClick={() => void submitAnswer()}
                  disabled={!isComplete(item, answer) || busy}
                  loading={busy}
                >
                  Submit answer
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ============================== RESULTS ========================== */

  if (!run) {
    return <ErrorState title="That result could not be loaded" description={error ?? undefined} />;
  }

  const correct = run.responses.filter((r) => r.correct).length;
  const integrity = run.integrity;
  // Where they rated themselves, next to what was measured.
  const selfRated = run.selfRatings ?? (Object.keys(ratings).length ? ratings : null);
  const atOrAbove = run.results.filter(
    (r) => targets[r.competencyId] !== undefined && r.measuredLevel >= targets[r.competencyId],
  ).length;

  // Ended before anything was answered: nothing to report but the flag.
  if (!run.results.length) {
    return (
      <div className="space-y-5">
        <Callout tone="danger" icon={<TriangleAlert size={15} />} title="This assessment was ended early">
          The assessment window was left {integrity?.violations ?? 0} times before any question was answered, so
          there is no result to record. The attempt has been flagged to your administrator. You can start a new
          assessment when you are ready to complete it in one sitting.
        </Callout>
        <Button onClick={() => window.location.reload()}>Back to the assessment page</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {integrity?.terminated ? (
        <Callout tone="danger" icon={<TriangleAlert size={15} />} title="This assessment was ended early">
          The assessment window was left {integrity.violations} times, so it ended and was scored on the questions
          answered. It has been flagged to your administrator.
        </Callout>
      ) : integrity && integrity.violations > 0 ? (
        <Callout tone="warning" icon={<TriangleAlert size={15} />} title={`${integrity.violations} integrity warning${integrity.violations === 1 ? "" : "s"} recorded`}>
          {Array.from(new Set(integrity.events.filter((e) => SERIOUS.includes(e.kind)).map((e) => INTEGRITY_LABEL[e.kind]))).join(" · ")}
        </Callout>
      ) : null}

      {/* ---------------------- Report header --------------------- */}
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="eyebrow">Report</p>
            <h2 className="mt-1 text-heading font-semibold tracking-[-0.015em]">
              {roleName ? `${roleName} baseline` : "Your baseline"}
            </h2>
          </div>
          <Button
            onClick={() => {
              toast.push({ tone: "success", title: "Baseline recorded" });
              router.push("/plans");
            }}
          >
            Build my plan <ArrowRight size={15} />
          </Button>
        </div>

        <dl className="mt-6 grid grid-cols-3 gap-x-6 gap-y-5 border-t border-line pt-5">
          {[
            { label: "Competencies", value: String(run.results.length) },
            { label: "Questions", value: `${correct}/${run.responses.length}` },
            { label: "At expected level", value: `${atOrAbove}/${run.results.length}` },
          ].map((stat) => (
            <div key={stat.label}>
              <dt className="text-label text-muted">{stat.label}</dt>
              <dd className="tnum mt-0.5 text-title font-semibold">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {run.evidence?.length ? (
        <Card className="p-5">
          <h3 className="text-support font-semibold">Written to your skills profile</h3>
          <ul className="mt-3 space-y-1.5 text-support">
            {run.evidence.map((e) => (
              <li key={e.skillId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{byId.get(e.skillId)?.name ?? e.skillId}</span>
                <span className={e.written ? "text-success" : "text-muted"}>{e.note}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* ------------------------ The numbers --------------------- */}
      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3.5">
          <h3 className="text-support font-semibold">Measured levels</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-support">
            <thead>
              <tr className="border-b border-line text-label uppercase tracking-[0.06em] text-subtle">
                <th className="px-5 py-2.5 text-left font-semibold">Competency</th>
                {selfRated ? <th className="px-3 py-2.5 text-left font-semibold">You rated</th> : null}
                <th className="px-3 py-2.5 text-left font-semibold">Measured</th>
                <th className="px-3 py-2.5 text-left font-semibold">Expected</th>
                <th className="px-3 py-2.5 text-right font-semibold">Gap</th>
                <th className="px-3 py-2.5 text-right font-semibold">Score</th>
                <th className="px-5 py-2.5 text-right font-semibold">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule-soft">
              {run.results.map((result) => {
                const target = targets[result.competencyId];
                const gap = target ? Math.max(0, target - result.measuredLevel) : 0;
                return (
                  <tr key={result.competencyId}>
                    <td className="px-5 py-3 font-medium">
                      {byId.get(result.competencyId)?.name ?? result.competencyId}
                    </td>
                    {selfRated ? (
                      <td className="px-3 py-3 text-muted">
                        {selfRated[result.competencyId] ? `P${selfRated[result.competencyId]}` : "—"}
                      </td>
                    ) : null}
                    <td className="px-3 py-3">{PROFICIENCY_FRAMEWORK[result.measuredLevel]}</td>
                    <td className="px-3 py-3 text-muted">
                      {target ? PROFICIENCY_FRAMEWORK[target] : "—"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {gap > 0 ? (
                        <Badge tone={gap >= 2 ? "danger" : "warning"} size="sm">
                          +{gap}
                        </Badge>
                      ) : (
                        <Badge tone="success" size="sm">
                          met
                        </Badge>
                      )}
                    </td>
                    <td className="tnum px-3 py-3 text-right text-muted">
                      {result.itemsCorrect}/{result.itemsAttempted}
                    </td>
                    <td className="tnum px-5 py-3 text-right text-muted">
                      {Math.round(result.confidence * 100)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* --------------------- Sub-skill findings ------------------ */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h3 className="text-support font-semibold">Findings by sub-skill</h3>
          {evaluating ? (
            <span className="flex items-center gap-2 text-label text-muted">
              <Spinner size={13} /> reading your answers…
            </span>
          ) : null}
        </div>

        {evaluation.length ? (
          <div className="divide-y divide-rule-soft">
            {evaluation.map((entry) => (
              <div key={entry.competencyId} className="px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-support font-semibold">
                    {byId.get(entry.competencyId)?.name ?? entry.competencyId}
                  </h4>
                  <Badge
                    size="sm"
                    tone={
                      entry.priority === "critical"
                        ? "danger"
                        : entry.priority === "high"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {entry.priority}
                  </Badge>
                </div>
                <ul className="mt-3 space-y-2">
                  {entry.subSkills.map((verdict) => (
                    <li key={verdict.subSkill} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <Badge size="sm" tone={STANDING_TONE[verdict.standing]} className="w-[86px] justify-center">
                        {verdict.standing === "unproven" ? "not tested" : verdict.standing}
                      </Badge>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{verdict.subSkill}</span>
                        <span className="block text-label leading-relaxed text-muted">
                          {verdict.whatToWorkOn}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-5 py-8 text-center text-support text-muted">
            {evaluating
              ? "Your levels above are final. The sub-skill breakdown takes a few more seconds — your plan is built from it."
              : "No sub-skill breakdown was produced for this attempt. Your measured levels above still stand."}
          </div>
        )}
      </Card>
    </div>
  );
}
