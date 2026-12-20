"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../scorecards/actions";
import { runFairnessTest } from "./actions";

/** Run the four-fifths test now (Rewards or the CPO; A-253), on the
 * ratings or, once the pay review desk is open, the increases (A-259). */
export function FairnessRun({
  year,
  locked,
  kind = "ratings",
}: {
  year: number;
  locked: boolean;
  kind?: "ratings" | "increments";
}) {
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="outline"
        className="h-11 self-start md:h-9"
        disabled={pending}
        onClick={() =>
          startTransition(async () =>
            setOutcome(await runFairnessTest(year, kind)),
          )
        }
      >
        {pending
          ? "Running…"
          : kind === "increments"
            ? "Run it on the increases as they stand"
            : locked
              ? "Run it again on the locked ratings"
              : "Run it on the ratings as they stand"}
      </Button>
      <p
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome?.message ?? ""}
      </p>
    </div>
  );
}
