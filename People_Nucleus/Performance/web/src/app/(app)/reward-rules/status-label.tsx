import { STATUS_LABELS, type PlanYear } from "@/lib/reward-rules";
import { cn } from "@/lib/utils";

/** A plan year's state as a text label, never colour alone. */
export function StatusLabel({ status }: { status: PlanYear["status"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        status === "approved"
          ? "bg-primary/10 text-foreground"
          : "bg-secondary text-foreground",
      )}
      data-testid="plan-year-status"
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
