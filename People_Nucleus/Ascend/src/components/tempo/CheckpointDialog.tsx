"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { ArrowRight, BadgeCheck, CalendarCheck, Lightbulb, RotateCcw } from "lucide-react";
import { Button, Modal, Spinner, Textarea } from "@/components/ui";
import { Burst, ScoreRing } from "@/components/assessment/motion";
import type { TempoTrackView } from "@/lib/tempo";

/* ==================================================================== *
 * The checkpoint after a title: three questions, one at a time, then a
 * reflection note and a "Try Monday" action — the step that turns listening
 * into a verified badge and something done differently at work.
 * ==================================================================== */

interface Question {
  question: string;
  options: string[];
}

interface Result {
  score: number;
  total: number;
  passed: boolean;
  review: { correctIndex: number; explanation: string; chose: number }[];
}

export function CheckpointDialog({
  track,
  onClose,
  onDone,
}: {
  track: TempoTrackView;
  onClose: () => void;
  onDone: () => void;
}) {
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [note, setNote] = useState(track.progress?.note ?? "");
  const [tryMonday, setTryMonday] = useState(track.progress?.tryMonday ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const load = async () => {
    setQuestions(null);
    setError(null);
    try {
      const res = await fetch(`/api/tempo/checkpoint?trackId=${encodeURIComponent(track.id)}`);
      const data = (await res.json()) as { questions?: Question[]; error?: string };
      if (!res.ok) throw new Error(data.error);
      setQuestions(data.questions ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The checkpoint could not be loaded.");
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id]);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/tempo/checkpoint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackId: track.id, answers, note, tryMonday }),
      });
      const data = (await res.json()) as Result & { error?: string };
      if (!res.ok) throw new Error(data.error);
      setResult(data);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The checkpoint could not be submitted.");
    } finally {
      setBusy(false);
    }
  };

  const total = questions?.length ?? 3;
  const onReflection = step >= total;

  return (
    <Modal open onClose={onClose} title={`Checkpoint · ${track.title}`} description="Three quick questions, then what you'll try at work." size="lg">
      {error ? <p className="rounded-lg bg-danger-soft px-4 py-3 text-support text-danger">{error}</p> : null}

      {!questions && !error ? (
        <div className="flex items-center justify-center gap-2 py-14 text-support text-muted">
          <Spinner /> Writing your checkpoint…
        </div>
      ) : null}

      {questions && !result ? (
        <div>
          <div className="mb-5 flex items-center gap-1.5" aria-label={`Step ${step + 1} of ${total + 1}`}>
            {[...questions, null].map((_, i) => (
              <span key={i} className={clsx("h-1.5 flex-1 rounded-full transition-colors duration-300", i <= step ? "bg-brand" : "bg-sunken")} />
            ))}
          </div>

          {!onReflection ? (
            <div key={step} className="q-slide-in">
              <p className="eyebrow">Question {step + 1} of {total}</p>
              <p className="mt-1.5 text-title font-semibold leading-snug">{questions[step].question}</p>
              <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
                {questions[step].options.map((option, i) => {
                  const picked = answers[step] === i;
                  return (
                    <li key={i} className="q-pop" style={{ animationDelay: `${i * 50}ms` }}>
                      <button
                        type="button"
                        onClick={() => setAnswers((a) => Object.assign([...a], { [step]: i }))}
                        aria-pressed={picked}
                        className={clsx(
                          "q-press flex h-full w-full items-start gap-3 rounded-2xl p-4 text-left text-support transition-[transform,box-shadow,background-color] duration-200",
                          picked
                            ? "-translate-y-0.5 bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]"
                            : "bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] hover:-translate-y-0.5 hover:bg-surface-2",
                        )}
                      >
                        <span className={clsx("grid h-7 w-7 shrink-0 place-items-center rounded-full text-label font-bold", picked ? "bg-brand text-onbrand" : "text-subtle shadow-[inset_0_0_0_1.5px_var(--line-heavy)]")}>
                          {String.fromCharCode(65 + i)}
                        </span>
                        <span className="leading-relaxed">{option}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-5 flex justify-end">
                <Button onClick={() => setStep((s) => s + 1)} disabled={answers[step] === undefined}>
                  Next <ArrowRight size={14} />
                </Button>
              </div>
            </div>
          ) : (
            <div className="q-slide-in space-y-4">
              <label className="block">
                <span className="flex items-center gap-1.5 text-support font-semibold">
                  <Lightbulb size={15} className="text-gold" /> Your Tempo note
                </span>
                <span className="mt-0.5 block text-label text-muted">The one idea you want to keep.</span>
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="mt-2" placeholder="e.g. Treat AI as a thinking partner, not a search engine." />
              </label>
              <label className="block">
                <span className="flex items-center gap-1.5 text-support font-semibold">
                  <CalendarCheck size={15} className="text-brand" /> Try Monday
                </span>
                <span className="mt-0.5 block text-label text-muted">One small thing you&rsquo;ll do differently this week.</span>
                <Textarea rows={2} value={tryMonday} onChange={(e) => setTryMonday(e.target.value)} className="mt-2" placeholder="e.g. Draft Monday's status memo with an AI assistant, then edit it." />
              </label>
              <div className="flex justify-between">
                <Button variant="ghost" onClick={() => setStep(total - 1)}>
                  Back
                </Button>
                <Button onClick={() => void submit()} loading={busy} disabled={busy || !tryMonday.trim()}>
                  Submit checkpoint
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {result ? (
        <div className="q-pop">
          <div className={clsx("relative flex items-center gap-4 rounded-2xl p-5", result.passed ? "bg-success-soft" : "bg-warning-soft")}>
            <span className="relative">
              <ScoreRing score={result.score / result.total} />
              {result.passed ? <Burst /> : null}
            </span>
            <div>
              <p className="flex items-center gap-1.5 text-title font-semibold">
                {result.passed ? <BadgeCheck size={18} className="text-success" /> : null}
                {result.passed ? "Verified — badge earned" : "Not quite — have another go"}
              </p>
              <p className="mt-1 text-support text-muted">
                {result.score} of {result.total} right.{" "}
                {result.passed ? "Your note and Try Monday action are saved to My listening." : "You'll get a fresh set of questions on your next try."}
              </p>
            </div>
          </div>
          <ol className="mt-4 space-y-2">
            {result.review.map((r, i) => (
              <li key={i} className={clsx("rounded-xl px-4 py-3 text-support", r.chose === r.correctIndex ? "bg-surface-2" : "bg-danger-soft/60")}>
                <span className="font-semibold">{i + 1}. {r.chose === r.correctIndex ? "Right" : `Answer: ${String.fromCharCode(65 + r.correctIndex)}`}</span>
                <span className="mt-0.5 block text-label leading-relaxed text-muted">{r.explanation}</span>
              </li>
            ))}
          </ol>
          <div className="mt-5 flex justify-end gap-2">
            {!result.passed ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setResult(null);
                  setAnswers([]);
                  setStep(0);
                  void load();
                }}
              >
                <RotateCcw size={14} /> Try again
              </Button>
            ) : null}
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
