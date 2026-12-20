"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, RotateCcw, Sparkles } from "lucide-react";
import { BarList, Badge, Callout, Spinner, Stat } from "@/components/ui";
import { ChatHero } from "@/components/ChatHero";
import type { Prompt } from "@/components/ChatHero";
import { formatMinutes } from "@/lib/format";
import type { AnalyticsResult } from "@/lib/types";

/*
 * The starters are tagged and grouped rather than listed, because six bare
 * questions in a row read as one long sentence. The tag says what kind of
 * question it is, which is what an administrator is actually choosing between.
 */
const STATEMENTS = [
  "Every level, gap and hour — one question away.",
  "Your whole workforce, answerable in a sentence.",
  "No dashboards to hunt through. Just ask.",
  "The learning record, in plain English.",
];

const PROMPTS: Prompt[] = [
  {
    tag: "Capability",
    icon: "level",
    question: "Which competencies are weakest across the organisation?",
  },
  { tag: "Gaps", icon: "gap", question: "Where are our biggest gaps against role targets?" },
  { tag: "Effort", icon: "time", question: "How much learning time has each department logged?" },
  { tag: "Roles", icon: "role", question: "Which job role is furthest from its required levels?" },
  {
    tag: "Coverage",
    icon: "people",
    question: "How many people have been assessed on data-driven decisions?",
  },
  {
    tag: "Progress",
    icon: "trend",
    question: "How is journey completion tracking by department?",
  },
];

