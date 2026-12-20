"use client";

import {
  Building2,
  ChevronRight,
  Network,
  Play,
  SkipForward,
  UserRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { JwDisc } from "@/components/brand/brand";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import { startTour } from "@/app/tour/actions";
import {
  INTRO,
  namesOf,
  ROLE_LABELS,
  writeTour,
  type TourKey,
  type TourPerson,
} from "@/lib/tour";
import { hush, readingTime, say, warmVoices } from "@/lib/tour-voice";
import { cn } from "@/lib/utils";

/** The chain the walkthrough goes down, in order. */
const CHAIN: TourKey[] = ["ceo", "cpo", "hrbp", "line_manager", "employee_2"];

const TIERS = [
  {
    id: "company",
    icon: Building2,
    label: "Company goals",
    hint: "The CEO's scorecard",
  },
  {
    id: "department",
    icon: Network,
    label: "Department goals",
    hint: "Each CXO's scorecard",
  },
  {
    id: "person",
    icon: UserRound,
    label: "Each person's goals",
    hint: "Linked to their manager's",
  },
] as const;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * The walkthrough's first screen (A-117): what Nucleus is, in a picture of how
 * goals connect, and who the tour follows. Start says a short welcome, each
 * line lighting its part of the picture, while the demo is made ready; then
 * the portal opens as the CEO and the guide takes over.
 */
export function TourWelcome({
  people,
  planYear,
  available,
}: {
  people: TourPerson[];
  planYear?: number;
  available: boolean;
}) {
  const router = useRouter();
  const [line, setLine] = useState<number | null>(null);
  const [sound, setSound] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const skip = useRef(false);
  const byKey = new Map(people.map((person) => [person.key, person]));
  const names = namesOf({ people, kpiName: "" });

  useEffect(() => warmVoices(), []);

  async function start() {
    setProblem(null);
    setBusy(true);
    skip.current = false;
    // Made ready while the welcome is said.
    const ready = startTour(sound);
    for (const [index, intro] of INTRO.entries()) {
      if (skip.current) break;
      setLine(index);
      const text = intro.text(names);
      await (sound ? say("narrator", text) : wait(readingTime(text)));
      if (!skip.current) await wait(250);
    }
    const result = await ready;
    if (!result.ok) {
      setProblem(result.message);
      setBusy(false);
      setLine(null);
      return;
    }
    writeTour(result.state);
    router.push("/");
  }

  function skipIntro() {
    skip.current = true;
    hush();
  }

  const lit = line === null ? undefined : INTRO[line]?.light;
  const caption = line === null ? null : INTRO[line]?.text(names);

  return (
    <main className="relative grid min-h-[100dvh] place-items-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <p
          className="tour-rise flex items-center gap-3"
          style={{ "--i": 0 } as React.CSSProperties}
        >
          <JwDisc size={40} />
          <span className="text-sm leading-tight">
            <span className="block font-extrabold tracking-[0.08em] uppercase">
              JazzWorld
            </span>
            <span className="text-ink-3">Nucleus</span>
          </span>
        </p>

        <h1
          className="tour-rise mt-8 text-4xl leading-[1.05] font-extrabold tracking-[-0.035em] text-balance md:text-6xl"
          style={{ "--i": 1 } as React.CSSProperties}
        >
          A guided tour of Nucleus
        </h1>
        <p
          className="tour-rise text-ink-2 mt-4 max-w-[58ch] text-base leading-relaxed text-pretty md:text-lg"
          style={{ "--i": 2 } as React.CSSProperties}
        >
          Goal setting for {planYear ?? "the year"}, in the live portal, with a
          narrator to explain each step. About five minutes.
        </p>

        {/* How goals connect: the picture the welcome lights, line by line. */}
        <ol
          aria-label="How goals connect"
          className="mt-10 grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-stretch md:gap-2"
        >
          {TIERS.map((tier, index) => {
            const Icon = tier.icon;
            const on = lit === tier.id;
            return (
              <li key={tier.id} className="contents">
                <div
                  data-lit={on ? "true" : "false"}
                  className="tour-tier tour-rise glass-strong flex items-center gap-3 rounded-[14px] border p-4"
                  style={{ "--i": index + 3 } as React.CSSProperties}
                >
                  <span className="bg-brand-tint text-brand-strong flex size-10 shrink-0 items-center justify-center rounded-full">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-extrabold">
                      {tier.label}
                    </span>
                    <span className="text-ink-3 block text-xs">
                      {tier.hint}
                    </span>
                  </span>
                </div>
                {index < TIERS.length - 1 ? (
                  <ChevronRight
                    aria-hidden
                    className="text-ink-3 hidden size-5 self-center md:block"
                  />
                ) : null}
              </li>
            );
          })}
        </ol>

        {people.length ? (
          <ol
            aria-label="Who you will meet"
            className="mt-8 flex flex-wrap gap-x-5 gap-y-3"
          >
            {CHAIN.map((key, index) => {
              const person = byKey.get(key);
              if (!person) return null;
              return (
                <li
                  key={key}
                  className="tour-rise flex items-center gap-2.5"
                  style={{ "--i": index + 6 } as React.CSSProperties}
                >
                  <PersonAvatar name={person.display_name} size="sm" />
                  <span className="text-xs leading-tight">
                    <span className="block font-bold" dir="auto">
                      {person.display_name}
                    </span>
                    <span className="text-ink-3">{ROLE_LABELS[key]}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        ) : null}

        {/* The narrator's words, as captions. */}
        <div className="mt-10 min-h-[4.5rem] max-w-[62ch]" aria-live="polite">
          {caption ? (
            <p
              key={line}
              className="tour-step text-lg leading-relaxed font-semibold text-pretty md:text-xl"
            >
              {caption}
            </p>
          ) : null}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
          {busy ? (
            <Button
              variant="outline"
              size="lg"
              onClick={skipIntro}
              className="h-11 px-5"
            >
              <SkipForward aria-hidden />
              Skip the welcome
            </Button>
          ) : (
            <Button
              size="lg"
              onClick={() => void start()}
              disabled={!available}
              className="h-11 px-5 active:scale-[0.98]"
            >
              <Play aria-hidden />
              Start the tour
            </Button>
          )}
          <button
            type="button"
            onClick={() => setSound((on) => !on)}
            aria-pressed={sound}
            className="text-ink-2 hover:text-foreground focus-visible:ring-ring/50 flex h-11 items-center gap-2 rounded-lg px-2 text-sm outline-none focus-visible:ring-3"
          >
            {sound ? (
              <Volume2 aria-hidden className="size-4" />
            ) : (
              <VolumeX aria-hidden className="size-4" />
            )}
            {sound
              ? "Narration on: turn your sound up"
              : "Narration off: captions only"}
          </button>
        </div>
        <p
          role="alert"
          className={cn(
            "text-destructive mt-4 text-sm",
            !problem && available && "hidden",
          )}
        >
          {problem ??
            (!available
              ? "There is no tour set up here. It needs the demo's file (PERF_DEMO_TOUR_FILE) and dev sign-in."
              : null)}
        </p>
      </div>
    </main>
  );
}
