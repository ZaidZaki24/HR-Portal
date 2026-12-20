"use client";

import { useState, useTransition } from "react";

import { VoluteLoader } from "@/components/loaders/volute-loader";
import { Button } from "@/components/ui/button";
import { whenText } from "@/lib/check-ins";
import { slotValues, type Slots } from "@/lib/feedback-agent";
import { confidenceText, providerText } from "@/lib/goal-agent";

import { suggestSlots } from "../actions";
import { BookForm } from "./book-form";

type Picked = { day: string; start: string; end: string };

/**
 * Booking with the Feedback Agent beside it (section 6; A-73): it looks at
 * both calendars and suggests up to three times; the manager picks one,
 * which fills the form, or types another. Nothing is booked until they book
 * it. With the agent off, only the form is here (A-74).
 */
export function BookPanel({
  employeeRef,
  day,
  fromDay,
  agentOn,
}: {
  employeeRef: string;
  day: string;
  /** The first day the agent looks at. */
  fromDay: string;
  agentOn: boolean;
}) {
  const [picked, setPicked] = useState<Picked>({ day, start: "", end: "" });
  const [found, setFound] = useState<Slots | null>(null);
  const [error, setError] = useState("");
  const [asking, startAsking] = useTransition();

  function ask() {
    setError("");
    startAsking(async () => {
      const answer = await suggestSlots(employeeRef, fromDay);
      setFound(answer.slots ?? null);
      setError(answer.error ?? "");
    });
  }

  return (
    <>
      {agentOn ? (
        <section
          aria-labelledby="slots-heading"
          className="border-border mb-8 max-w-xl border-b pb-8"
        >
          <h2 id="slots-heading" className="title-section">
            Suggest a slot
          </h2>
          <Button
            type="button"
            variant="outline"
            className="h-11 px-4 md:h-9"
            disabled={asking}
            onClick={ask}
          >
            {found ? "Suggest again" : "Suggest a slot"}
          </Button>
          {asking ? (
            <p className="text-muted-foreground mt-4">
              <VoluteLoader label="The Feedback Agent is looking at both calendars" />
            </p>
          ) : null}
          <p role="status" className="mt-3 text-sm" data-testid="slots-status">
            {asking ? "" : error || (found?.message ?? "")}
          </p>
          {found && found.slots.length > 0 && !asking ? (
            <div data-testid="slot-suggestions">
              <ul className="flex flex-col gap-2">
                {found.slots.map((slot) => {
                  const values = slotValues(slot);
                  const chosen =
                    picked.day === values.day && picked.start === values.start;
                  return (
                    <li key={slot.starts_at}>
                      <Button
                        type="button"
                        variant={chosen ? "default" : "outline"}
                        aria-pressed={chosen}
                        className="h-11 w-full justify-start px-4 tabular-nums sm:w-auto md:h-9"
                        onClick={() => setPicked(values)}
                      >
                        {whenText(slot)}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              <details className="mt-3">
                <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
                  Sources and confidence
                </summary>
                <dl className="mt-1 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                  {found.confidence ? (
                    <div className="contents">
                      <dt className="text-muted-foreground">Confidence</dt>
                      <dd>{confidenceText(found.confidence)}</dd>
                    </div>
                  ) : null}
                  {found.sources.map((source) => (
                    <div key={source.part} className="contents">
                      <dt className="text-muted-foreground">{source.part}</dt>
                      <dd>{source.source}</dd>
                    </div>
                  ))}
                  <div className="contents">
                    <dt className="text-muted-foreground">Suggested by</dt>
                    <dd>
                      {providerText({
                        provider: found.provider ?? "",
                        model: null,
                      })}
                    </dd>
                  </div>
                </dl>
              </details>
            </div>
          ) : null}
        </section>
      ) : null}
      <BookForm
        key={`${picked.day} ${picked.start}`}
        employeeRef={employeeRef}
        day={picked.day}
        start={picked.start}
        end={picked.end}
      />
    </>
  );
}
