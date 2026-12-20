"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ArrowUp, Eye, Sparkles } from "lucide-react";
import { Badge, Button, Drawer, ErrorState, Spinner } from "./ui";

interface Turn {
  role: "learner" | "coach";
  text: string;
}

/**
 * The coach is contextual: what it can see and what it offers to help with both
 * depend on where the learner is in the product. The suggestions below are the
 * questions that are actually useful on that screen, not generic prompts.
 */
function contextFor(pathname: string): {
  label: string;
  sees: string;
  suggestions: string[];
} {
  if (pathname.startsWith("/competencies/")) {
    return {
      label: "This competency",
      sees: "your measured level, the sub-skills you were weak on, and the content mapped to it",
      suggestions: [
        "How do I improve this competency fastest?",
        "What does the next level actually look like in practice?",
        "Which of my gaps matters most for my role?",
      ],
    };
  }
  if (pathname.startsWith("/plans/") || pathname === "/plans") {
    return {
      label: "Your journey",
      sees: "every week of your journey, what you have completed, and your deadline",
      suggestions: [
        "Why is this activity in week 1 rather than later?",
        "I only have 15 minutes today — what should I do?",
        "I lost a week. What should I drop?",
      ],
    };
  }
  if (pathname.startsWith("/learn/")) {
    return {
      label: "This activity",
      sees: "the activity you have open and where it sits in your journey",
      suggestions: [
        "Explain this concept in simpler terms.",
        "How does this connect to my competency gap?",
        "What should I do with this at work this week?",
      ],
    };
  }
  if (pathname.startsWith("/scorm/")) {
    return {
      label: "This course",
      sees: "your progress and score on this course",
      suggestions: [
        "Summarise what I should take away from this course.",
        "What comes next after this?",
      ],
    };
  }
  if (pathname.startsWith("/assessments")) {
    return {
      label: "Your assessments",
      sees: "your assessment history and how your levels have moved",
      suggestions: [
        "What do my results actually mean?",
        "Which competency should I re-assess first?",
        "How do I evidence this level to my manager?",
      ],
    };
  }
  return {
    label: "Your learning",
    sees: "your measured levels, your active journey and your progress",
    suggestions: [
      "What should I focus on this week?",
      "I only have 15 minutes today — what should I do?",
      "Which competency will help my role most?",
    ],
  };
}

export function CoachDrawer({
  open,
  onClose,
  available,
  pathname,
}: {
  open: boolean;
  onClose: () => void;
  available: boolean;
  pathname: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const context = useMemo(() => contextFor(pathname), [pathname]);

  // A new screen means a new context, so the thread resets rather than carrying
  // answers about the previous page into this one.
  useEffect(() => {
    setTurns([]);
    setError(null);
  }, [pathname]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: "end" });
  }, [open, turns.length]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setTurns((prev) => [...prev, { role: "learner", text }]);
    setDraft("");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text, pathname }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { answer?: string; error?: string };
      if (data.error) throw new Error(data.error);
      setTurns((prev) => [...prev, { role: "coach", text: data.answer ?? "" }]);
    } catch {
      setError("Your coach couldn't answer that just now. Your question wasn't lost — try again.");
    } finally {
      setBusy(false);
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Learning Coach"
      icon={
        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-ai-soft text-ai">
          <Sparkles size={16} />
        </span>
      }
      subtitle={
        <span className="inline-flex items-center gap-1.5">
          <Eye size={11.5} className="shrink-0" />
          Sees {context.sees}
        </span>
      }
      width={440}
      footer={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
          className="flex items-end gap-2"
        >
          <label htmlFor="coach-input" className="sr-only">
            Ask your learning coach
          </label>
          <textarea
            id="coach-input"
            rows={1}
            value={draft}
            disabled={!available}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(draft);
              }
            }}
            placeholder={available ? "Ask about your learning…" : "Coach unavailable"}
            className="max-h-28 min-h-9.5 flex-1 resize-none rounded-md bg-surface px-3 py-2 text-support outline-none shadow-[inset_0_0_0_1px_var(--line-strong)] focus:shadow-[inset_0_0_0_1.5px_var(--ai)] disabled:bg-sunken disabled:text-subtle"
          />
          <Button
            type="submit"
            variant="ai"
            size="md"
            disabled={!available || !draft.trim()}
            loading={busy}
            className="h-9.5 w-9.5 !px-0"
            aria-label="Send"
          >
            {busy ? null : <ArrowUp size={16} />}
          </Button>
        </form>
      }
    >
      <div className="flex min-h-full flex-col gap-4 p-6">
        <Badge tone="ai" className="self-start">
          {context.label}
        </Badge>

        {turns.length === 0 ? (
          <div>
            <p className="text-support leading-relaxed text-muted">
              {available
                ? "Ask anything about your own learning. Answers are grounded in your measured levels and your journey — not generic advice."
                : "The coach is not configured on this deployment yet. Your assessments, journeys and SCORM tracking all work without it."}
            </p>
            {available ? (
              <ul className="mt-4 space-y-2">
                {context.suggestions.map((suggestion) => (
                  <li key={suggestion}>
                    <button
                      onClick={() => void ask(suggestion)}
                      className="w-full rounded-md bg-surface-2 px-3 py-2.5 text-left text-support text-fg shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:bg-sunken"
                    >
                      {suggestion}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3.5">
            {turns.map((turn, i) => (
              <div key={i} className={clsx("flex", turn.role === "learner" ? "justify-end" : "justify-start")}>
                <div
                  className={clsx(
                    "max-w-[88%] whitespace-pre-wrap rounded-lg px-3.5 py-2.5 text-support leading-relaxed",
                    turn.role === "learner"
                      ? "bg-fg text-canvas"
                      : "bg-ai-soft text-fg shadow-[inset_0_0_0_1px_var(--ai-line)]",
                  )}
                >
                  {turn.text}
                </div>
              </div>
            ))}
            {busy ? (
              <div className="flex items-center gap-2 text-support text-muted">
                <Spinner /> Thinking…
              </div>
            ) : null}
          </div>
        )}

        {error ? <ErrorState compact description={error} onRetry={() => setError(null)} /> : null}

        {turns.length > 0 && !busy ? (
          <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
            {context.suggestions.slice(0, 2).map((suggestion) => (
              <button
                key={suggestion}
                onClick={() => void ask(suggestion)}
                className="rounded-full bg-surface-2 px-2.5 py-1 text-label text-muted shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:bg-sunken hover:text-fg"
              >
                {suggestion}
              </button>
            ))}
          </div>
        ) : null}

        <div ref={endRef} />
      </div>
    </Drawer>
  );
}