export function AnalyticsConsole({ agentReady }: { agentReady: boolean }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyticsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const idle = !asked && !busy && !error && !result;

  useEffect(() => {
    if (!idle) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [idle, busy, result, error]);

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setAsked(text);
    setResult(null);
    setQuestion("");
    try {
      const response = await fetch("/api/analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text }),
      });
      const data = (await response.json()) as { result?: AnalyticsResult; error?: string };
      if (!response.ok || !data.result) {
        setError(data.error ?? "That question could not be answered from the learning records.");
      } else {
        setResult(data.result);
      }
    } catch {
      setError("The connection dropped before an answer came back. Try asking again.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setAsked(null);
    setResult(null);
    setError(null);
    setQuestion("");
    inputRef.current?.focus();
  };

  const formatValue = (value: number, unit: string) =>
    unit === "minutes" ? formatMinutes(value) : unit === "%" ? `${value}%` : `${value}`;

  return (
    /* A chat surface, so it owns the viewport rather than floating in it. */
    <div className="flex min-h-[calc(100vh-11rem)] flex-col">
      {idle ? (
        <ChatHero
          title="Ask the learning data"
          statements={STATEMENTS}
          prompts={PROMPTS}
          onPick={(q) => void ask(q)}
          disabled={!agentReady}
        />
      ) : (
        <div className="flex-1 space-y-4 py-2">
          {/* What was asked, as the administrator's own turn. */}
          {asked ? (
            <div className="anim-rise flex justify-end">
              <p className="max-w-[46rem] rounded-2xl rounded-br-sm bg-brand px-4 py-2.5 text-support text-onbrand">
                {asked}
              </p>
            </div>
          ) : null}

          {busy ? (
            <div className="anim-fade flex items-center gap-3 text-support text-muted">
              <span className="relative grid h-8 w-8 shrink-0 place-items-center">
                <span
                  className="breathe absolute inset-0 rounded-full blur-[3px]"
                  style={{
                    background:
                      "radial-gradient(circle at 35% 30%, var(--prof-2), var(--prof-3) 55%, transparent 75%)",
                  }}
                />
                <Sparkles size={13} className="relative text-white" />
              </span>
              Reading every learner record…
            </div>
          ) : null}

          {error ? (
            <Callout tone="warning" title="That question could not be answered">
              <p>{error}</p>
              <p className="mt-2 text-support text-muted">
                Answerable: measured levels, gaps against role targets, journey completion,
                learning time, completed items and assessments taken — grouped by competency, job
                role, department, level or week.
              </p>
            </Callout>
          ) : null}

          {result && !busy ? (
            <div className="anim-rise overflow-hidden rounded-2xl bg-surface shadow-[inset_0_0_0_1px_var(--line)]">
              {/* A coloured rail, so the answer reads as a distinct object. */}
              <div
                className="h-1 w-full"
                style={{
                  background:
                    "linear-gradient(90deg, var(--prof-1), var(--prof-2), var(--prof-3), var(--prof-4))",
                }}
              />
              <div className="border-b border-line px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="ai">Generated answer</Badge>
                  <Badge tone="neutral">{result.spec.metric.replace(/_/g, " ")}</Badge>
                  <Badge tone="neutral">by {result.spec.dimension.replace(/_/g, " ")}</Badge>
                </div>
                <h3 className="mt-2 text-read font-semibold tracking-[-0.01em]">
                  {result.spec.title}
                </h3>
              </div>

              <div className="p-5">
                {result.unsupported ? (
                  <p className="text-support text-muted">{result.unsupported}</p>
                ) : result.spec.chart === "single" || result.rows.length === 1 ? (
                  <Stat
                    label={result.spec.title}
                    value={formatValue(result.rows[0].value, result.unit)}
                    unit={
                      result.unit === "minutes" || result.unit === "%" ? undefined : result.unit
                    }
                    hint={result.rows[0].hint}
                  />
                ) : (
                  <>
                    <BarList
                      max={result.unit === "of 5" ? 5 : undefined}
                      items={result.rows.map((r) => ({
                        label: r.label,
                        value: r.value,
                        hint: r.hint
                          ? `${formatValue(r.value, result.unit)} · ${r.hint}`
                          : formatValue(r.value, result.unit),
                      }))}
                    />
                    {result.total !== undefined ? (
                      <p className="mt-4 border-t border-line pt-3 text-support text-muted">
                        Across everyone:{" "}
                        <span className="tnum font-semibold text-fg">
                          {formatValue(result.total, result.unit)}
                        </span>
                      </p>
                    ) : null}
                  </>
                )}
              </div>

              <div className="border-t border-line bg-sunken px-5 py-3">
                <p className="text-label leading-relaxed text-muted">
                  <span className="font-semibold text-fg">How this was measured. </span>
                  {result.spec.method}
                </p>
              </div>
            </div>
          ) : null}

          {!busy ? (
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 text-support font-medium text-muted transition-colors hover:text-brand"
            >
              <RotateCcw size={13} /> Ask something else
            </button>
          ) : null}

          <div ref={endRef} />
        </div>
      )}

      {/* ------------------------- the composer ------------------------ */}
      <div className="sticky bottom-0 pt-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          className="relative mx-auto w-full max-w-3xl"
        >
          {/* A soft bloom under the composer, so it lifts off the page. */}
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-x-6 -bottom-2 top-2 rounded-full opacity-40 blur-2xl"
            style={{
              background:
                "linear-gradient(90deg, var(--prof-1), var(--prof-3), var(--prof-4))",
              opacity: 0.14,
            }}
          />
          <div className="relative flex items-end gap-2 rounded-2xl bg-surface p-2 shadow-[inset_0_0_0_1px_var(--line-strong),0_10px_30px_-18px_rgb(0_0_0/0.5)] focus-within:shadow-[inset_0_0_0_1.5px_var(--brand),0_10px_30px_-18px_rgb(0_0_0/0.5)]">
            <textarea
              ref={inputRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends, shift+enter breaks the line — the convention
                // every chat surface has taught people to expect.
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void ask(question);
                }
              }}
              rows={1}
              maxLength={500}
              placeholder="Ask anything about how your people are learning…"
              aria-label="Question about the learning data"
              disabled={!agentReady}
              className="max-h-40 min-h-[2.75rem] flex-1 resize-none bg-transparent px-3 py-2.5 text-read placeholder:text-subtle focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!question.trim() || busy || !agentReady}
              aria-label="Ask"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand text-onbrand transition-all hover:bg-brand-hover disabled:opacity-35"
            >
              {busy ? <Spinner /> : <ArrowUp size={17} />}
            </button>
          </div>

          {!agentReady ? (
            <Callout tone="info" className="mt-3">
              Free-text questions run on Amazon Bedrock, which needs{" "}
              <code className="rounded bg-sunken px-1 py-0.5 text-label">AWS_ACCESS_KEY_ID</code>{" "}
              and{" "}
              <code className="rounded bg-sunken px-1 py-0.5 text-label">
                AWS_SECRET_ACCESS_KEY
              </code>{" "}
              in <code className="rounded bg-sunken px-1 py-0.5 text-label">.env.local</code>.
            </Callout>
          ) : null}
        </form>
      </div>
    </div>
  );
}
