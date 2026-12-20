import Link from "next/link";
import { ViewTransition } from "react";

import { PersonChooser } from "@/components/app-shell/person-switcher";
import {
  APP_NAME,
  DiscHandoff,
  JwDisc,
  Wordmark,
} from "@/components/brand/brand";
import { EmptyState, LoadError } from "@/components/states";
import type { DevPerson } from "@/lib/session";

import { EntryBackdrop } from "./entry-backdrop";

const CASCADE = [
  "JazzWorld scorecard",
  "Unit scorecard",
  "Team KPI",
  "Your KPI",
] as const;

/**
 * Before sign-in: the brand stage (A-79). The logo writes itself, the
 * cascade draws in link by link, then the way in: the dev person chooser
 * now, Microsoft sign-in later. One moving backdrop at most, paused or
 * absent under reduced motion; the panel holding the controls is solid.
 */
export function EntryStage({
  state,
  people,
}: {
  state: "choose-person" | "no-sign-in" | "backend-unreachable";
  people: DevPerson[];
}) {
  // Choosing a person dissolves the stage into the shell while the disc
  // flies to the sidebar (A-102); once per sign-in.
  return (
    <ViewTransition exit="stage-out" default="none">
      <div className="bg-sidebar relative flex min-h-dvh flex-1 flex-col overflow-hidden text-white">
        <EntryBackdrop />
        <div
          aria-hidden
          className="relative h-[3px] w-full"
          style={{ backgroundImage: "var(--brand-gradient)" }}
        />
        <div className="relative mx-auto grid w-full max-w-6xl flex-1 grid-cols-[minmax(0,1fr)] gap-10 px-5 py-10 sm:px-8 sm:py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-center lg:gap-16">
          <section className="flex min-w-0 flex-col">
            <div className="mb-10 flex items-center gap-4 sm:mb-14">
              <DiscHandoff>
                <JwDisc
                  size={64}
                  write
                  delay={0.35}
                  className="entry-disc shadow-[var(--shadow-brand)]"
                />
              </DiscHandoff>
              <div className="entry-rise flex flex-col gap-2 [--rise-delay:900ms]">
                <Wordmark tone="white" height={18} />
                <span className="text-sidebar-muted text-xs font-semibold tracking-wide">
                  {APP_NAME}
                </span>
              </div>
            </div>
            <p className="entry-rise max-w-[17ch] text-4xl leading-[1.04] font-extrabold tracking-[-0.035em] [--rise-delay:150ms] sm:text-5xl lg:text-6xl">
              Every goal knows{" "}
              <span className="text-sidebar-ring block">
                where it came from.
              </span>
            </p>
            <ol
              aria-label="How goals cascade"
              className="mt-8 flex flex-wrap items-center gap-y-3"
            >
              {CASCADE.map((step, index) => (
                <li
                  key={step}
                  className="flex items-center"
                  style={{ "--i": index } as React.CSSProperties}
                >
                  {index > 0 ? (
                    <span
                      aria-hidden
                      className="entry-arm relative mx-1.5 h-px w-6 overflow-hidden bg-white/20 sm:w-8"
                    />
                  ) : null}
                  <span
                    className={
                      index === 0
                        ? "entry-node bg-primary border-primary rounded-full border px-3 py-1.5 text-xs font-semibold"
                        : "entry-node text-sidebar-foreground rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-semibold"
                    }
                  >
                    {step}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section className="entry-rise bg-card text-card-foreground shadow-float flex min-h-0 min-w-0 flex-col rounded-2xl border border-white/10 p-5 [--rise-delay:240ms] sm:p-6">
            {state === "choose-person" ? (
              <div className="flex min-h-0 flex-col gap-5">
                <div>
                  <h1 className="text-xl font-bold tracking-tight">
                    Choose who to act as
                  </h1>
                </div>
                <PersonChooser people={people} />
              </div>
            ) : state === "no-sign-in" ? (
              <EmptyState title="Sign-in is not available yet">
                Microsoft sign-in is still to be set up. Ask the project team
                for access.
              </EmptyState>
            ) : (
              <LoadError
                title="The service is not responding"
                actions={
                  <Link
                    href="/status"
                    className="text-sm font-semibold underline-offset-4 hover:underline"
                  >
                    System status
                  </Link>
                }
              />
            )}
          </section>
        </div>
      </div>
    </ViewTransition>
  );
}
