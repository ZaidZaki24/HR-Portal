"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import {
  BarChart3,
  Clock,
  Compass,
  Layers,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";

/* ==================================================================== *
 * What a chat surface shows when nobody has asked anything yet.
 *
 * Shared by the administrator's analytics console and the learner's coach:
 * both are one text box against a body of knowledge, so both deserve the
 * same welcome rather than two dialects of it.
 *
 * A chat surface spends most of its life empty. An empty rectangle reads as
 * broken; a slow aurora with a living core reads as ready and waiting. The
 * colour is the same --prof-1..5 set the rest of the product uses, so this
 * is the platform's own palette turned up, not a separate visual language.
 * ==================================================================== */

export interface Prompt {
  question: string;
  tag: string;
  icon: keyof typeof ICONS;
}

const ICONS = {
  gap: Target,
  level: Layers,
  time: Clock,
  people: Users,
  role: BarChart3,
  trend: TrendingUp,
  compass: Compass,
  spark: Sparkles,
} as const;

/* One hue per prompt, cycling the proficiency palette. */
const HUES = [
  "var(--prof-1)",
  "var(--prof-2)",
  "var(--prof-3)",
  "var(--prof-4)",
  "var(--prof-5)",
  "var(--prof-2)",
];

/** The drifting colour field behind everything. */
function Aurora() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        className="aurora-a absolute left-[18%] top-[12%] h-[26rem] w-[26rem] rounded-full opacity-[0.22] blur-[90px]"
        style={{ background: "var(--prof-2)" }}
      />
      <div
        className="aurora-b absolute right-[14%] top-[26%] h-[22rem] w-[22rem] rounded-full opacity-[0.20] blur-[90px]"
        style={{ background: "var(--prof-4)" }}
      />
      <div
        className="aurora-c absolute left-[38%] bottom-[6%] h-[20rem] w-[20rem] rounded-full opacity-[0.18] blur-[80px]"
        style={{ background: "var(--prof-1)" }}
      />
    </div>
  );
}

/**
 * The core: two counter-rotating rings around a breathing centre.
 *
 * Counter-rotation is the whole trick — two rings turning the same way read
 * as one spinning object, which is a loading spinner and therefore says
 * "wait". Turning against each other reads as something idling.
 */
function Core() {
  return (
    <div aria-hidden className="relative grid h-40 w-40 place-items-center">
      <svg viewBox="0 0 160 160" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id="ring-outer" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--prof-1)" />
            <stop offset="50%" stopColor="var(--prof-3)" />
            <stop offset="100%" stopColor="var(--prof-4)" stopOpacity="0.15" />
          </linearGradient>
          <linearGradient id="ring-inner" x1="1" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--prof-5)" />
            <stop offset="60%" stopColor="var(--prof-2)" stopOpacity="0.2" />
          </linearGradient>
        </defs>

        <circle
          className="orbit-slow"
          cx="80"
          cy="80"
          r="72"
          fill="none"
          stroke="url(#ring-outer)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="120 330"
        />
        <circle
          className="orbit-back"
          cx="80"
          cy="80"
          r="58"
          fill="none"
          stroke="url(#ring-inner)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="60 305"
        />
        <circle cx="80" cy="80" r="72" fill="none" stroke="var(--line)" strokeWidth="1" />
      </svg>

      <span
        className="breathe h-20 w-20 rounded-full blur-[2px]"
        style={{
          background:
            "radial-gradient(circle at 34% 30%, var(--prof-2), var(--prof-3) 46%, transparent 72%)",
        }}
      />
      <span
        className="absolute h-2.5 w-2.5 rounded-full bg-white/90"
        style={{ boxShadow: "0 0 18px 4px var(--prof-2)" }}
      />
    </div>
  );
}

export function ChatHero({
  title,
  statements,
  prompts,
  onPick,
  disabled,
}: {
  title: string;
  /** Cycled beneath the title, one every few seconds. */
  statements: string[];
  prompts: Prompt[];
  onPick: (question: string) => void;
  disabled?: boolean;
}) {
  const [line, setLine] = useState(0);

  // Starts at index 0 on both server and client, then advances — a random or
  // time-derived first frame would not match what the server rendered.
  useEffect(() => {
    if (statements.length < 2) return;
    const id = setInterval(() => setLine((n) => (n + 1) % statements.length), 4600);
    return () => clearInterval(id);
  }, [statements.length]);

  return (
    <div className="relative flex flex-1 flex-col items-center justify-center px-4 py-10">
      <Aurora />

      <div className="relative flex flex-col items-center">
        <Core />

        <h2 className="mt-7 max-w-xl text-center text-display font-semibold tracking-[-0.02em]">
          {title}
        </h2>

        {/* Keyed so React remounts the node and replays the entrance. */}
        <p
          key={line}
          className="statement-cycle mt-2.5 h-6 text-center text-read text-muted"
          aria-live="off"
        >
          {statements[line]}
        </p>

        <ul className="mt-9 grid w-full max-w-3xl gap-2.5 sm:grid-cols-2">
          {prompts.map((prompt, i) => {
            const Icon = ICONS[prompt.icon];
            const hue = HUES[i % HUES.length];
            return (
              <li key={prompt.question} className="flex">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(prompt.question)}
                  style={{ ["--hue" as string]: hue }}
                  className={clsx(
                    "group relative flex h-full w-full items-start gap-3 overflow-hidden rounded-xl bg-surface p-3.5 text-left",
                    "shadow-[inset_0_0_0_1px_var(--line)] transition-all duration-200",
                    "hover:-translate-y-0.5 hover:shadow-[inset_0_0_0_1px_var(--hue),0_8px_24px_-12px_var(--hue)]",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hue)]",
                    "disabled:pointer-events-none disabled:opacity-50",
                  )}
                >
                  {/* A wash of the prompt's hue, revealed on hover. */}
                  <span
                    aria-hidden
                    className="absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                    style={{
                      background:
                        "linear-gradient(120deg, color-mix(in oklab, var(--hue) 14%, transparent), transparent 60%)",
                    }}
                  />
                  <span
                    aria-hidden
                    className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-transform duration-200 group-hover:scale-110"
                    style={{
                      background: "color-mix(in oklab, var(--hue) 16%, transparent)",
                      color: "var(--hue)",
                    }}
                  >
                    <Icon size={15} />
                  </span>
                  <span className="relative min-w-0">
                    <span
                      className="block text-label font-semibold uppercase tracking-[0.07em]"
                      style={{ color: "var(--hue)" }}
                    >
                      {prompt.tag}
                    </span>
                    <span className="mt-0.5 block text-support text-fg">{prompt.question}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
