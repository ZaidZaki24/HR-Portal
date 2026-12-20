"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowUp, RotateCcw, Sparkles } from "lucide-react";
import { Callout, Spinner } from "@/components/ui";
import { ChatHero } from "@/components/ChatHero";
import type { Prompt } from "@/components/ChatHero";
import type { ProficiencyLevel } from "@/lib/types";

/* ==================================================================== *
 * The learning coach.
 *
 * Not a chatbot. It answers from the learner's own measured levels and
 * journey, and its starter questions are about *their* record — so the
 * first thing it demonstrates is that it knows who it is talking to.
 * There is no assistant persona, no typing animation, no exposed reasoning.
 *
 * It shares its idle state with the administrator's analytics console: both
 * are one text box against a body of knowledge, so both get the same
 * welcome rather than two dialects of it.
 * ==================================================================== */

interface Turn {
  role: "you" | "coach";
  text: string;
}

export interface CoachContextSummary {
  levels: { name: string; current?: ProficiencyLevel; target?: ProficiencyLevel }[];
  planTitle?: string;
  planWeek?: string;
  nextActivity?: string;
  minutesPerDay?: number;
  deadline?: string;
}

/**
 * Inline spans inside a line: bold (`**x**`) and inline code (`` `x` ``).
 * Both are split out of the string rather than injected as HTML, so nothing
 * the model writes can ever become markup.
 */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-fg">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-sunken px-1 py-0.5 font-mono text-[0.85em] text-fg"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

const STRUCTURAL = /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|```|(?:-{3,}|\*{3,}|_{3,})\s*$)/;

/**
 * A lesson is not one paragraph. When the coach teaches it reaches for
 * headings, numbered steps, bullet lists and code — so the answer is rendered
 * as real structure instead of a wall of `#` and `-`. This is a deliberately
 * small block parser: it renders only the constructs the coach actually
 * produces, and like {@link inline} it never injects HTML.
 */
