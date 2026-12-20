import { Check, X } from "lucide-react";

import { gateLabel, type Gate } from "@/lib/reward-rules";

/**
 * The pay gate's three checks (F57; plain BRD section 4; A-160): nothing
 * about pay is calculated until all three pass. Each check says passed or
 * not in words, not by its icon alone.
 */
export function PayGate({ gate }: { gate: Gate }) {
  return (
    <section aria-labelledby="gate-heading" className="mt-10">
      <h2 id="gate-heading" className="title-section mb-1">
        Pay gate: {gate.ready ? "open" : "closed"}
      </h2>
      <p className="text-muted-foreground mb-3 text-sm">
        Nothing about pay is calculated until all three pass.
      </p>
      <ul
        className="border-border divide-border max-w-2xl divide-y border-y text-sm"
        data-testid="pay-gate"
      >
        {gate.checks.map((check) => (
          <li key={check.name} className="flex items-start gap-3 py-2.5">
            {check.passed ? (
              <Check aria-hidden className="mt-0.5 size-4 shrink-0" />
            ) : (
              <X
                aria-hidden
                className="text-muted-foreground mt-0.5 size-4 shrink-0"
              />
            )}
            <span className="flex flex-col">
              <span className="font-medium">
                {gateLabel(check.name)}: {check.passed ? "passed" : "not yet"}
              </span>
              <span className="text-muted-foreground">{check.message}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