function renderRich(text: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block.
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence
      blocks.push(
        <pre
          key={key++}
          className="overflow-x-auto rounded-xl bg-sunken p-3 font-mono text-[0.8rem] leading-relaxed shadow-[inset_0_0_0_1px_var(--line)]"
        >
          <code>{body.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Blank line — collapsed by the block spacing.
    if (!line.trim()) {
      i++;
      continue;
    }

    // Table — a pipe row followed by a `|---|---|` separator row. Rendered as
    // a real table (with its own horizontal scroll) rather than a wall of bars.
    if (
      /^\s*\|.*\|\s*$/.test(line) &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) &&
      lines[i + 1].includes("-")
    ) {
      const cells = (row: string) =>
        row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const header = cells(line);
      i += 2; // header + separator
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      blocks.push(
        <div
          key={key++}
          className="overflow-x-auto rounded-xl shadow-[inset_0_0_0_1px_var(--line)]"
        >
          <table className="w-full border-collapse text-support">
            <thead>
              <tr>
                {header.map((h, k) => (
                  <th
                    key={k}
                    className="border-b border-line bg-sunken px-3 py-2 text-left font-semibold text-fg"
                  >
                    {inline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {header.map((_, k) => (
                    <td key={k} className="border-b border-line px-3 py-2 align-top text-muted">
                      {inline(row[k] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Horizontal rule.
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="border-line" />);
      i++;
      continue;
    }

    // Heading.
    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const depth = heading[1].length;
      const cls =
        depth <= 1
          ? "text-body font-semibold text-fg"
          : depth === 2
            ? "text-read font-semibold text-fg"
            : "text-support font-semibold uppercase tracking-[0.04em] text-muted";
      blocks.push(
        <p key={key++} className={cls}>
          {inline(heading[2].replace(/\s*#+\s*$/, ""))}
        </p>,
      );
      i++;
      continue;
    }

    // Unordered list.
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i++].replace(/^\s*[-*+]\s+/, ""));
      }
      blocks.push(
        <ul key={key++} className="space-y-1.5">
          {items.map((it, k) => (
            <li key={k} className="flex gap-2.5">
              <span className="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-brand" />
              <span>{inline(it)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list — the first item's number seeds the count.
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const start = parseInt(line.match(/^\s*(\d+)/)?.[1] ?? "1", 10);
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ""));
      }
      blocks.push(
        <ol key={key++} className="space-y-1.5">
          {items.map((it, k) => (
            <li key={k} className="flex gap-2.5">
              <span className="tnum shrink-0 font-semibold text-brand">{start + k}.</span>
              <span>{inline(it)}</span>
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph — gather wrapped lines until a blank or a structural marker.
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !STRUCTURAL.test(lines[i])) {
      para.push(lines[i++]);
    }
    blocks.push(<p key={key++}>{inline(para.join(" "))}</p>);
  }

  return blocks;
}

const STATEMENTS = [
  "Your levels, your plan, your next step.",
  "It already knows what you were measured at.",
  "No searching. Just ask.",
  "Straight answers about your own learning.",
];

const PROMPTS: Prompt[] = [
  { tag: "Right now", icon: "time", question: "I only have 15 minutes today" },
  { tag: "This week", icon: "compass", question: "What should I focus on this week?" },
  { tag: "Why this", icon: "level", question: "Why was this activity recommended?" },
  { tag: "Weak spots", icon: "gap", question: "Explain my weakest area in plain terms" },
  { tag: "Evidence", icon: "people", question: "How do I evidence this to my manager?" },
  { tag: "Next test", icon: "trend", question: "Help me prepare for my next assessment" },
];

export function CoachPanel({ available }: { available: boolean }) {
  const params = useSearchParams();
  const seeded = params.get("q") ?? "";
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const idle = turns.length === 0 && !busy && !error;

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setDraft("");
    setTurns((t) => [...t, { role: "you", text }]);
    try {
      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text, pathname: window.location.pathname }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { answer?: string; error?: string };
      if (data.answer) setTurns((t) => [...t, { role: "coach", text: data.answer as string }]);
      else setError(data.error ?? "That question didn't get through. Try asking it again.");
    } catch {
      setError("Your coach is unreachable right now. Your journey and progress are unaffected.");
    } finally {
      setBusy(false);
    }
  }

  // A question arriving from another screen is asked once, automatically, so
  // the learner does not have to press send on something they already chose.
  useEffect(() => {
    if (seeded && available && !asked.current) {
      asked.current = true;
      void ask(seeded);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seeded, available]);

  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, busy]);

  const reset = () => {
    setTurns([]);
    setError(null);
    setDraft("");
    inputRef.current?.focus();
  };

  return (
    /* A chat surface, so it owns the viewport rather than floating in it. */
    <div className="flex min-h-[calc(100vh-11rem)] flex-col">
      {!available ? (
        <Callout tone="warning" title="Your coach is unavailable" className="mb-4">
          <p>
            It is not configured on this deployment yet. Everything else — your assessments, your
            journey, progress tracking and SCORM courses — works without it.
          </p>
        </Callout>
      ) : null}

      {idle ? (
        <ChatHero
          title="Your learning coach"
          statements={STATEMENTS}
          prompts={PROMPTS}
          onPick={(q) => void ask(q)}
          disabled={!available}
        />
      ) : (
        <div className="mx-auto w-full max-w-3xl flex-1 space-y-5 py-2">
          {turns.map((turn, i) =>
            turn.role === "you" ? (
              <div key={i} className="anim-rise flex justify-end">
                <p className="max-w-[46rem] rounded-2xl rounded-br-sm bg-brand px-4 py-2.5 text-support text-onbrand">
                  {turn.text}
                </p>
              </div>
            ) : (
              <div
                key={i}
                className="anim-rise overflow-hidden rounded-2xl bg-surface shadow-[inset_0_0_0_1px_var(--line)]"
              >
                {/* A coloured rail, so an answer reads as a distinct object. */}
                <div
                  className="h-1 w-full"
                  style={{
                    background:
                      "linear-gradient(90deg, var(--prof-1), var(--prof-2), var(--prof-3), var(--prof-4))",
                  }}
                />
                <div className="space-y-3 p-5 text-read leading-relaxed text-fg">
                  {renderRich(turn.text)}
                </div>
              </div>
            ),
          )}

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
              Reading your journey…
            </div>
          ) : null}

          {error ? (
            <Callout tone="danger" title="That didn't come back">
              <p>{error}</p>
            </Callout>
          ) : null}

          {!busy ? (
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 text-support font-medium text-muted transition-colors hover:text-brand"
            >
              <RotateCcw size={13} /> Start again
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
            void ask(draft);
          }}
          className="relative mx-auto w-full max-w-3xl"
        >
          {/* A soft bloom under the composer, so it lifts off the page. */}
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-x-6 -bottom-2 top-2 rounded-full blur-2xl"
            style={{
              background: "linear-gradient(90deg, var(--prof-1), var(--prof-3), var(--prof-4))",
              opacity: 0.14,
            }}
          />
          <div className="relative flex items-end gap-2 rounded-2xl bg-surface p-2 shadow-[inset_0_0_0_1px_var(--line-strong),0_10px_30px_-18px_rgb(0_0_0/0.5)] focus-within:shadow-[inset_0_0_0_1.5px_var(--brand),0_10px_30px_-18px_rgb(0_0_0/0.5)]">
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends, shift+enter breaks the line — the convention
                // every chat surface has taught people to expect.
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void ask(draft);
                }
              }}
              rows={1}
              maxLength={500}
              disabled={!available || busy}
              placeholder={
                available ? "Ask about your levels, your plan or your next step…" : "Unavailable"
              }
              aria-label="Ask your coach a question"
              className="max-h-40 min-h-[2.75rem] flex-1 resize-none bg-transparent px-3 py-2.5 text-read placeholder:text-subtle focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!available || busy || !draft.trim()}
              aria-label="Send question"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand text-onbrand transition-all hover:bg-brand-hover disabled:opacity-35"
            >
              {busy ? <Spinner /> : <ArrowUp size={17} />}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
